"""Side-view push-up eligibility and counting from pixel-space landmarks."""

import json
import os
from dataclasses import dataclass
from math import hypot, isfinite

from form_analyzer import (BOTTOM_ELBOW_MAX_ANGLE, PHASE_BOTTOM, PHASE_TOP,
                           STATUS_NEEDS_CORRECTION, TOP_ELBOW_MIN_ANGLE)
from pushup_angle_demo import (VISIBILITY_THRESHOLD, analyze_landmarks,
                               find_visibility_problems)
from repetition_counter import (RepetitionCounter, STATE_COMING_UP,
                                STATE_WAITING_FOR_TOP)


@dataclass(frozen=True)
class PushupRules:
    min_visibility: float = VISIBILITY_THRESHOLD
    max_support_slope: float = .55
    min_body_along_support: float = .72
    min_support_span: float = .65
    min_hip_projection: float = .12
    max_hip_projection: float = .88
    max_hip_drop: float = .08
    max_shoulder_drop: float = .015
    max_shoulder_clearance: float = .60
    max_elbow_drop: float = .12
    min_arm_ratio: float = .045
    max_arm_ratio: float = .55
    min_top_clearance: float = .10
    min_descent: float = .08
    max_return_drop: float = .04
    max_wrist_drift: float = .18
    max_ankle_drift: float = .22
    max_ready_wrist_drift: float = .06
    max_frame_jump: float = .45
    max_scale_change: float = 1.65
    ready_seconds: float = .10
    dwell_seconds: float = .055
    hysteresis_degrees: float = 5
    min_rep_seconds: float = .25
    max_gap_seconds: float = 1.5

    @classmethod
    def from_environment(cls):
        values = json.loads(os.getenv("KINETICEYE_PUSHUP_RULES", "{}"))
        if not isinstance(values, dict) or any(
            type(value) not in (int, float) or not isfinite(value) or value <= 0
            for value in values.values()
        ):
            raise ValueError("KINETICEYE_PUSHUP_RULES must contain positive numeric overrides.")
        return cls(**values)


@dataclass(frozen=True)
class Support:
    wrist: tuple[float, float]
    ankle: tuple[float, float]
    hip: tuple[float, float]
    length: float
    direction: float
    clearance: float


def measure_support(chain, rules, image_size=None):
    """Judge broad exercise geometry independently of form-quality cutoffs."""
    joints = ("shoulder", "elbow", "wrist", "hip", "ankle")
    names = [f"left_{joint}" for joint in joints]
    if find_visibility_problems(chain, names, rules.min_visibility):
        return "insufficient_tracking", None
    shoulder, elbow, wrist, hip, ankle = (
        (chain[name]["x"], chain[name]["y"]) for name in names
    )
    if image_size is not None:
        width, height = image_size
        if any(not (0 < x < width - 1 and 0 < y < height - 1)
               for x, y in (shoulder, elbow, wrist, hip, ankle)):
            return "insufficient_tracking", None
    ax, ay = ankle[0] - wrist[0], ankle[1] - wrist[1]
    span = hypot(ax, ay)
    length = hypot(ankle[0] - shoulder[0], ankle[1] - shoulder[1])
    if min(span, length) < 2:
        return "ambiguous", None
    ux, uy = ax / span, ay / span
    # The wrist-to-ankle line estimates the support plane in a side view.
    # Use the upward normal regardless of which direction the athlete faces.
    nx, ny = (uy, -ux) if ux > 0 else (-uy, ux)
    along_body = ((ankle[0] - shoulder[0]) * ux + (ankle[1] - shoulder[1]) * uy) / length
    if abs(uy) > rules.max_support_slope or along_body < rules.min_body_along_support:
        return "incorrect_posture", None
    if span / length < rules.min_support_span:
        return "ambiguous", None

    def height(point):
        return ((point[0] - wrist[0]) * nx + (point[1] - wrist[1]) * ny) / length

    clearance = height(shoulder)
    hip_position = ((hip[0] - shoulder[0]) * ux + (hip[1] - shoulder[1]) * uy) / length
    upper_arm = hypot(elbow[0] - shoulder[0], elbow[1] - shoulder[1]) / length
    forearm = hypot(wrist[0] - elbow[0], wrist[1] - elbow[1]) / length
    if (not rules.min_hip_projection <= hip_position <= rules.max_hip_projection
            or height(hip) < -rules.max_hip_drop
            or not -rules.max_shoulder_drop <= clearance <= rules.max_shoulder_clearance
            or height(elbow) < -rules.max_elbow_drop
            or not all(rules.min_arm_ratio <= arm <= rules.max_arm_ratio for arm in (upper_arm, forearm))):
        return "ambiguous", None
    return "valid", Support(wrist, ankle, hip, length, ux, clearance)


class PushupTracker:
    """Gate phase transitions before passing them to the existing counter."""

    def __init__(self, rules=None):
        self.rules = rules if rules is not None else PushupRules.from_environment()
        self.counter = RepetitionCounter()
        self.reset()

    def reset(self):
        self.counter.reset()
        self.last_rep = None
        self.side = "left"
        self.interrupt()

    def interrupt(self):
        """Discard continuity when the capture geometry changes."""
        self._previous = None
        self._last_seen = None
        self._abandon("continuity")

    def _abandon(self, reason):
        self.reset_reason = reason
        self.counter.abandon_cycle()
        self._candidate = None
        self._top = None
        self._bottom_time = self._rise_time = None
        self.start_frame = None

    @staticmethod
    def _chain(landmarks, side):
        if side == "left":
            return landmarks
        return {"left_" + name[6:]: point for name, point in landmarks.items()
                if name.startswith("right_")}

    def update(self, landmarks, timestamp, frame_index, image_size=None):
        """Return measured angles, form observations, posture, readiness and a completed segment."""
        self.last_rep = None
        self.reset_reason = None
        self.measurement_side = self.side
        rules = self.rules
        chain = self._chain(landmarks, self.side)
        posture, support = measure_support(chain, rules, image_size)
        changed_side = False
        if support is None:
            other = "right" if self.side == "left" else "left"
            alternative = self._chain(landmarks, other)
            other_posture, other_support = measure_support(alternative, rules, image_size)
            if other_support is not None:
                self.measurement_side = other
                chain, posture, support = alternative, other_posture, other_support
                self.side, changed_side = other, True
            elif posture == "insufficient_tracking" and other_posture != posture:
                self.measurement_side = other
                chain, posture = alternative, other_posture

        angles, form, _ = analyze_landmarks(chain)
        if support is None or angles["elbow_angle"] is None:
            lost = self._previous is not None or self._last_seen is not None
            self._previous = None
            self._abandon(posture if support is None else "undefined_elbow")
            if support is not None:
                posture = "ambiguous"
            readiness = "tracking_lost" if lost and posture == "insufficient_tracking" else "paused"
            return angles, form, posture, readiness, None
        if form["form_status"] == STATUS_NEEDS_CORRECTION:
            posture = "valid_with_observations"

        previous = self._previous
        gap = self._last_seen is not None and timestamp - self._last_seen > rules.max_gap_seconds
        interrupted = gap
        if previous is not None:
            ratio = support.length / previous.length
            interrupted |= (support.direction * previous.direction < 0
                            or not 1 / rules.max_scale_change <= ratio <= rules.max_scale_change
                            or _distance(support.hip, previous.hip) > rules.max_frame_jump * previous.length)
        if changed_side or interrupted:
            self._abandon("side_switch" if changed_side else "timestamp_gap" if gap else "geometry_jump")
        self._previous, self._last_seen = support, timestamp
        readiness, segment = self._advance(angles["elbow_angle"], support, timestamp, frame_index)
        return angles, form, posture, readiness, segment

    def _advance(self, elbow, support, timestamp, frame_index):
        rules = self.rules
        waiting = self.counter.state == STATE_WAITING_FOR_TOP
        returning = self.counter.state == STATE_COMING_UP
        if returning and self._rise_time is None and elbow > BOTTOM_ELBOW_MAX_ANGLE + rules.hysteresis_degrees:
            self._rise_time = timestamp
        expected = PHASE_TOP if waiting or returning else PHASE_BOTTOM

        if self._top is not None:
            top, top_time = self._top
            if (_distance(support.wrist, top.wrist) > rules.max_wrist_drift * top.length
                    or _distance(support.ankle, top.ankle) > rules.max_ankle_drift * top.length):
                self._abandon("support_drift")
                return "positioning", None
        else:
            top, top_time = support, timestamp

        if not waiting and not returning and elbow >= TOP_ELBOW_MIN_ANGLE:
            self._top = (support, timestamp)

        hysteresis = rules.hysteresis_degrees if self._candidate is not None else 0
        if expected == PHASE_TOP:
            matches = (elbow >= TOP_ELBOW_MIN_ANGLE - hysteresis
                       and support.clearance >= rules.min_top_clearance)
            if returning:
                matches &= support.clearance >= top.clearance - rules.max_return_drop
                if matches and timestamp - top_time < rules.min_rep_seconds:
                    self._abandon("too_fast")
                    return "positioning", None
        else:
            matches = (elbow <= BOTTOM_ELBOW_MAX_ANGLE + hysteresis
                       and top.clearance - support.clearance >= rules.min_descent)
        if not matches:
            self._candidate = None
            if not waiting and not returning and elbow >= TOP_ELBOW_MIN_ANGLE:
                return "ready", None
            return ("positioning" if waiting else "active"), None
        if self._candidate is None:
            self._candidate = (timestamp, support)
        candidate_time, candidate_support = self._candidate
        if waiting and (_distance(candidate_support.wrist, support.wrist)
                        > rules.max_ready_wrist_drift * candidate_support.length
                        or abs(candidate_support.clearance - support.clearance) > rules.max_return_drop):
            self._candidate = (timestamp, support)
            return "positioning", None
        dwell = rules.ready_seconds if waiting else rules.dwell_seconds
        if timestamp - candidate_time < dwell:
            return ("positioning" if waiting else "active"), None
        self._candidate = None
        if expected == PHASE_BOTTOM:
            self._bottom_time = candidate_time
            self.counter.update(PHASE_BOTTOM)
            return "active", None
        completed = self.counter.update(PHASE_TOP)
        segment = (self.start_frame, frame_index) if completed else None
        if completed:
            self.last_rep = (top_time, self._bottom_time, self._rise_time, candidate_time)
            self._bottom_time = self._rise_time = None
        self.start_frame = frame_index
        self._top = (support, timestamp)
        return "ready", segment


def _distance(first, second):
    return hypot(first[0] - second[0], first[1] - second[1])
