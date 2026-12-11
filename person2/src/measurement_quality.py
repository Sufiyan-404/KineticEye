"""Conservative comparisons over completed reps, separate from count and score rules."""

from collections import deque
from math import sqrt
from statistics import mean
from typing import NamedTuple

from pushup_angle_demo import is_valid_number

JOINTS = {
    "pushup": ("shoulder", "elbow", "wrist", "hip", "ankle"),
    "squat": ("shoulder", "hip", "knee", "ankle"),
}
SIDE_VIEW_ONLY = "unsupported_side_view"
RELIABLE_VISIBILITY = .65
COMPARABLE_COVERAGE = .75
MAX_COVERAGE_DRIFT = .10


def frame_confidence(exercise, side, landmarks, posture, readiness, phase):
    if posture == "unsupported_view":
        return "unsupported_view"
    visibility = [landmarks.get(f"{side}_{joint}", {}).get("visibility") for joint in JOINTS[exercise]]
    if not all(is_valid_number(value) for value in visibility):
        return "missing_landmarks"
    if posture == "insufficient_tracking" or min(visibility) < .5:
        return "insufficient_tracking"
    if phase in ("SHALLOW", "INVALID"):
        return "incomplete_cycle"
    if posture not in ("valid", "valid_with_observations") or readiness not in ("ready", "active"):
        return "provisional"
    return "reliable" if min(visibility) >= RELIABLE_VISIBILITY else "provisional"


class RepEvidence(NamedTuple):
    score: float | None
    coverage: float
    components: tuple
    side: str
    trusted_time: bool


class RepMetric:
    def __init__(self):
        self.count = 0
        self.average = self.variation = 0.

    def add(self, value):
        if value is None:
            return
        self.count += 1
        delta = value - self.average
        self.average += delta / self.count
        self.variation += delta * (value - self.average)

    def summary(self):
        return {
            "count": self.count,
            "mean": round(self.average, 3) if self.count else None,
            "sd": round(sqrt(max(0., self.variation / self.count)), 3) if self.count > 1 else None,
        }


class MovementQuality:
    def __init__(self):
        self.first = []
        self.latest = deque(maxlen=3)
        self.metrics = {key: RepMetric() for key in ("duration", "lowering", "rising", "depth", "trunk")}

    def record(self, evidence, *, duration, lowering, rising, depth, trunk):
        if len(self.first) < 3:
            self.first.append(evidence)
        self.latest.append(evidence)
        if evidence.coverage < COMPARABLE_COVERAGE:
            return
        if evidence.trusted_time:
            self.metrics["duration"].add(duration)
            self.metrics["lowering"].add(lowering)
            self.metrics["rising"].add(rising)
        self.metrics["depth"].add(depth)
        self.metrics["trunk"].add(trunk)

    def snapshot(self, reps, score):
        status, change = self.trend(reps, score)
        return {
            "trend_status": status,
            "score_change_points": change,
            "completed_rep_metrics": {key: metric.summary() for key, metric in self.metrics.items()},
        }

    def trend(self, reps, score):
        if reps < 6:
            return "insufficient_repetitions", None
        window = [*self.first, *self.latest]
        if len(window) != 6 or score is None or not all(
            rep.trusted_time and rep.score is not None and rep.coverage >= COMPARABLE_COVERAGE for rep in window
        ) or len({(rep.components, rep.side) for rep in window}) != 1:
            return "incomparable_measurements", None
        if abs(mean(rep.coverage for rep in self.latest) - mean(rep.coverage for rep in self.first)) > MAX_COVERAGE_DRIFT + 1e-8:
            return "incomparable_measurements", None
        return "available", round(mean(rep.score for rep in self.latest) - mean(rep.score for rep in self.first), 1)
