"""Optional Groq planning over vetted exercise knowledge, with a local fallback."""

import asyncio
import hashlib
import json
import os
import re
from collections import OrderedDict, deque
from time import monotonic, time
from typing import Protocol

import httpx
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from pydantic import ValidationError

from eye_context import (ENTRIES, KB, SYSTEM_INSTRUCTIONS, SYSTEM_VERSION, CuePlan, EyeRequest,
                         comparison, observation_codes, query_scope, recurring_codes, retrieve)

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
    def __init__(self, provider=None, *, timeout=8, daily_requests=20, daily_tokens=120_000, minute_requests=5):
        self.provider = provider
        self.timeout = timeout
        self.daily_requests = daily_requests
        self.daily_tokens = daily_tokens
        self.minute_requests = minute_requests
        self.day = None
        self.spent_requests = 0
        self.spent_tokens = 0
        self.minute = deque()
        self.busy = False
        self.cache = OrderedDict()

    @classmethod
    def from_environment(cls):
        enabled = os.getenv("KINETICEYE_AI_ENABLED", "false").strip().lower() in {"true", "1"}
        key = os.getenv("GROQ_API_KEY", "").strip()
        model = os.getenv("KINETICEYE_AI_MODEL", GROQ_MODEL).strip()
        try:
            timeout = settings_number("KINETICEYE_AI_TIMEOUT_SECONDS", 8, 2, 15)
            output_tokens = settings_number("KINETICEYE_AI_OUTPUT_TOKENS", 384, 128, 768)
            daily_requests = settings_number("KINETICEYE_AI_DAILY_REQUESTS", 20, 0, 200)
            daily_tokens = settings_number("KINETICEYE_AI_DAILY_TOKENS", 120_000, 0, 1_000_000)
            minute_requests = settings_number("KINETICEYE_AI_REQUESTS_PER_MINUTE", 5, 0, 20)
        except ValueError:
            return cls()
        provider = None
        # Changing the hosted model requires checking schema support and free-only availability.
        if enabled and key and model == GROQ_MODEL and daily_requests and daily_tokens and minute_requests:
            provider = GroqProvider(key, model, timeout, output_tokens)
        return cls(provider, timeout=timeout, daily_requests=daily_requests, daily_tokens=daily_tokens,
                   minute_requests=minute_requests)

    async def plan(self, envelope, allowed):
        encoded = json.dumps(envelope, sort_keys=True, ensure_ascii=True, separators=(",", ":")).encode()
        digest = hashlib.sha256(encoded).digest()
        now = monotonic()
        while self.cache and next(iter(self.cache.values()))[0] <= now:
            self.cache.popitem(last=False)
        if digest in self.cache:
            return self.cache[digest][1]
        if self.busy:
            return None
        day = int(time() // 86400)
        if self.day != day:
            self.day = day
            self.spent_tokens = self.spent_requests = 0
        while self.minute and self.minute[0] <= now - 60:
            self.minute.popleft()
        # Charge a conservative input byte estimate, framing and the full output ceiling even on failure.
        reserve = len(encoded) + len(SYSTEM_INSTRUCTIONS.encode()) + 1024 + getattr(self.provider, "output_tokens", 384)
        if (self.spent_requests >= self.daily_requests or self.spent_tokens + reserve > self.daily_tokens
                or len(self.minute) >= self.minute_requests):
            return None
        self.minute.append(now)
        self.spent_requests += 1
        self.spent_tokens += reserve
        self.busy = True
        try:
            async with asyncio.timeout(self.timeout):
                raw = await self.provider.select(envelope, allowed)
            plan = CuePlan.model_validate(raw)
            result = (plan.first, plan.second)
            if result[0] == result[1] or any(item not in allowed for item in result):
                result = None
        except Exception:
            # Provider errors may carry bodies, endpoints or Authorization headers. Never log those.
            result = None
        finally:
            self.busy = False
        if len(self.cache) >= 48:
            self.cache.popitem(last=False)
        self.cache[digest] = (monotonic() + 120, result)
        return result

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
        if self.provider and hosted_allowed and request.hostedConsent:
            envelope = {
                "policyVersion": SYSTEM_VERSION, "knowledgeVersion": KB["version"],
                "mode": request.mode, "exercise": exercise, "question": query or None,
                "telemetry": context.model_dump(exclude_none=True) if context else None,
                "comparison": delta, "recurringObservations": recurring,
                "limitations": measurement_limits(context),
                "candidateCues": [{key: entry[key] for key in ("id", "topic", "guidance", "limitation")}
                                  for entry in candidates],
            }
            plan = await self.plan(envelope, tuple(entry["id"] for entry in candidates))
        chosen = [ENTRIES[key] for key in plan] if plan else candidates[:2]
        return render_coaching(request, context, exercise, query, chosen, delta, recurring, bool(plan))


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
async def eye_status(request: Request):
    return JSONResponse({"hostedAvailable": request.app.state.eye.provider is not None},
                        headers={"Cache-Control": "no-store"})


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
    result = await request.app.state.eye.coach(payload, origin in request.app.state.live_allowed_origins)
    return JSONResponse(result, headers=headers)
