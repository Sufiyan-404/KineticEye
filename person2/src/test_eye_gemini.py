import asyncio
import json
import logging
import socket
import ssl
import sys

import httpx
import pytest
from fastapi.testclient import TestClient

from api_server import create_app
from eye_context import EyeRequest
from eye_gemini import GEMINI_MODEL, GeminiProvider, logger
from test_the_eye import ORIGIN, WORKOUT
from the_eye import EyeService, GroqProvider, coach_until_disconnect
from tools import gemini_diagnostic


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


def test_gemini_consent_origin_minimization_cache_and_deterministic_measurements(caplog):
    caplog.set_level(logging.INFO, logger=logger.name)
    calls = []

    async def transport(req):
        assert str(req.url) == f"https://generativelanguage.googleapis.com/v1beta/models/{GEMINI_MODEL}:generateContent"
        assert req.headers["x-goog-api-key"] == "fixture-key"
        payload = json.loads(req.content)
        assert set(payload) == {"systemInstruction", "generationConfig", "contents"}
        cfg = payload["generationConfig"]
        assert cfg["maxOutputTokens"] == 384 and cfg["responseMimeType"] == "application/json"
        assert cfg["thinkingConfig"] == {"thinkingLevel": "MINIMAL"}
        schema = cfg["responseJsonSchema"]
        assert schema["required"] == ["first", "second"] and schema["additionalProperties"] is False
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
        assert client.get("/eye/status?details=true").json() == {
            "hostedAvailable": True, "provider": "gemini", "reason": "configured"}
        for payload, headers in [(request_data(hostedConsent=False), ORIGIN),
                                 (request_data(hostedProvider=None), ORIGIN),
                                 (request_data(hostedProvider="groq"), ORIGIN), (request_data(), {})]:
            assert client.post("/eye/coach", json=payload, headers=headers).json()["source"] == "rule_based"
        assert not calls
        assert client.get("/eye/status?details=true").json()["reason"] == "configured"
        result = client.post("/eye/coach", json=request_data(), headers=ORIGIN).json()
        assert client.get("/eye/status?details=true").json()["reason"] == "verified"
        cache = client.post("/eye/coach", json=request_data(), headers=ORIGIN).json()
    assert len(calls) == 1 and result == cache
    assert result["source"] == "hosted_ai" and result["provider"] == "gemini"
    assert "6 completed repetitions" in result["summary"] and "22.4 seconds" in result["summary"]
    assert all(f"result={reason}" in caplog.text for reason in (
        "consent_missing", "consent_provider_mismatch", "origin_rejected", "assisted"))
    assert all(value not in caplog.text for value in ("Jordan", "Pat", "22.4", "fixture-key", "preferences"))


@pytest.mark.parametrize("split", [False, True])
def test_gemini_accepts_documented_metadata_and_visible_text_parts(split, caplog):
    caplog.set_level(logging.INFO, logger=logger.name)

    def transport(req):
        message = json.loads(answer(req).content)
        content = message["candidates"][0]["content"]
        text = content["parts"][0]["text"]
        content["parts"] = [
            {"thought": True, "text": "private model thought"},
            {"text": text[:5] if split else text, "thought": False,
             "thoughtSignature": "opaque-secret-signature", "partMetadata": {"private": "provider detail"}},
        ]
        if split:
            content["parts"].append({"text": text[5:]})
        return httpx.Response(200, json=message)

    outcome = asyncio.run(service(transport).coach(EyeRequest.model_validate(request_data()), True))
    assert outcome["source"] == "hosted_ai" and outcome["provider"] == "gemini"
    assert "result=assisted" in caplog.text and "http_status=200" in caplog.text
    assert f"text_parts={2 if split else 1} thought_parts=1 signature_parts=1" in caplog.text
    assert all(value not in caplog.text for value in ("opaque-secret-signature", "private model thought", "provider detail"))


@pytest.mark.parametrize("key", ["", "fixture-key\r\n", "fix\x1bture-key", "bad\tkey", "fïxture-key"])
def test_invalid_gemini_key_rejects_configuration_without_logging_value(monkeypatch, caplog, key):
    caplog.set_level(logging.INFO, logger=logger.name)
    monkeypatch.setenv("KINETICEYE_AI_ENABLED", "true")
    monkeypatch.setenv("KINETICEYE_EYE_PROVIDER", "gemini")
    monkeypatch.setenv("KINETICEYE_GEMINI_FREE_TIER_CONFIRMED", "true")
    monkeypatch.setenv("GEMINI_API_KEY", key)
    assert EyeService.from_environment().provider is None
    with TestClient(create_app()) as client:
        assert client.get("/eye/status?details=true").json() == {
            "hostedAvailable": False, "reason": "invalid_credential_configuration" if key else "missing_key"}
    assert "result=invalid_credential_configuration" in caplog.text
    if key:
        assert key not in caplog.text and "fixture-key" not in caplog.text


def test_gemini_model_budgets_and_single_request_override(monkeypatch, caplog):
    caplog.set_level(logging.INFO, logger=logger.name)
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
    assert "result=invalid_application_limits" in caplog.text
    monkeypatch.delenv("KINETICEYE_AI_DAILY_REQUESTS")
    monkeypatch.setenv("KINETICEYE_GEMINI_MODEL", "unsupported-private-value")
    assert EyeService.from_environment().provider is None
    assert "result=unsupported_model" in caplog.text and "unsupported-private-value" not in caplog.text


def test_gemini_token_window_expires_without_resetting_daily_usage(monkeypatch, caplog):
    caplog.set_level(logging.INFO, logger=logger.name)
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
    assert "skipped result=application_budget_rejected" in caplog.text


@pytest.mark.parametrize("mode,reason,http_status", [
    (400, "bad_request", 400), (401, "authentication_rejected", 401), (403, "permission_rejected", 403),
    (404, "model_or_endpoint_not_found", 404), (429, "upstream_rate_limited", 429), (503, "upstream_server_error", 503),
    ("invalid_key", "authentication_rejected", 400), ("malformed", "invalid_cue_json", 200),
    ("bad_json", "invalid_response_json", 200), ("empty", "unexpected_candidate_structure", 200),
    ("max_tokens", "unexpected_finish_reason", 200), ("unknown_finish", "unexpected_finish_reason", 200),
    ("tool_call", "unexpected_candidate_structure", 200), ("oversized", "response_too_large", 200),
    ("unknown", "invalid_cue_selection", 200), ("duplicate", "invalid_cue_selection", 200),
    ("extra", "structured_output_invalid", 200), ("timeout", "timeout", "-"),
    ("read_timeout", "timeout", 200), ("offline", "connection_error", "-"),
    ("dns", "dns_error", "-"), ("tls", "tls_error", "-"),
])
def test_provider_failures_fall_back_without_echo_or_retry(mode, reason, http_status, caplog):
    caplog.set_level(logging.INFO, logger=logger.name)
    detail = "provider-only detail https://example.test/?secret=fixture-key"

    class SlowBody(httpx.AsyncByteStream):
        async def __aiter__(self):
            await asyncio.sleep(1)
            yield b"{}"

    async def transport(req):
        if isinstance(mode, int):
            return httpx.Response(mode, text=detail)
        if mode == "timeout":
            await asyncio.sleep(1)
        if mode == "read_timeout":
            return httpx.Response(200, stream=SlowBody())
        if mode == "offline":
            raise httpx.ConnectError(detail)
        if mode == "dns":
            raise httpx.ConnectError(detail) from socket.gaierror(detail)
        if mode == "tls":
            raise httpx.ConnectError(detail) from ssl.SSLCertVerificationError(detail)
        if mode == "invalid_key":
            return httpx.Response(400, json={"error": {"message": detail, "details": [
                {"@type": "type.googleapis.com/google.rpc.ErrorInfo", "reason": "API_KEY_INVALID"}]}})
        if mode == "bad_json":
            return httpx.Response(200, text=detail)
        if mode == "empty":
            return httpx.Response(200, json={"promptFeedback": {"blockReasonMessage": detail}})
        if mode == "oversized":
            return httpx.Response(200, content=b"a" * 32_001)
        if mode in ("max_tokens", "unknown_finish", "tool_call"):
            body = json.loads(answer(req).content)
            candidate = body["candidates"][0]
            if mode == "tool_call":
                candidate["content"]["parts"][0]["functionCall"] = {"name": detail}
            else:
                candidate["finishReason"] = "MAX_TOKENS" if mode == "max_tokens" else detail
            return httpx.Response(200, json=body)
        return answer(req, mode)

    async def run():
        eye = service(transport, timeout=.025)
        status = "quota_exhausted" if mode == 429 else "unavailable"
        first = await eye.coach(EyeRequest.model_validate(request_data()), True)
        assert first["source"] == "rule_based" and first["hostedStatus"] == status
        expected = "unavailable"
        if mode in {"offline", "dns", "tls", "timeout", "read_timeout"}:
            expected = "network"
        elif mode in {401, "invalid_key"}:
            expected = "authentication_rejected"
        elif mode == 403:
            expected = "permission_rejected"
        elif mode == 429:
            expected = "quota"
        assert eye.availability == expected
        assert "provider-only detail" not in str(first)
        assert "6 completed repetitions" in first["summary"]
        again = await eye.coach(EyeRequest.model_validate(request_data()), True)
        assert again == first and eye.spent_requests == 1
        if mode == 429:
            another = await eye.coach(EyeRequest.model_validate(request_data(question="Can I improve my squat?")), True)
            assert another["hostedStatus"] == status and eye.spent_requests == 1

    asyncio.run(run())
    assert f"result={reason} model={GEMINI_MODEL} http_status={http_status} elapsed_ms=" in caplog.text
    assert "skipped result=cached_fallback" in caplog.text
    assert all(value not in caplog.text for value in ("provider-only detail", "fixture-key", "example.test", "Jordan", "22.4"))
    if mode == "max_tokens":
        assert "finish=MAX_TOKENS" in caplog.text


def test_gemini_disconnect_cancels_pending_provider_and_releases_slot(caplog):
    caplog.set_level(logging.INFO, logger=logger.name)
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
    assert "result=cancelled" in caplog.text


def test_standalone_diagnostic_sends_one_synthetic_request(monkeypatch, capsys):
    calls = []

    def transport(request):
        calls.append(request)
        assert request.headers["x-goog-api-key"] == "fixture-key"
        assert request.url.path == f"/v1beta/models/{GEMINI_MODEL}:generateContent"
        payload = json.loads(request.content)
        assert payload["generationConfig"]["maxOutputTokens"] == 1024
        envelope = json.loads(payload["contents"][0]["parts"][0]["text"])
        assert envelope["exercise"] == "pushup" and envelope["observations"] == ["camera"]
        assert not {"context", "question", "previous", "preferences"} & envelope.keys()
        return answer(request)

    monkeypatch.setattr(gemini_diagnostic, "GeminiProvider", lambda *args: GeminiProvider(*args, httpx.MockTransport(transport)))
    monkeypatch.setattr(sys, "argv", ["gemini_diagnostic.py", "--confirm-free-tier"])
    monkeypatch.setenv("GEMINI_API_KEY", "fixture-key")
    assert gemini_diagnostic.main() == 0 and len(calls) == 1
    captured = capsys.readouterr()
    assert "Two distinct allowlisted cues validated" in captured.out
    assert "fixture-key" not in captured.out + captured.err


def test_short_failure_expires_before_earlier_success(monkeypatch):
    clock = 0
    monkeypatch.setattr("the_eye.monotonic", lambda: clock)
    replies = iter(["valid", "malformed", "valid"])
    eye = service(lambda request: answer(request, next(replies)))

    def plan(exercise):
        return asyncio.run(eye.plan({"exercise": exercise}, ("first-cue", "second-cue")))[1]

    assert plan("pushup") == "assisted"
    clock = 10
    assert plan("squat") == "unavailable"
    clock = 69
    assert plan("squat") == "unavailable"
    assert eye.spent_requests == 2
    clock = 71
    assert plan("pushup") == "assisted"
    assert plan("squat") == "assisted"
    assert eye.spent_requests == 3
