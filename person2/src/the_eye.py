"""Optional hosted cue selection over vetted exercise knowledge, with a local fallback."""

import asyncio
import hashlib
import json
import os
import re
from collections import OrderedDict, deque
from contextlib import suppress
from time import monotonic, time
from typing import Protocol

import httpx
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from pydantic import ValidationError

from eye_context import (ENTRIES, KB, SYSTEM_INSTRUCTIONS, SYSTEM_VERSION, CuePlan, EyeRequest,
                         comparison, observation_codes, query_scope, recurring_codes, retrieve)

from eye_gemini import GEMINI_MODEL, GeminiFailure, GeminiProvider, logger as gemini_logger

router = APIRouter()
MAX_BODY = 24_000
GROQ_MODEL = "openai/gpt-oss-20b"
GROQ_URL = "https://api.groq.com/openai/v1/chat/completions"
OBSERVATIONS = {
    "alignment": "Body alignment", "depth": "Depth or range", "shoulder": "Shoulder position",
    "trunk": "Trunk inclination", "knee": "Knee movement", "hip": "Hip movement",
    "tempo": "Tempo consistency", "cycle": "Completion of the movement cycle",
    "camera": "Tracking or framing", "degradation": "Change in measured movement quality", "score": "Scoring coverage",
}
EXERCISES = {"pushup": "push-up", "squat": "squat"}
SCORE_QUESTION = re.compile(r"\b(score|lower|progress|compar\w*)\b", re.I)
COUNT_QUESTION = re.compile(r"\b(count\w*|repetitions?|reps?)\b", re.I)


class EyeProvider(Protocol):
    async def select(self, envelope: dict, allowed: tuple[str, ...]) -> CuePlan: ...


class GroqProvider:
    name = "groq"

    def __init__(self, key, model, timeout, output_tokens, transport=None):
        self.key = key
        self.model = model
        self.timeout = timeout
        self.output_tokens = output_tokens
        self.transport = transport

    async def select(self, envelope, allowed):
        choice = {"type": "string", "enum": list(allowed)}
        schema = {
            "type": "object", "properties": {"first": choice, "second": choice},
            "required": ["first", "second"], "additionalProperties": False,
        }
        payload = {
            "model": self.model, "reasoning_effort": "low",
            "max_completion_tokens": self.output_tokens,
            "messages": [{"role": "system", "content": SYSTEM_INSTRUCTIONS},
                         {"role": "user", "content": json.dumps(envelope, ensure_ascii=True, separators=(",", ":"))}],
            "response_format": {"type": "json_schema",
                                "json_schema": {"name": "eye_cue_plan", "strict": True, "schema": schema}},
        }
        async with httpx.AsyncClient(timeout=self.timeout, trust_env=False, transport=self.transport) as client:
            async with client.stream("POST", GROQ_URL, json=payload,
                                     headers={"Authorization": f"Bearer {self.key}"}) as response:
                response.raise_for_status()
                body = bytearray()
                async for chunk in response.aiter_bytes(chunk_size=8192):
                    if len(body) + len(chunk) > 32_000:
                        raise ValueError("Provider response too large.")
                    body.extend(chunk)
        choice = json.loads(body)["choices"][0]
        if choice["finish_reason"] != "stop" or choice["message"].get("refusal"):
            raise ValueError("Provider did not finish a coaching plan.")
        content = choice["message"]["content"]
        if not isinstance(content, str) or len(content) > 1000:
            raise ValueError("Invalid provider plan.")
        return CuePlan.model_validate_json(content)


def settings_number(name, default, minimum, maximum):
    value = int(os.getenv(name, str(default)))
    if not minimum <= value <= maximum:
        raise ValueError("The Eye limit is outside the supported range.")
    return value


class EyeService:
    def __init__(self, provider=None, *, timeout=8, daily_requests=20, daily_tokens=120_000,
                 minute_requests=5, minute_tokens=1_000_000):
        self.provider = provider
        self.availability = "configured" if provider else "disabled"
        self.timeout = timeout
        self.daily_requests = daily_requests
        self.daily_tokens = daily_tokens
        self.minute_requests = minute_requests
        self.minute_tokens = minute_tokens
        self.day = None
        self.spent_requests = 0
        self.spent_tokens = 0
        self.minute = deque()
        self.busy = False
        self.quota_retry_after = 0
        self.cache = OrderedDict()

    @classmethod
    def from_environment(cls):
        enabled = os.getenv("KINETICEYE_AI_ENABLED", "false").strip().lower() in {"true", "1"}
        # An unset selector retains the previous explicit AI-enabled Groq configuration.
        mode = os.getenv("KINETICEYE_EYE_PROVIDER", "groq").strip().lower()
        model = os.getenv("KINETICEYE_GEMINI_MODEL", GEMINI_MODEL).strip() if mode == "gemini" else GROQ_MODEL
        flash_lite = mode == "gemini" and model == GEMINI_MODEL
        # Gemini overrides may lower these ceilings. Keep legacy Groq override ranges.
        output_default, output_max = (1024, 1024) if flash_lite else (384, 768)
        daily_default, daily_max = (400, 400) if flash_lite else (20, 20 if mode == "gemini" else 200)
        tokens_default, tokens_max = (5_000_000, 5_000_000) if flash_lite else (
            120_000, 120_000 if mode == "gemini" else 1_000_000)
        rpm_default, rpm_max = (10, 10) if flash_lite else (5, 5 if mode == "gemini" else 20)
        tpm_max = 30_000 if flash_lite else tokens_max
        try:
            timeout = settings_number("KINETICEYE_AI_TIMEOUT_SECONDS", 8, 2, 15)
            output_tokens = settings_number("KINETICEYE_AI_OUTPUT_TOKENS", output_default, 128, output_max)
            daily_requests = settings_number("KINETICEYE_AI_DAILY_REQUESTS", daily_default, 0, daily_max)
            daily_tokens = settings_number("KINETICEYE_AI_DAILY_TOKENS", tokens_default, 0, tokens_max)
            minute_requests = settings_number("KINETICEYE_AI_REQUESTS_PER_MINUTE", rpm_default, 0, rpm_max)
            minute_tokens = settings_number("KINETICEYE_AI_TOKENS_PER_MINUTE", tpm_max, 0, tpm_max)
        except ValueError:
            if enabled and mode == "gemini":
                gemini_logger.info("Gemini configuration result=invalid_application_limits")
                service = cls()
                service.availability = "invalid_limits"
                return service
            return cls()
        provider = None
        reason = "disabled"
        if enabled and daily_requests and daily_tokens and minute_requests and minute_tokens:
            if mode == "groq":
                key = os.getenv("GROQ_API_KEY", "").strip()
                model = os.getenv("KINETICEYE_AI_MODEL", GROQ_MODEL).strip()
                if key and model == GROQ_MODEL:
                    provider = GroqProvider(key, model, timeout, output_tokens)
            elif mode == "gemini":
                key = os.getenv("GEMINI_API_KEY", "")
                free_tier = os.getenv("KINETICEYE_GEMINI_FREE_TIER_CONFIRMED", "false").strip().lower()
                if free_tier != "true":
                    reason = "free_tier_unconfirmed"
                    gemini_logger.info("Gemini configuration result=free_tier_unconfirmed")
                else:
                    try:
                        provider = GeminiProvider(key, model, timeout, output_tokens)
                    except GeminiFailure as error:
                        reason = "missing_key" if not key else error.reason
                        gemini_logger.info("Gemini configuration result=%s", error.reason)
        elif enabled and mode == "gemini":
            gemini_logger.info("Gemini configuration result=application_budget_rejected")
            reason = "budget_disabled"
        service = cls(provider, timeout=timeout, daily_requests=daily_requests, daily_tokens=daily_tokens,
                      minute_requests=minute_requests, minute_tokens=minute_tokens)
        if not provider:
            service.availability = reason
        return service

    async def plan(self, envelope, allowed):
        encoded = json.dumps(envelope, sort_keys=True, ensure_ascii=True, separators=(",", ":")).encode()
        digest = hashlib.sha256(encoded).digest()
        now = monotonic()
        # Successes and fallbacks have different TTLs. The cache is bounded to 48 entries.
        for key, (expiry, _) in list(self.cache.items()):
            if expiry <= now:
                del self.cache[key]
        if digest in self.cache:
            cached = self.cache[digest][1]
            if cached[0] is None:
                self.log_hosted_skip("cached_fallback")
            return cached
        if now < self.quota_retry_after:
            self.log_hosted_skip("upstream_cooldown")
            return None, "quota_exhausted"
        if self.busy:
            self.log_hosted_skip("provider_busy")
            return None, "busy"
        day = int(time() // 86400)
        if self.day != day:
            self.day = day
            self.spent_tokens = self.spent_requests = 0
        while self.minute and self.minute[0][0] <= now - 60:
            self.minute.popleft()
        # Charge a conservative input byte estimate, framing and the full output ceiling even on failure.
        reserve = len(encoded) + len(SYSTEM_INSTRUCTIONS.encode()) + 1024 + getattr(self.provider, "output_tokens", 384)
        if (self.spent_requests >= self.daily_requests or self.spent_tokens + reserve > self.daily_tokens
                or len(self.minute) >= self.minute_requests
                or sum(cost for _, cost in self.minute) + reserve > self.minute_tokens):
            self.log_hosted_skip("application_budget_rejected")
            return None, "quota_exhausted"
        self.minute.append((now, reserve))
        self.spent_requests += 1
        self.spent_tokens += reserve
        self.busy = True
        status = "unavailable"
        result = None
        availability = "unavailable"
        try:
            if isinstance(self.provider, GeminiProvider):
                raw = await self.provider.select(envelope, allowed, deadline=self.timeout)
            else:
                async with asyncio.timeout(self.timeout):
                    raw = await self.provider.select(envelope, allowed)
            plan = CuePlan.model_validate(raw)
            if plan.first != plan.second and all(item in allowed for item in (plan.first, plan.second)):
                result = (plan.first, plan.second)
                status = "assisted"
                availability = "verified"
        except (GeminiFailure, httpx.HTTPStatusError) as error:
            status_code = error.http_status if isinstance(error, GeminiFailure) else error.response.status_code
            if status_code == 429:
                self.quota_retry_after = monotonic() + 60
                status = "quota_exhausted"
                availability = "quota"
            elif isinstance(error, GeminiFailure):
                if error.reason in {"authentication_rejected", "permission_rejected"}:
                    availability = error.reason
                elif error.reason in {"timeout", "connection_error", "dns_error", "tls_error"}:
                    availability = "network"
        except Exception:
            # Errors can carry request headers, provider responses or connection details.
            pass
        finally:
            self.busy = False
        self.availability = availability
        if len(self.cache) >= 48:
            self.cache.popitem(last=False)
        self.cache[digest] = (monotonic() + (120 if result else 60), (result, status))
        return result, status

    @property
    def provider_name(self):
        return getattr(self.provider, "name", None)

    def log_hosted_skip(self, reason):
        if self.provider_name == "gemini":
            gemini_logger.info("Gemini request skipped result=%s", reason)

    async def coach(self, request: EyeRequest, hosted_allowed: bool):
        scope, query = query_scope(request)
        context = request.context
        exercise = context.exercise if context else request.exercise
        mentions = {name for name, pattern in (("pushup", r"\bpush[ -]?ups?\b"), ("squat", r"\bsquats?\b"))
                    if re.search(pattern, query, re.I)}
        if len(mentions) == 1:
            exercise = next(iter(mentions))
            if context and exercise != context.exercise:
                context = None

        if scope != "coach":
            messages = {
                "private": "I can explain this workout and offer fitness guidance using the available measurements.",
                "off_topic": "Ask me about push-ups, squats, tracking, or your saved workouts.",
                "pain": "The Eye cannot diagnose injuries or infer injury risk from pose estimates.",
            }
            return response(messages[scope], entries=[ENTRIES["general-pain"]] if scope == "pain" else [])

        codes = observation_codes(context)
        recurring = recurring_codes(context)
        candidates = retrieve(exercise, codes, query, recurring)
        delta = comparison(context)
        plan = None
        provider_matches = request.hostedProvider == self.provider_name or (
            request.hostedProvider is None and self.provider_name != "gemini"
        )
        hosted_status = "consent_required" if self.provider and not (request.hostedConsent and provider_matches) else "unavailable"
        if self.provider and hosted_allowed and hosted_status != "consent_required":
            # Send classifications, not conversation text, history rows or exact measurements.
            envelope = {
                "policyVersion": SYSTEM_VERSION, "knowledgeVersion": KB["version"],
                "mode": request.mode, "exercise": exercise,
                "observations": sorted(codes), "recurringObservations": recurring,
                "tracking": "limited" if "camera" in codes else "available" if context else "unknown",
                "sessionStatus": context.current.status if context else None,
                "limitations": measurement_limits(context),
                "candidateCues": [{key: entry[key] for key in ("id", "topic", "guidance", "limitation")}
                                  for entry in candidates],
            }
            if request.preferences:
                envelope["preferences"] = request.preferences.model_dump(exclude_none=True)
            if len(json.dumps(envelope, ensure_ascii=True).encode()) <= 8192:
                plan, hosted_status = await self.plan(envelope, tuple(entry["id"] for entry in candidates))
            else:
                self.log_hosted_skip("envelope_too_large")
        elif self.provider:
            if not request.hostedConsent:
                self.log_hosted_skip("consent_missing")
            elif not provider_matches:
                self.log_hosted_skip("consent_provider_mismatch")
            else:
                self.log_hosted_skip("origin_rejected")
        chosen = [ENTRIES[key] for key in plan] if plan else candidates[:2]
        result = render_coaching(request, context, exercise, query, chosen, delta, recurring, bool(plan))
        if self.provider:
            result.update(hostedStatus=hosted_status, provider=self.provider_name)
        return result


def measurement_limits(context):
    limits = ["Side-view 2D estimates; no bilateral symmetry or medical assessment. Angle time series are omitted from coaching context."]
    if context:
        current = context.current
        if current.status == "partial":
            limits.append("Partial session; measurements end at interruption.")
        if current.score is None:
            limits.append("Current score is unavailable.")
        if current.trackingCoverage is None or current.trackingCoverage < .6:
            limits.append("Tracking coverage is limited or unavailable.")
    return limits


def reference(entry):
    return {"id": entry["id"], "topic": entry["topic"],
            "sources": [KB["sources"][key] for key in entry["references"]]}


def response(summary, entries=(), *, hosted=False, positives=(), observations=(), comparison_text=None,
             next_focus=None, limitations=(), practice=()):
    return {
        "source": "hosted_ai" if hosted else "rule_based", "summary": summary,
        "positives": list(positives), "observations": list(observations),
        "recommendations": [item["guidance"] for item in entries] + list(practice),
        "nextFocus": next_focus, "comparison": comparison_text, "limitations": list(limitations),
        "references": [reference(item) for item in entries],
    }


def render_coaching(request, context, exercise, query, entries, delta, recurring, hosted):
    current = context.current if context else None
    label = EXERCISES[exercise]
    positives, observations = [], []
    limitations = [entry["limitation"] for entry in entries]
    compare = None
    if current:
        summary = f"Your {current.status} {label} workout recorded {current.repetitions} completed repetitions."
        if current.analyzedSeconds is not None:
            summary += f" Analyzed duration was {current.analyzedSeconds:g} seconds."
        if current.score is None:
            limitations.append("A form score is unavailable for this workout.")
        elif request.mode == "report" or SCORE_QUESTION.search(query):
            summary += f" The provisional form score was {current.score:g} out of 100."
        if current.trackingCoverage is None or current.trackingCoverage < .6:
            limitations.append("Tracking coverage is limited or unavailable. Review framing before interpreting form.")
        if current.repetitions > 0:
            positives.append("The app measured completed movement cycles.")
        if current.trackingCoverage is not None and current.trackingCoverage >= .8:
            positives.append(f"Tracked joints were available in {current.trackingCoverage:.0%} of analyzed frames.")
        if not current.repetitions and COUNT_QUESTION.search(query):
            summary += " Tracking loss, an unsupported start position, or an incomplete cycle can prevent counting."
        observations.extend(OBSERVATIONS[code] for code in dict.fromkeys(current.observations))
        if current.eligibleCoverage is not None and current.eligibleCoverage < .6:
            limitations.append("Workout geometry was scorable in a limited share of the analyzed frames.")
        if current.qualityTrend == "incomparable_measurements":
            limitations.append("The early and late repetitions did not have comparable measurements for a form trend.")
        elif current.scoreChangePoints is not None and current.scoreChangePoints < 0:
            if current.qualityTrend == "available":
                observations.append("The provisional score was lower in later comparable repetitions.")
            else:
                observations.append("An older provisional score change was recorded without comparable coverage evidence.")
            observations.append("A measured score change does not establish physiological fatigue.")
        if recurring:
            observations.append("Recurring in saved workouts: " + ", ".join(OBSERVATIONS[code] for code in recurring) + ".")
        if delta is None:
            compare = "There is no comparable completed workout with the same source, pose engine/device, measurement settings and scoring version."
        else:
            compare = f"Repetition change from the most recent comparable workout: {delta['repetitions']:+d}."
            if delta["scorePoints"] is None:
                compare += " Form-score comparison is unavailable or uses an incompatible scoring version."
            else:
                compare += f" Provisional form-score change: {delta['scorePoints']:+g} points."
                if delta["scorePoints"] < 0:
                    compare += " Review coverage and recorded observations. The score change alone does not show the cause."
    else:
        summary = f"Here is general {label} guidance. Personalized measurements are unavailable for this exercise."
    return response(summary, entries, hosted=hosted, positives=positives, observations=observations,
                    comparison_text=compare if request.mode == "report" or SCORE_QUESTION.search(query) else None,
                    next_focus=entries[0]["topic"] if entries else None,
                    limitations=dict.fromkeys(limitations),
                    practice=practice_guidance(request.preferences or context, recurring))


def practice_guidance(preferences, recurring):
    if not preferences:
        return []
    experience = {
        "beginner": "Start with a few slow, comfortable repetitions. Pause to review one cue before trying again.",
        "regular": "Keep the camera and pace consistent across sessions. Progress gradually after controlled repetitions.",
    }.get(preferences.experience)
    goals = {
        "Improve form": "Choose a corrective drill for the recurring observation." if recurring else
                        "Choose one movement cue and review your side-view setup before comparing form.",
        "Stay consistent": "Pick a repeatable practice slot and check your completed-session streak.",
        "Track progress": "Save sessions and compare the same exercise, pose engine, device and recording method.",
        "Build strength": "Choose a comfortable variation and build up gradually as the movement becomes controlled.",
        "Move more": "Pick one familiar movement for a short, repeatable practice.",
        "Train at home": "Use a clear space and brace the camera securely at the side.",
    }
    goal = next((guide for key, guide in goals.items() if key in preferences.goals), None)
    minutes = getattr(preferences, "minutes", None)
    time = (f"Use your {minutes}-minute window for setup, a brief practice, and a review. Stop earlier if needed."
            if minutes is not None else None)
    return [note for note in (experience, goal, time) if note]


@router.get("/eye/status")
async def eye_status(request: Request, details: bool = False):
    service = request.app.state.eye
    status = {"hostedAvailable": service.provider is not None}
    if details:
        status["reason"] = service.availability
    if service.provider_name:
        status["provider"] = service.provider_name
    return JSONResponse(status, headers={"Cache-Control": "no-store"})


@router.post("/eye/coach")
async def eye_coach(request: Request):
    headers = {"Cache-Control": "no-store"}
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > MAX_BODY:
            return JSONResponse({"error": "Coaching request exceeds the size limit."}, status_code=413, headers=headers)
        body.extend(chunk)
    try:
        payload = EyeRequest.model_validate_json(body)
    except ValidationError:
        return JSONResponse({"error": "Coaching request is invalid."}, status_code=422, headers=headers)
    origin = request.headers.get("origin")
    # Browser consent is meaningful only for the configured app origins. Origin is not authentication.
    hosted_allowed = origin in request.app.state.live_allowed_origins
    service = request.app.state.eye
    if hosted_allowed and payload.hostedConsent and service.provider:
        result = await coach_until_disconnect(service, payload, request)
        if result is None:
            return JSONResponse({"error": "Coaching was cancelled."}, status_code=499, headers=headers)
    else:
        result = await service.coach(payload, hosted_allowed)
    return JSONResponse(result, headers=headers)


async def coach_until_disconnect(service, payload, request):
    async def disconnected():
        while (await request.receive())["type"] != "http.disconnect":
            pass

    coaching = asyncio.create_task(service.coach(payload, True))
    connection = asyncio.create_task(disconnected())
    try:
        done, _ = await asyncio.wait((coaching, connection), return_when=asyncio.FIRST_COMPLETED)
        return coaching.result() if coaching in done else None
    finally:
        for task in (coaching, connection):
            task.cancel()
        for task in (coaching, connection):
            with suppress(asyncio.CancelledError):
                await task
