"""Gemini REST adapter. Return only a validated selection of curated cue IDs."""

import asyncio
import json
import logging
import socket
import ssl
from time import monotonic

import httpx
from pydantic import ValidationError

from eye_context import CuePlan, SYSTEM_INSTRUCTIONS

GEMINI_MODEL = "gemini-3.5-flash-lite"
GEMINI_THINKING_LEVELS = {GEMINI_MODEL: "MINIMAL", "gemini-3.8-flash": "LOW",
                         "gemini-3.1-flash-lite": "MINIMAL"}
GEMINI_MODELS = frozenset(GEMINI_THINKING_LEVELS)
GEMINI_MODELS_URL = "https://generativelanguage.googleapis.com/v1beta/models"
RESPONSE_LIMIT = 32_000
PART_FIELDS = {"text", "thought", "thoughtSignature", "partMetadata"}
FINISH_REASONS = frozenset({"FINISH_REASON_UNSPECIFIED", "STOP", "MAX_TOKENS", "SAFETY", "RECITATION",
                            "LANGUAGE", "OTHER", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII",
                            "MALFORMED_FUNCTION_CALL", "IMAGE_SAFETY", "UNEXPECTED_TOOL_CALL"})
# Uvicorn exposes this logger in the operator terminal at its normal info level.
logger = logging.getLogger("uvicorn.error.kineticeye.gemini")


class GeminiFailure(Exception):
    def __init__(self, reason, http_status=None):
        super().__init__(reason)
        self.reason = reason
        self.http_status = http_status


def valid_gemini_key(key: str) -> bool:
    # Check the original value so clipboard or console control characters are visible as a config failure.
    return bool(key) and all("!" <= character <= "~" for character in key)


async def read_response(response):
    body = bytearray()
    async for chunk in response.aiter_bytes(chunk_size=8192):
        if len(body) + len(chunk) > RESPONSE_LIMIT:
            raise GeminiFailure("response_too_large")
        body.extend(chunk)
    return body


async def http_failure(response):
    status = response.status_code
    if status == 400:
        # Google can reject an invalid API key with HTTP 400 and a typed ErrorInfo detail.
        try:
            error = json.loads(await read_response(response))["error"]
            for detail in error.get("details", ()):
                if (detail.get("@type") == "type.googleapis.com/google.rpc.ErrorInfo"
                        and detail.get("reason") in ("API_KEY_INVALID", "API_KEY_EXPIRED")):
                    return "authentication_rejected"
        except (ValueError, KeyError, TypeError, AttributeError, RecursionError, GeminiFailure):
            pass
        return "bad_request"
    return {401: "authentication_rejected", 403: "permission_rejected", 404: "model_or_endpoint_not_found",
            429: "upstream_rate_limited"}.get(status, "upstream_server_error" if status >= 500 else "unexpected_http_status")


def connection_failure(error):
    # Inspect exception types only. Upstream exceptions can hold URLs or connection details.
    while error is not None:
        if isinstance(error, ssl.SSLError):
            return "tls_error"
        if isinstance(error, socket.gaierror):
            return "dns_error"
        error = error.__cause__
    return "connection_error"


def parse_plan(body, allowed, structure):
    try:
        message = json.loads(body)
    except (ValueError, RecursionError):
        raise GeminiFailure("invalid_response_json") from None

    candidates = message.get("candidates") if isinstance(message, dict) else None
    if not isinstance(candidates, list) or len(candidates) != 1 or not isinstance(candidates[0], dict):
        raise GeminiFailure("unexpected_candidate_structure")
    candidate = candidates[0]
    finish = candidate.get("finishReason")
    structure["finish"] = finish if isinstance(finish, str) and finish in FINISH_REASONS else "unknown"
    if finish != "STOP":
        raise GeminiFailure("unexpected_finish_reason")
    content = candidate.get("content")
    parts = content.get("parts") if isinstance(content, dict) else None
    if not isinstance(parts, list) or not parts:
        raise GeminiFailure("unexpected_candidate_structure")

    structure["parts"] = len(parts)
    text_parts = []
    for part in parts:
        if (not isinstance(part, dict) or not part or not part.keys() <= PART_FIELDS
                or not isinstance(part.get("text", ""), str)
                or not isinstance(part.get("thought", False), bool)
                or not isinstance(part.get("thoughtSignature", ""), str)
                or not isinstance(part.get("partMetadata", {}), dict)):
            raise GeminiFailure("unexpected_candidate_structure")
        structure["signatures"] += "thoughtSignature" in part
        if part.get("thought"):
            structure["thoughts"] += 1
        elif "text" in part:
            text_parts.append(part["text"])
            structure["text_parts"] += 1
    if not text_parts:
        raise GeminiFailure("unexpected_candidate_structure")

    text = "".join(text_parts)
    if len(text) > 1000:
        raise GeminiFailure("structured_output_invalid")
    try:
        parsed = json.loads(text)
    except (ValueError, RecursionError):
        raise GeminiFailure("invalid_cue_json") from None
    try:
        plan = CuePlan.model_validate(parsed)
    except ValidationError:
        raise GeminiFailure("structured_output_invalid") from None
    if plan.first == plan.second or plan.first not in allowed or plan.second not in allowed:
        raise GeminiFailure("invalid_cue_selection")
    return plan


class GeminiProvider:
    name = "gemini"

    def __init__(self, key, model, timeout, output_tokens, transport=None):
        if model not in GEMINI_MODELS:
            raise GeminiFailure("unsupported_model")
        if not valid_gemini_key(key):
            raise GeminiFailure("invalid_credential_configuration")
        self.key = key
        self.model = model
        self.timeout = timeout
        self.output_tokens = output_tokens
        self.transport = transport

    async def select(self, envelope, allowed, *, deadline=None):
        choice = {"type": "string", "enum": list(allowed)}
        payload = {
            "systemInstruction": {"parts": [{"text": SYSTEM_INSTRUCTIONS}]},
            "contents": [{"role": "user", "parts": [{"text": json.dumps(
                envelope, ensure_ascii=True, separators=(",", ":"))}]}],
            "generationConfig": {
                "candidateCount": 1,
                "maxOutputTokens": self.output_tokens,
                "thinkingConfig": {"thinkingLevel": GEMINI_THINKING_LEVELS[self.model]},
                "responseMimeType": "application/json",
                "responseJsonSchema": {
                    "type": "object", "properties": {"first": choice, "second": choice},
                    "required": ["first", "second"], "additionalProperties": False,
                },
            },
        }
        url = f"{GEMINI_MODELS_URL}/{self.model}:generateContent"
        started = monotonic()
        status = None
        reason = "unexpected_provider_error"
        structure = dict(finish="-", parts=0, text_parts=0, thoughts=0, signatures=0)
        try:
            async with asyncio.timeout(self.timeout if deadline is None else deadline):
                async with httpx.AsyncClient(timeout=self.timeout, trust_env=False, transport=self.transport) as client:
                    async with client.stream("POST", url, json=payload, headers={"x-goog-api-key": self.key}) as response:
                        status = response.status_code
                        if not response.is_success:
                            raise GeminiFailure(await http_failure(response))
                        plan = parse_plan(await read_response(response), allowed, structure)
            reason = "assisted"
            return plan
        except GeminiFailure as error:
            reason = error.reason
            error.http_status = status
            raise
        except (TimeoutError, httpx.TimeoutException):
            reason = "timeout"
            raise GeminiFailure(reason, status) from None
        except (httpx.TransportError, OSError) as error:
            reason = connection_failure(error)
            raise GeminiFailure(reason, status) from None
        except httpx.DecodingError:
            reason = "invalid_response_encoding"
            raise GeminiFailure(reason, status) from None
        except asyncio.CancelledError:
            reason = "cancelled"
            raise
        finally:
            logger.info("Gemini request result=%s model=%s http_status=%s elapsed_ms=%.1f "
                        "finish=%s parts=%d text_parts=%d thought_parts=%d signature_parts=%d",
                        reason, self.model, status if status is not None else "-", (monotonic() - started) * 1000,
                        structure["finish"], structure["parts"], structure["text_parts"], structure["thoughts"],
                        structure["signatures"])
