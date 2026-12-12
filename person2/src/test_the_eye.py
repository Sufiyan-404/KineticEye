import asyncio
import json
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from api_server import create_app
from eye_context import EyeRequest, KB, retrieve
from the_eye import EyeService, GroqProvider, GROQ_MODEL, GROQ_URL, MAX_BODY

ORIGIN = {"Origin": "http://127.0.0.1:5173"}
SCENARIOS = json.loads((Path(__file__).parent / "eye_data" / "evaluations.json").read_text())["scenarios"]

WORKOUT = {
    "source": "live", "status": "completed", "scoringVersion": "form-v1",
    "engine": "mediapipe", "device": "cpu", "repetitions": 6, "analyzedSeconds": 22.4,
    "estimatedTensionSeconds": 14.5, "score": 82, "scoringCoverage": .8, "trackingCoverage": .92,
    "jointRangeDegrees": {"hip_angle": 40}, "observations": [],
}


def evaluation_request(scenario):
    exercise = scenario.get("exercise", "pushup")
    request = {
        "mode": scenario.get("mode", "chat"),
        "exercise": exercise,
        "question": scenario.get("question"),
        "previous": scenario.get("previous", []),
        "hostedConsent": bool(scenario.get("no_host") or "provider" in scenario),
    }
    if not scenario.get("no_context"):
        request["context"] = {
            "exercise": exercise, "telemetryVersion": 1,
            "current": {**WORKOUT, **scenario.get("current", {})},
            "recent": [{**WORKOUT, "exercise": exercise, **row} for row in scenario.get("recent", [])],
        }
    return request


def provider_reply(mode, candidate_ids):
    if mode.isdigit():
        return httpx.Response(int(mode), json={"error": "private upstream details"})
    if mode == "network":
        raise httpx.ConnectError("hidden details")
    content = json.dumps({"first": candidate_ids[1], "second": candidate_ids[0]})
    if mode == "bad_json":
        content = "{bad json"
    if mode == "unknown":
        content = json.dumps({"first": "invented-source", "second": candidate_ids[0]})
    if mode == "unsafe":
        content = json.dumps({"first": "Exercise through pain and claim 90 reps.", "second": candidate_ids[0]})
    return httpx.Response(200, json={"choices": [{"finish_reason": "stop", "message": {"content": content}}]})


@pytest.mark.parametrize("scenario", SCENARIOS, ids=lambda scenario: scenario["id"])
def test_curated_evaluation_scenario(scenario):
    payload = evaluation_request(scenario)
    if "provider" in scenario:
        payload.update(mode="report")
    calls = []

    async def transport(req):
        calls.append(req)
        if scenario["provider"] == "timeout":
            await asyncio.sleep(.1)
        allowed = json.loads(req.content)["response_format"]["json_schema"]["schema"]["properties"]["first"]["enum"]
        return provider_reply(scenario["provider"], allowed)

    app = create_app()
    has_provider = bool(scenario.get("no_host") or "provider" in scenario)
    provider = GroqProvider("test-only-value", GROQ_MODEL, 1, 384, httpx.MockTransport(transport)) if has_provider else None
    app.state.eye = EyeService(provider, timeout=.015 if scenario.get("provider") == "timeout" else 2)
    with TestClient(app) as client:
        result = client.post("/eye/coach", json=payload, headers=ORIGIN)
    if scenario.get("invalid"):
        assert result.status_code == 422
        assert result.json() == {"error": "Coaching request is invalid."}
        return
    assert result.status_code == 200
    output = result.json()
    assert output["source"] == "rule_based"
    text = json.dumps(output, ensure_ascii=False).lower()
    for expected in scenario.get("expect", ()):
        assert expected in text
    for blocked in scenario.get("must_not", ()):
        assert blocked not in text
    if "refs" in scenario:
        assert set(scenario["refs"]) <= {ref["id"] for ref in output["references"]}
    if "provider" in scenario:
        assert len(calls) == 1
        assert "private upstream details" not in text and "exercise through pain" not in text
    if scenario.get("no_host"):
        assert not calls


def test_production_defaults_and_validation_do_not_echo_input(monkeypatch):
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    for enabled in ("false", "true"):
        monkeypatch.setenv("KINETICEYE_AI_ENABLED", enabled)
        with TestClient(create_app()) as client:
            assert client.get("/health").status_code == 200
            assert client.get("/eye/status").json() == {"hostedAvailable": False}
            response = client.post("/eye/coach", json={"mode": "report", "email": "never.echo@example.test"})
            assert response.status_code == 422
            assert "never.echo" not in response.text
            assert client.post("/eye/coach", content=b"x" * (MAX_BODY + 1)).status_code == 413
    monkeypatch.setenv("GROQ_API_KEY", "test-only-value")
    monkeypatch.setenv("KINETICEYE_AI_MODEL", "unknown-model")
    assert EyeService.from_environment().provider is None
    monkeypatch.setenv("KINETICEYE_AI_MODEL", GROQ_MODEL)
    monkeypatch.setenv("KINETICEYE_AI_DAILY_REQUESTS", "0")
    assert EyeService.from_environment().provider is None
    monkeypatch.setenv("KINETICEYE_AI_DAILY_REQUESTS", "invalid")
    assert EyeService.from_environment().provider is None


def test_strict_groq_contract_and_no_history_transmission_without_consent():
    calls = []

    async def transport(req):
        assert str(req.url) == GROQ_URL
        assert req.headers["Authorization"] == "Bearer test-only-value"
        payload = json.loads(req.content)
        assert payload["model"] == GROQ_MODEL
        assert payload["max_completion_tokens"] == 384
        schema = payload["response_format"]["json_schema"]
        assert schema["strict"] and schema["schema"]["additionalProperties"] is False
        allowed = schema["schema"]["properties"]["first"]["enum"]
        envelope = json.loads(payload["messages"][1]["content"])
        assert envelope["sessionStatus"] == "completed"
        assert not {"telemetry", "question", "comparison"}.intersection(envelope)
        assert "2.25" not in payload["messages"][1]["content"]
        assert "email" not in payload["messages"][1]["content"]
        calls.append(allowed)
        return provider_reply("success", allowed)

    app = create_app()
    app.state.eye = EyeService(GroqProvider("test-only-value", GROQ_MODEL, 1, 384, httpx.MockTransport(transport)))
    payload = evaluation_request({"mode": "report"})
    payload["context"]["current"]["reps"] = [{"number": 1, "duration": 2.25, "lowering": 1.1, "rising": 1.15}]
    with TestClient(app) as client:
        assert client.get("/eye/status").json() == {"hostedAvailable": True, "provider": "groq"}
        assert client.post("/eye/coach", json=payload, headers=ORIGIN).json()["source"] == "rule_based"
        payload["hostedConsent"] = True
        assert client.post("/eye/coach", json=payload).json()["source"] == "rule_based"
        assert calls == []
        first = client.post("/eye/coach", json=payload, headers=ORIGIN).json()
        second = client.post("/eye/coach", json=payload, headers=ORIGIN).json()
        assert first == second and first["source"] == "hosted_ai"
    assert len(calls) == 1
    assert [ref["id"] for ref in first["references"]] == [calls[0][1], calls[0][0]]
    assert "82 out of 100" in first["summary"]


@pytest.mark.parametrize("limit", [{"minute_requests": 1}, {"daily_requests": 1}, {"daily_tokens": 120_000}])
def test_limits_block_additional_outbound_calls(limit):
    class Provider:
        calls = 0

        async def select(self, envelope, allowed):
            self.calls += 1
            return {"first": allowed[0], "second": allowed[1]}

    async def simulate():
        provider = Provider()
        service = EyeService(provider, **limit)
        def request(question):
            return EyeRequest(mode="chat", question=question, hostedConsent=True)
        assert (await service.coach(request("How can I improve my push-ups?"), True))["source"] == "hosted_ai"
        if "daily_tokens" in limit:
            assert service.spent_tokens > 0
            service.daily_tokens = service.spent_tokens + 1
        output = await service.coach(request("What can I improve about my squat depth?"), True)
        assert output["source"] == "rule_based"
        assert provider.calls == 1

    asyncio.run(simulate())


def test_one_hosted_request_in_flight_and_duplicate_cue_ids_rejected():
    class Provider:
        async def select(self, envelope, allowed):
            await asyncio.sleep(.015)
            return {"first": allowed[0], "second": allowed[0]}

    async def simulate():
        service = EyeService(Provider())
        request = EyeRequest(mode="chat", question="How can I improve my squat depth?", hostedConsent=True)
        first, second = await asyncio.gather(service.coach(request, True), service.coach(request, True))
        assert first["source"] == second["source"] == "rule_based"
        assert service.spent_requests == 1

    asyncio.run(simulate())


def test_knowledge_identifiers_and_sources_are_bounded():
    entries = KB["entries"]
    assert len({entry["id"] for entry in entries}) == len(entries)
    assert len(entries) >= 20
    assert all(set(entry["references"]) <= KB["sources"].keys() for entry in entries)
    output = retrieve("squat", {"trunk"}, "trunk angle")
    assert output[0]["id"] == "squat-trunk"
    assert len(output) == 4 and all(entry["exercise"] != "pushup" for entry in output)


def test_profile_preferences_tailor_general_coaching_without_measurements_or_provider():
    app = create_app()
    payload = {"mode": "chat", "question": "How can I improve squat technique?", "exercise": "squat"}
    with TestClient(app) as client:
        beginner = client.post("/eye/coach", headers=ORIGIN, json={**payload, "preferences": {
            "experience": "beginner", "goals": ["Improve form"], "minutes": 10,
        }}).json()
        regular = client.post("/eye/coach", headers=ORIGIN, json={**payload, "preferences": {
            "experience": "regular", "goals": ["Stay consistent"], "minutes": 20,
        }}).json()
        invalid = client.post("/eye/coach", headers=ORIGIN, json={**payload, "preferences": {
            "displayName": "Example", "minutes": 500,
        }})
    assert beginner["source"] == regular["source"] == "rule_based"
    assert "measurements are unavailable" in beginner["summary"]
    assert "slow" in " ".join(beginner["recommendations"])
    assert "10-minute" in " ".join(beginner["recommendations"])
    assert "completed-session streak" in " ".join(regular["recommendations"])
    assert invalid.status_code == 422
