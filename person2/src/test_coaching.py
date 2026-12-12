import asyncio
import json

import httpx
import pytest
from fastapi.testclient import TestClient

import coaching
from api_server import create_app

SIGNALS = {"session": ["hip_angle"], "reps": {"hip_angle": 2, "shoulder_angle": 0, "depth": 1}}


class Provider:
    calls = []

    def __init__(self, factory):
        self.factory = factory
        self.calls = []

    async def select(self, facts, allowed, experience):
        self.calls.append((facts, allowed, experience))
        return await self.factory()


def request(service, token, experience="beginner"):
    app = create_app()
    app.state.coaching = service
    with TestClient(app) as client:
        return client.post("/coaching", json={"token": token, "experience": experience})


def test_hosted_coaching_uses_verified_facts_and_caches_selection():
    async def choose():
        return coaching.CueSelection(first="depth", second="alignment")

    provider = Provider(choose)
    service = coaching.CoachingService(provider)
    token = service.remember(100, 80, 3, SIGNALS)
    assert provider.calls == []
    result = request(service, token).json()
    assert result["source"] == "ai_assisted"
    assert "3 completed push-ups" in result["summary"]
    assert result["cues"] == [coaching.CUES["depth"][0], coaching.CUES["alignment"][0]]
    assert request(service, token).json() == result
    assert request(service, token, "regular").json()["source"] == "rule_based"
    facts, allowed, experience = provider.calls[0]
    assert len(provider.calls) == 1
    assert facts == {"analyzed_frames": 100, "frames_with_pose": 80, "counted_reps": 3,
                     "reps_flagged_for_alignment": 2, "reps_flagged_for_shoulders": 0,
                     "reps_above_prototype_depth_target": 1, "session_alignment_flag": True,
                     "session_shoulders_flag": False}
    assert "shoulders" not in allowed and experience == "beginner"


@pytest.mark.parametrize("failure", ["timeout", "bad_schema", "ungrounded", "duplicate", "http", "runtime"])
def test_unavailable_or_unsupported_provider_returns_rules(failure, monkeypatch):
    async def choose():
        if failure == "timeout":
            await asyncio.sleep(1)
        if failure == "bad_schema":
            return coaching.CueSelection.model_validate({"first": "invented", "second": "camera"})
        if failure == "http":
            raise httpx.ConnectError("private details")
        if failure == "runtime":
            raise RuntimeError("private details")
        if failure == "duplicate":
            return coaching.CueSelection(first="depth", second="depth")
        return coaching.CueSelection(first="shoulders", second="camera")

    monkeypatch.setattr(coaching, "PROVIDER_TIMEOUT", .01)
    provider = Provider(choose)
    service = coaching.CoachingService(provider)
    token = service.remember(100, 80, 3, SIGNALS)
    result = request(service, token).json()
    assert result["source"] == "rule_based"
    assert result["cues"][0] == coaching.CUES["alignment"][0]
    assert "private details" not in str(result)
    request(service, token)
    assert len(provider.calls) == 1


def test_paid_request_budget_and_token_expiry(monkeypatch):
    async def choose():
        return coaching.CueSelection(first="depth", second="alignment")

    now = [0]
    monkeypatch.setattr(coaching, "monotonic", lambda: now[0])
    provider = Provider(choose)
    service = coaching.CoachingService(provider, hourly_limit=1)
    for expected in ("ai_assisted", "rule_based"):
        token = service.remember(100, 80, 3, SIGNALS)
        assert request(service, token).json()["source"] == expected
    assert len(provider.calls) == 1
    now[0] = coaching.RESULT_TTL
    assert request(service, token).status_code == 404
    assert request(service, "invalid").status_code == 422


def test_openai_contract_and_retry_without_network(monkeypatch):
    real_client = httpx.AsyncClient
    bodies = []

    def handler(request):
        assert request.url == "https://api.openai.com/v1/responses"
        body = json.loads(request.content)
        bodies.append(body)
        assert not body["store"] and body["max_output_tokens"] == 100
        assert body["text"]["format"]["strict"]
        assert body["model"] == "gpt-6-luna"
        assert "email" not in body["input"]
        if len(bodies) == 1:
            return httpx.Response(429)
        return httpx.Response(200, json={"status": "completed", "output": [{
            "type": "message", "content": [{"type": "output_text",
                                           "text": '{"first":"depth","second":"alignment"}'}],
        }]})

    monkeypatch.setattr(coaching.httpx, "AsyncClient", lambda **kw:
                        real_client(transport=httpx.MockTransport(handler), **kw))
    provider = coaching.OpenAICoachingProvider("test-key", "gpt-6-luna")
    reply = asyncio.run(provider.select({"counted_reps": 3}, ("depth", "alignment"), "regular"))
    assert (reply.first, reply.second) == ("depth", "alignment")
    assert len(bodies) == 2
