import asyncio
import json

import httpx
import pytest
from fastapi.testclient import TestClient

from api_server import create_app
from eye_context import EyeRequest
from eye_gemini import GEMINI_MODEL, GeminiProvider
from test_the_eye import ORIGIN, WORKOUT
from the_eye import EyeService, GroqProvider, coach_until_disconnect


def request_data(**overrides):
    return {
        "mode": "chat", "exercise": "pushup", "question": "Can Jordan Example improve push-up form?",
        "previous": ["Review Pat Example's earlier push-ups."],
        "context": {"telemetryVersion": 1, "exercise": "pushup", "current": WORKOUT},
        "preferences": {"experience": "beginner", "goals": ["Improve form"], "minutes": 10},
        "hostedConsent": True, "hostedProvider": "gemini", **overrides,
    }


def service(handler, **limits):
    return EyeService(GeminiProvider("fixture-key", GEMINI_MODEL, 1, 384, httpx.MockTransport(handler)), **limits)


def answer(req, mode="valid"):
    config = json.loads(req.content)["generationConfig"]
    choices = config["responseJsonSchema"]["properties"]["first"]["enum"]
    plan = {"first": choices[1], "second": choices[0]}
    if mode == "unknown":
        plan["first"] = "made-up"
    if mode == "duplicate":
        plan["first"] = plan["second"]
    if mode == "extra":
        plan["measurement"] = 123
    raw = "not JSON" if mode == "malformed" else json.dumps(plan)
    return httpx.Response(200, json={"candidates": [{"finishReason": "STOP", "content": {
        "parts": [{"text": raw}]}}]})


@pytest.mark.parametrize("model,wants_provider", [
    ("gemini-3.5-flash-lite", True), ("gemini-3.8-flash", True),
    ("gemini-3.1-flash-lite", True), ("gemini-unknown", False),
])
def test_provider_config_explicit_and_free_tier_confirmation(monkeypatch, model, wants_provider):
    monkeypatch.setenv("KINETICEYE_EYE_PROVIDER", "gemini")
    monkeypatch.setenv("KINETICEYE_GEMINI_MODEL", model)
    monkeypatch.setenv("KINETICEYE_AI_ENABLED", "true")
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("KINETICEYE_GEMINI_FREE_TIER_CONFIRMED", raising=False)
    assert EyeService.from_environment().provider is None
    monkeypatch.setenv("GEMINI_API_KEY", "fixture-key")
    assert EyeService.from_environment().provider is None
    monkeypatch.setenv("KINETICEYE_GEMINI_FREE_TIER_CONFIRMED", "true")
    assert isinstance(EyeService.from_environment().provider, GeminiProvider) is wants_provider
    monkeypatch.setenv("KINETICEYE_EYE_PROVIDER", "off")
    assert EyeService.from_environment().provider is None
    monkeypatch.delenv("KINETICEYE_EYE_PROVIDER")
    monkeypatch.setenv("GROQ_API_KEY", "fixture-key")
    assert isinstance(EyeService.from_environment().provider, GroqProvider)


def test_gemini_consent_origin_minimization_cache_and_deterministic_measurements():
    calls = []

    async def transport(req):
        assert str(req.url) == f"https://generativelanguage.googleapis.com/v1beta/models/{GEMINI_MODEL}:generateContent"
        assert req.headers["x-goog-api-key"] == "fixture-key"
        payload = json.loads(req.content)
        assert set(payload) == {"systemInstruction", "generationConfig", "contents"}
        cfg = payload["generationConfig"]
        assert cfg["maxOutputTokens"] == 384 and cfg["responseMimeType"] == "application/json"
        assert cfg["thinkingConfig"] == {"thinkingLevel": "minimal"}
        raw = payload["contents"][0]["parts"][0]["text"]
        assert all(value not in raw for value in ("Jordan", "Pat", "22.4", "82", "preferencesId", "fixture-key"))
        envelope = json.loads(raw)
        assert set(envelope) == {"policyVersion", "knowledgeVersion", "mode", "exercise", "observations",
                                 "recurringObservations", "tracking", "sessionStatus", "limitations", "candidateCues",
                                 "preferences"}
        assert envelope["preferences"] == {"experience": "beginner", "goals": ["Improve form"], "minutes": 10}
        calls.append(envelope)
        return answer(req)

    app = create_app()
    app.state.eye = service(transport)
    with TestClient(app) as client:
        assert client.get("/eye/status").json() == {"hostedAvailable": True, "provider": "gemini"}
        for payload, headers in [(request_data(hostedConsent=False), ORIGIN),
                                 (request_data(hostedProvider=None), ORIGIN),
                                 (request_data(hostedProvider="groq"), ORIGIN), (request_data(), {})]:
            assert client.post("/eye/coach", json=payload, headers=headers).json()["source"] == "rule_based"
        assert not calls
        result = client.post("/eye/coach", json=request_data(), headers=ORIGIN).json()
        cache = client.post("/eye/coach", json=request_data(), headers=ORIGIN).json()
    assert len(calls) == 1 and result == cache
    assert result["source"] == "hosted_ai" and result["provider"] == "gemini"
    assert "6 completed repetitions" in result["summary"] and "22.4 seconds" in result["summary"]


def test_gemini_model_budgets_and_single_request_override(monkeypatch):
    monkeypatch.setenv("KINETICEYE_EYE_PROVIDER", "gemini")
    monkeypatch.setenv("KINETICEYE_AI_ENABLED", "true")
    monkeypatch.setenv("GEMINI_API_KEY", "fixture-key")
    monkeypatch.setenv("KINETICEYE_GEMINI_FREE_TIER_CONFIRMED", "true")
    monkeypatch.delenv("KINETICEYE_GEMINI_MODEL", raising=False)
    eye = EyeService.from_environment()
    assert eye.provider.model == "gemini-3.5-flash-lite"
    assert (eye.minute_requests, eye.minute_tokens, eye.daily_requests, eye.provider.output_tokens) == (
        10, 30_000, 400, 1024)
    monkeypatch.setenv("KINETICEYE_AI_DAILY_REQUESTS", "1")
    assert EyeService.from_environment().daily_requests == 1
    monkeypatch.delenv("KINETICEYE_AI_DAILY_REQUESTS")
    monkeypatch.setenv("KINETICEYE_GEMINI_MODEL", "gemini-3.8-flash")
    eye = EyeService.from_environment()
    assert (eye.minute_requests, eye.daily_requests, eye.daily_tokens, eye.provider.output_tokens) == (
        5, 20, 120_000, 384)
    monkeypatch.setenv("KINETICEYE_AI_DAILY_REQUESTS", "400")
    assert EyeService.from_environment().provider is None


def test_gemini_token_window_expires_without_resetting_daily_usage(monkeypatch):
    clock = 10.0
    monkeypatch.setattr("the_eye.monotonic", lambda: clock)
    eye = service(answer)

    async def simulate():
        nonlocal clock
        allowed = ("first-cue", "second-cue")
        assert (await eye.plan({"exercise": "pushup"}, allowed))[1] == "assisted"
        eye.minute_tokens = eye.spent_tokens
        assert (await eye.plan({"exercise": "squats"}, allowed))[1] == "quota_exhausted"
        assert eye.spent_requests == 1
        clock += 60
        assert (await eye.plan({"exercise": "squats"}, allowed))[1] == "assisted"
        assert eye.spent_requests == 2

    asyncio.run(simulate())


@pytest.mark.parametrize("mode,status", [(401, "unavailable"), (404, "unavailable"), (429, "quota_exhausted"),
                                        ("malformed", "unavailable"), ("unknown", "unavailable"),
                                        ("duplicate", "unavailable"), ("extra", "unavailable"),
                                        ("timeout", "unavailable"), ("offline", "unavailable")])
def test_provider_failures_fall_back_without_echo_or_retry(mode, status):
    async def transport(req):
        if isinstance(mode, int):
            return httpx.Response(mode, text="provider-only detail")
        if mode == "timeout":
            await asyncio.sleep(1)
        if mode == "offline":
            raise httpx.ConnectError("provider-only detail")
        return answer(req, mode)

    async def run():
        eye = service(transport, timeout=.025)
        first = await eye.coach(EyeRequest.model_validate(request_data()), True)
        assert first["source"] == "rule_based" and first["hostedStatus"] == status
        assert "provider-only detail" not in str(first)
        assert "6 completed repetitions" in first["summary"]
        again = await eye.coach(EyeRequest.model_validate(request_data()), True)
        assert again == first and eye.spent_requests == 1
        if mode == 429:
            another = await eye.coach(EyeRequest.model_validate(request_data(question="Can I improve my squat?")), True)
            assert another["hostedStatus"] == status and eye.spent_requests == 1

    asyncio.run(run())


def test_gemini_disconnect_cancels_pending_provider_and_releases_slot():
    async def run():
        started = asyncio.Event()
        cancelled = asyncio.Event()

        async def transport(req):
            started.set()
            try:
                await asyncio.sleep(5)
            finally:
                cancelled.set()

        class Connection:
            async def receive(self):
                await started.wait()
                return {"type": "http.disconnect"}

        eye = service(transport)
        payload = EyeRequest.model_validate(request_data())
        assert await coach_until_disconnect(eye, payload, Connection()) is None
        assert cancelled.is_set() and not eye.busy and eye.spent_requests == 1

    asyncio.run(run())
