"""Monocular side-view bodyweight squat analysis using pixel landmarks."""

from dataclasses import dataclass
import json
from math import atan2, degrees, hypot, isfinite
import os

from angle_calculator import calculate_angle
from pushup_angle_demo import find_visibility_problems
from repetition_counter import RepetitionCounter


@dataclass(frozen=True)
class SquatRules:
    visibility: float = .55
    standing_knee: float = 155
    standing_hip: float = 145
    descent_knee: float = 145
    bottom_knee: float = 115
    bottom_hip: float = 145
    min_hip_drop: float = .22
    max_depth_above_knee: float = .18
    max_top_drop: float = .12
    max_foot_drift: float = .13
    max_frame_jump: float = .38
    max_gap: float = .60
    max_cycle_seconds: float = 9
    max_bottom_hold: float = 1.8
    min_descent_seconds: float = .24
    min_ascent_seconds: float = .24
    min_rep_seconds: float = .6
    ready_seconds: float = .12
    dwell_seconds: float = .075
    max_side_width: float = .28
    trunk_observation_degrees: float = 48

    @classmethod
    def from_environment(cls):
        values = json.loads(os.getenv("KINETICEYE_SQUAT_RULES", "{}"))
        if not isinstance(values, dict) or any(
            type(value) not in (int, float) or not isfinite(value) or value <= 0
            for value in values.values()
        ):
            raise ValueError("KINETICEYE_SQUAT_RULES must contain positive numeric overrides.")
        return cls(**values)


JOINTS = ("shoulder", "hip", "knee", "ankle")
TRUNK_OBSERVATION = "The trunk leaned forward beyond the prototype side-view threshold."


@dataclass(frozen=True)
class SidePose:
    shoulder: tuple
    hip: tuple
    knee: tuple
    ankle: tuple
    leg: float
    angles: dict

    @property
    def hip_height(self):
        return self.ankle[1] - self.hip[1]


def distance(a, b):
    return hypot(a[0] - b[0], a[1] - b[1])


def measure_side(landmarks, side, rules, image_size):
    names = [f"{side}_{joint}" for joint in JOINTS]
    if find_visibility_problems(landmarks, names, rules.visibility):
        return "insufficient_tracking", None
    shoulder, hip, knee, ankle = [(landmarks[name]["x"], landmarks[name]["y"]) for name in names]
    if image_size and any(not (0 < x < image_size[0] - 1 and 0 < y < image_size[1] - 1)
                          for x, y in (shoulder, hip, knee, ankle)):
        return "insufficient_tracking", None
    thigh, shin = distance(hip, knee), distance(knee, ankle)
    leg = thigh + shin
    if min(thigh, shin) < 2 or not .40 <= thigh / shin <= 2.5:
        return "ambiguous", None
    if (not .22 <= distance(shoulder, hip) / leg <= .95
            or shoulder[1] >= hip[1] or ankle[1] - knee[1] < .18 * leg
            or ankle[1] - hip[1] < .19 * leg or abs(hip[0] - ankle[0]) > .72 * leg):
        return "incorrect_posture", None
    angles = {
        "knee_angle": calculate_angle(hip, knee, ankle),
        "hip_angle": calculate_angle(shoulder, hip, knee),
        "trunk_angle": degrees(atan2(abs(shoulder[0] - hip[0]), hip[1] - shoulder[1])),
    }
    if angles["knee_angle"] is None or angles["hip_angle"] is None:
        return "ambiguous", None
    return "valid", SidePose(shoulder, hip, knee, ankle, leg, angles)


class SquatTracker:
    """Require a planted, timed standing–descent–bottom–ascent–standing cycle."""

    def __init__(self, rules=None):
        self.rules = rules or SquatRules.from_environment()
        self.counter = RepetitionCounter()
        self.reset()

    def reset(self):
        self.counter.reset()
        self.side = "left"
        self.last_rep = None
        self.interrupt()

    def interrupt(self):
        self._previous = None
        self._abandon()

    def _abandon(self):
        self.counter.abandon_cycle()
        self._anchor = self._held = self._start = self._bottom = self._rise = None
        self._lowest_height = None

    def update(self, landmarks, timestamp, frame_index, image_size=None):
        self.last_rep = None
        rules = self.rules
        other = "right" if self.side == "left" else "left"
        status, pose = measure_side(landmarks, self.side, rules, image_size)
        _, opposite = measure_side(landmarks, other, rules, image_size)
        if pose is None and opposite is not None:
            self.interrupt()
            self.side, pose, opposite, status = other, opposite, None, "valid"
        if pose is not None and opposite is not None and (
            abs(pose.hip[0] - opposite.hip[0]) > rules.max_side_width * pose.leg
            and abs(pose.shoulder[0] - opposite.shoulder[0]) > rules.max_side_width * pose.leg
        ):
            pose, status = None, "unsupported_view"
        if pose is None:
            lost = self._previous is not None and status == "insufficient_tracking"
            self.interrupt()
            return {}, {"movement_phase": "UNKNOWN", "feedback": []}, status, (
                "tracking_lost" if lost else "paused"), None
        if self._previous is not None:
            previous, time = self._previous
            if (timestamp < time or timestamp - time > rules.max_gap
                    or not .65 <= pose.leg / previous.leg <= 1.55
                    or distance(pose.hip, previous.hip) > rules.max_frame_jump * previous.leg):
                self.interrupt()
        self._previous = (pose, timestamp)
        phase, readiness, segment = self._advance(pose, timestamp, frame_index)
        observations = [TRUNK_OBSERVATION] if pose.angles["trunk_angle"] > rules.trunk_observation_degrees else []
        posture = "ambiguous" if phase == "INVALID" else (
            "valid_with_observations" if observations else "valid")
        return pose.angles, {
            "movement_phase": phase, "feedback": observations,
            "depth_ratio": (pose.knee[1] - pose.hip[1]) / pose.leg,
        }, posture, readiness, segment

    def _advance(self, pose, time, frame):
        rules = self.rules
        knee = pose.angles["knee_angle"]
        hip = pose.angles["hip_angle"]
        top = (knee >= rules.standing_knee and hip >= rules.standing_hip
               and pose.hip_height >= .72 * pose.leg
               and abs(pose.ankle[0] - pose.hip[0]) <= .25 * pose.leg)
        if self._anchor is None:
            if not top:
                self._held = None
                return "POSITIONING", "positioning", None
            if (self._held is None or distance(pose.hip, self._held[2].hip) > .055 * pose.leg
                    or distance(pose.ankle, self._held[2].ankle) > .055 * pose.leg):
                self._held = (time, frame, pose)
            if time - self._held[0] >= rules.ready_seconds:
                self._anchor = (time, frame, pose)
                self._held = None
                self.counter.update("TOP")
                return "STANDING", "ready", None
            return "STANDING", "positioning", None
        _, _, anchor = self._anchor
        if distance(pose.ankle, anchor.ankle) > rules.max_foot_drift * anchor.leg:
            self._abandon()
            return "INVALID", "positioning", None
        drop = (anchor.hip_height - pose.hip_height) / anchor.leg
        if self._start is None:
            if top and drop <= rules.max_top_drop:
                self._anchor = (time, frame, pose)
                return "STANDING", "ready", None
            if knee <= rules.descent_knee and drop >= .055:
                self._start = self._anchor[:2]
            else:
                return "POSITIONING", "positioning", None
        if time - self._start[0] > rules.max_cycle_seconds:
            self._abandon()
            return "INVALID", "positioning", None
        at_depth = (knee <= rules.bottom_knee and hip <= rules.bottom_hip and drop >= rules.min_hip_drop
                    and (pose.knee[1] - pose.hip[1]) / anchor.leg <= rules.max_depth_above_knee)
        if self._bottom is None:
            if top and drop <= rules.max_top_drop:
                self._abandon()
                return "SHALLOW", "positioning", None
            if not at_depth:
                self._held = None
                return "DESCENT", "active", None
            if self._held is None:
                self._held = (time, frame, pose)
            if (time - self._held[0] >= rules.dwell_seconds
                    and self._held[0] - self._start[0] >= rules.min_descent_seconds):
                self._bottom = self._held[0]
                self._lowest_height = pose.hip_height
                self._held = None
                self.counter.update("BOTTOM")
            return "BOTTOM", "active", None

        self._lowest_height = min(self._lowest_height, pose.hip_height)
        if at_depth:
            # Re-entry cancels ascent without restarting the original hold clock.
            self._rise = self._held = None
        if self._rise is None:
            if time - self._bottom > rules.max_bottom_hold:
                self._abandon()
                return "INVALID", "positioning", None
            if not at_depth and pose.hip_height - self._lowest_height >= .045 * anchor.leg:
                self._rise = time
            else:
                return "BOTTOM", "active", None
        if not top or drop > rules.max_top_drop:
            self._held = None
            return "ASCENT", "active", None
        if self._held is None:
            if time - self._rise < rules.min_ascent_seconds or time - self._start[0] < rules.min_rep_seconds:
                self._abandon()
                return "INVALID", "positioning", None
            self._held = (time, frame, pose)
        if time - self._held[0] < rules.dwell_seconds:
            return "ASCENT", "active", None
        end_time, end_frame, _ = self._held
        self.counter.update("TOP")
        self.last_rep = (self._start[0], self._bottom, self._rise, end_time)
        segment = (self._start[1], end_frame)
        self._start = self._bottom = self._rise = self._held = self._lowest_height = None
        self._anchor = (time, frame, pose)
        return "COMPLETED", "ready", segment
