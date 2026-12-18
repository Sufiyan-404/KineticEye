"""Post-workout coaching that selects from verified, server-authored cues."""

import asyncio
import json
import logging
import os
from collections import OrderedDict, deque
from dataclasses import dataclass
from secrets import token_urlsafe
from time import monotonic
from typing import Literal, Protocol

import httpx
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

logger = logging.getLogger("kineticeye.coaching")
router = APIRouter()
Experience = Literal["beginner", "regular"]
Cue = Literal["camera", "alignment", "shoulders", "depth", "cycle", "tempo"]
RESULT_TTL = 900
MAX_SESSIONS = 64
PROVIDER_TIMEOUT = 8


class CoachingRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    token: str = Field(pattern=r"^[a-zA-Z0-9_-]{32}$")
    experience: Experience


class CueSelection(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    first: Cue
    second: Cue


class CoachingResponse(BaseModel):
    source: Literal["ai_assisted", "rule_based"]
    summary: str
    cues: list[str]


class CoachingProvider(Protocol):
    async def select(self, measurements: dict, allowed: tuple[Cue, ...],
                     experience: Experience) -> CueSelection: ...


class OpenAICoachingProvider:
    def __init__(self, key: str, model: str):
        self.key = key
        self.model = model

    async def select(self, measurements, allowed, experience):
        choices = {"type": "string", "enum": list(allowed)}
        schema = {"type": "object", "additionalProperties": False,
                  "properties": {"first": choices, "second": choices},
                  "required": ["first", "second"]}
        payload = {
            "model": self.model,
            "store": False,
            "reasoning": {"effort": "none"},
            "max_output_tokens": 100,
            "instructions": (
                "Select and order two distinct eligible coaching cues for a recorded push-up set. "
                "Use the measured signals and experience level. Give camera problems priority "
                "when no pose is seen. Favor recurring issues over general reminders. "
                "The server writes all wording and displays all measurements."
            ),
            "input": json.dumps({"measurements": measurements, "eligible_cues": allowed,
                                 "experience": experience}, separators=(",", ":")),
            "text": {"format": {"type": "json_schema", "name": "coaching_cues",
                                "strict": True, "schema": schema}},
        }
        async with httpx.AsyncClient(timeout=4, trust_env=False) as client:
            for attempt in range(2):
                try:
                    response = await client.post(
                        "https://api.openai.com/v1/responses",
                        headers={"Authorization": f"Bearer {self.key}"}, json=payload)
                except httpx.ConnectError:
                    # A connection failure or explicit rate rejection can be retried.
                    if attempt:
                        raise
                else:
                    if response.status_code != 429 or attempt:
                        response.raise_for_status()
                        document = response.json()
                        messages = [message["text"] for item in document.get("output", [])
                                    if item.get("type") == "message"
                                    for message in item.get("content", [])
                                    if message.get("type") == "output_text"]
                        if document.get("status") != "completed" or len(messages) != 1:
                            raise ValueError("Coaching output was incomplete.")
                        return CueSelection.model_validate_json(messages[0])
                await asyncio.sleep(.35)
        raise RuntimeError("Provider attempts exhausted.")


CUES: dict[Cue, tuple[str, str]] = {
    "camera": (
        "Film one short set from the side and keep your shoulder, elbow and wrist in frame.",
        "Recheck side-view framing and lighting so your working joints stay visible throughout the set.",
    ),
    "alignment": (
        "Think of your shoulders, hips and ankles as one line. Try a slower rep and keep that line steady.",
        "Keep your hips moving with your shoulders on the descent and press. Check alignment on the next side-view set.",
    ),
    "shoulders": (
        "Move slowly enough to keep your upper arms steady as you lower and press back up.",
        "Review your upper-arm position in the side view and aim for a consistent path on the descent and press.",
    ),
    "depth": (
        "Practice lowering slowly through a range you can control comfortably.",
        "Compare the bottom position across reps and aim for consistent depth within your comfortable range.",
    ),
    "cycle": (
        "Start with your arms extended, lower under control, and return to the same starting position.",
        "Use a consistent top position at both ends of each controlled repetition.",
    ),
    "tempo": (
        "Take your time on the next set and keep each repetition smooth.",
        "Use a repeatable descent and press cadence so you can compare reps across sets.",
    ),
}


@dataclass
class Workout:
    expires: float
    measurements: dict
    eligible: tuple[Cue, ...]
    attempted: bool = False
    cache: tuple[Experience, CoachingResponse] | None = None


class CoachingService:
    def __init__(self, provider: CoachingProvider | None = None, hourly_limit: int = 20):
        self.provider = provider
        self.hourly_limit = hourly_limit
        self.workouts: OrderedDict[str, Workout] = OrderedDict()
        self.requests: deque[float] = deque()
        self.busy = False

    @classmethod
    def from_environment(cls):
        mode = os.getenv("KINETICEYE_COACH_PROVIDER", "off")
        if mode not in {"off", "openai"}:
            raise ValueError("KINETICEYE_COACH_PROVIDER must be off or openai.")
        limit = int(os.getenv("KINETICEYE_COACH_REQUESTS_PER_HOUR", "20"))
        if not 1 <= limit <= 100:
            raise ValueError("KINETICEYE_COACH_REQUESTS_PER_HOUR must be 1–100.")
        key = os.getenv("OPENAI_API_KEY", "").strip()
        provider = None
        if mode == "openai" and key:
            provider = OpenAICoachingProvider(
                key, os.getenv("KINETICEYE_COACH_MODEL", "gpt-6-luna").strip())
        return cls(provider, limit)

    def prune(self, now):
        while self.workouts and next(iter(self.workouts.values())).expires <= now:
            self.workouts.popitem(last=False)

    def remember(self, frames, detected, repetitions, signals):
        now = monotonic()
        self.prune(now)
        if len(self.workouts) >= MAX_SESSIONS:
            self.workouts.popitem(last=False)
        session = signals["session"]
        counts = signals["reps"]
        measurements = {
            "analyzed_frames": frames, "frames_with_pose": detected,
            "counted_reps": repetitions,
            "reps_flagged_for_alignment": counts["hip_angle"],
            "reps_flagged_for_shoulders": counts["shoulder_angle"],
            "reps_above_prototype_depth_target": counts["depth"],
            "session_alignment_flag": "hip_angle" in session,
            "session_shoulders_flag": "shoulder_angle" in session,
        }
        eligible = []
        if detected == 0 or detected < frames / 3:
            eligible.append("camera")
        if repetitions == 0:
            eligible.append("cycle")
        if measurements["session_alignment_flag"] or counts["hip_angle"]:
            eligible.append("alignment")
        if measurements["session_shoulders_flag"] or counts["shoulder_angle"]:
            eligible.append("shoulders")
        if counts["depth"]:
            eligible.append("depth")
        eligible.extend(cue for cue in ("tempo", "cycle") if cue not in eligible)
        token = token_urlsafe(24)
        self.workouts[token] = Workout(now + RESULT_TTL, measurements, tuple(eligible))
        return token

    async def get_coaching(self, token, experience):
        now = monotonic()
        self.prune(now)
        workout = self.workouts.get(token)
        if workout is None:
            return None
        if workout.cache and workout.cache[0] == experience:
            return workout.cache[1]

        chosen = workout.eligible[:2]
        source = "rule_based"
        while self.requests and self.requests[0] <= now - 3600:
            self.requests.popleft()

        if (self.provider and workout.measurements["frames_with_pose"] and not workout.attempted
                and not self.busy and len(self.requests) < self.hourly_limit):
            self.busy = workout.attempted = True
            self.requests.append(now)
            try:
                async with asyncio.timeout(PROVIDER_TIMEOUT):
                    result = await self.provider.select(
                        workout.measurements, workout.eligible, experience)
                proposed = (result.first, result.second)
                if proposed[0] != proposed[1] and all(cue in workout.eligible for cue in proposed):
                    chosen = proposed
                    source = "ai_assisted"
            except Exception as error:
                # The optional provider must not prevent a rule-based result.
                logger.warning("Coaching provider unavailable (%s)", type(error).__name__)
            finally:
                self.busy = False

        facts = workout.measurements
        text = (f"KineticEye counted {facts['counted_reps']} completed push-ups "
                f"and detected a pose in {facts['frames_with_pose']} of "
                f"{facts['analyzed_frames']} analyzed frames.")
        result = CoachingResponse(source=source, summary=text,
                                  cues=[CUES[cue][experience == "regular"] for cue in chosen])
        if workout.attempted and workout.cache is None and source == "ai_assisted":
            workout.cache = (experience, result)
        return result


@router.post("/coaching", response_model=CoachingResponse)
async def coaching(body: CoachingRequest, request: Request):
    result = await request.app.state.coaching.get_coaching(body.token, body.experience)
    if result is None:
        return JSONResponse(
            {"error": {"code": "coaching_expired", "message": "This coaching session expired."}},
            status_code=404, headers={"Cache-Control": "no-store"})
    return JSONResponse(result.model_dump(), headers={"Cache-Control": "no-store"})
