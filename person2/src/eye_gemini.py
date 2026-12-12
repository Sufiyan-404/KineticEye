"""Gemini REST adapter. Return only a validated selection of curated cue IDs."""

import json

import httpx

from eye_context import CuePlan, SYSTEM_INSTRUCTIONS

GEMINI_MODEL = "gemini-3.5-flash-lite"
GEMINI_THINKING_LEVELS = {GEMINI_MODEL: "minimal", "gemini-3.8-flash": "low",
                         "gemini-3.1-flash-lite": "minimal"}
GEMINI_MODELS = frozenset(GEMINI_THINKING_LEVELS)
GEMINI_MODELS_URL = "https://generativelanguage.googleapis.com/v1beta/models"


class GeminiProvider:
    name = "gemini"

    def __init__(self, key, model, timeout, output_tokens, transport=None):
        if model not in GEMINI_MODELS:
            raise ValueError("Unsupported Gemini model.")
        self.key = key
        self.model = model
        self.timeout = timeout
        self.output_tokens = output_tokens
        self.transport = transport

    async def select(self, envelope, allowed):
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
        async with httpx.AsyncClient(timeout=self.timeout, trust_env=False, transport=self.transport) as client:
            async with client.stream("POST", url, json=payload, headers={"x-goog-api-key": self.key}) as response:
                response.raise_for_status()
                body = bytearray()
                async for chunk in response.aiter_bytes(chunk_size=8192):
                    if len(body) + len(chunk) > 32_000:
                        raise ValueError("Provider response too large.")
                    body.extend(chunk)
        candidate = json.loads(body)["candidates"][0]
        if candidate["finishReason"] != "STOP":
            raise ValueError("Provider did not finish a coaching plan.")
        parts = candidate["content"]["parts"]
        text_parts = [part for part in parts if part.get("thought") is not True]
        if len(text_parts) != 1 or set(text_parts[0]) != {"text"}:
            raise ValueError("Invalid provider plan.")
        content = text_parts[0]["text"]
        if not isinstance(content, str) or len(content) > 1000:
            raise ValueError("Invalid provider plan.")
        return CuePlan.model_validate_json(content)
