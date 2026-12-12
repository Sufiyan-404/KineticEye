"""Versioned, bounded, deterministic workout results shared across exercises."""

from collections import deque
from dataclasses import asdict, dataclass
import hashlib
import json
from math import isfinite, sqrt
import os

from angle_series import AngleSeries
from measurement_quality import MovementQuality, RELIABLE_VISIBILITY, RepEvidence, SIDE_VIEW_ONLY
from pushup_angle_demo import is_valid_number
from pushup_tracking import PushupTracker
from squat_tracking import JOINTS, SquatTracker

EXERCISES = ("pushup", "squat")
MAX_REPS = 50
MAX_SAMPLES = 1800


@dataclass(frozen=True)
class ScoreRules:
    depth_weight: float = .5
    alignment_weight: float = .3
    tempo_weight: float = .2
    min_coverage: float = .65
    min_component_weight: float = .7
    pushup_depth_goal: float = 90
    pushup_depth_limit: float = 110
    pushup_alignment_goal: float = 160
    pushup_alignment_limit: float = 125
    squat_depth_goal: float = 0
    squat_depth_limit: float = .18
    squat_trunk_goal: float = 40
    squat_trunk_limit: float = 65
    tempo_goal_seconds: float = .40

    @classmethod
    def from_environment(cls):
        values = json.loads(os.getenv("KINETICEYE_SCORE_RULES", "{}"))
        if not isinstance(values, dict) or any(
            type(value) not in (int, float) or not isfinite(value) for value in values.values()
        ):
            raise ValueError("KINETICEYE_SCORE_RULES must contain finite numeric overrides.")
        rules = cls(**values)
        if (min(rules.depth_weight, rules.alignment_weight, rules.tempo_weight,
                rules.tempo_goal_seconds) <= 0 or not 0 < rules.min_coverage <= 1
                or not 0 < rules.min_component_weight <= 1
                or rules.pushup_depth_goal >= rules.pushup_depth_limit
                or rules.pushup_alignment_goal <= rules.pushup_alignment_limit
                or rules.squat_trunk_goal >= rules.squat_trunk_limit
                or rules.squat_depth_goal >= rules.squat_depth_limit):
            raise ValueError("Invalid score ranges, weights, or coverage thresholds.")
        return rules


def score_between(value, goal, limit):
    if value is None:
        return None
    return 100 * max(0, min(1, (value - limit) / (goal - limit)))


@dataclass(frozen=True)
class Sample:
    time: float
    angles: dict
    depth: float | None
    observations: tuple
    eligible: bool


class WorkoutAnalysis:
    def __init__(self, exercise, pose_engine="mediapipe", pose_device="cpu", pose_config=None):
        self.exercise = exercise
        self.pose_engine = pose_engine
        self.pose_device = pose_device
        self.tracker = SquatTracker() if exercise == "squat" else PushupTracker()
        self.score_rules = ScoreRules.from_environment()
        measurement = [pose_config, asdict(self.tracker.rules), asdict(self.score_rules)]
        self.pose_config = (hashlib.sha256(json.dumps(measurement, sort_keys=True).encode()).hexdigest()[:24]
                            if pose_config else None)
        self.counter = self.tracker.counter
        self.reset()

    def reset(self):
        self.tracker.reset()
        self.samples = deque(maxlen=MAX_SAMPLES)
        self.series = AngleSeries(self.exercise)
        self.reps = deque(maxlen=MAX_REPS)
        self.quality = MovementQuality()
        self.angle_ranges = {}
        self.observations = {}
        self.frames = self.tracked = self.eligible = self.scored = 0
        self.confidence_total = self.score_total = self.component_coverage = 0.
        self.duration_total = self.duration_squared = self.tension = 0.
        self.rom_total = self.rom_squared = 0.
        self.rom_count = 0
        self.first_time = self.last_time = None

    def interrupt(self):
        self.tracker.interrupt()
        self.samples.clear()
        self.series.interrupt()

    def update(self, landmarks, timestamp, frame_index, image_size, *, trusted_time=True, presentation_landmarks=None):
        result = self.tracker.update(landmarks, timestamp, frame_index, image_size)
        angles, form, posture, _, segment = result
        if self.first_time is None:
            self.first_time = timestamp
        self.last_time = timestamp
        self.frames += 1
        required = JOINTS if self.exercise == "squat" else ("shoulder", "elbow", "wrist", "hip", "ankle")
        side = self.tracker.side
        visibility = [landmarks.get(f"{side}_{joint}", {}).get("visibility") for joint in required]
        minimum = self.tracker.rules.visibility if self.exercise == "squat" else self.tracker.rules.min_visibility
        if posture != "insufficient_tracking" and all(is_valid_number(value) and value >= minimum for value in visibility):
            self.tracked += 1
            self.confidence_total += min(visibility)
        eligible = posture in ("valid", "valid_with_observations")
        if eligible:
            self.eligible += 1
            for name, angle in angles.items():
                if is_valid_number(angle):
                    low, high = self.angle_ranges.get(name, (angle, angle))
                    self.angle_ranges[name] = min(low, angle), max(high, angle)
        observations = tuple(form.get("feedback", ())) if posture == "valid_with_observations" else ()
        self.samples.append(Sample(timestamp, angles, form.get("depth_ratio"), observations, eligible))
        series_visibility = visibility if presentation_landmarks is None else [
            presentation_landmarks.get(f"{side}_{joint}", {}).get("visibility") for joint in required]
        reliable_series = eligible and all(
            is_valid_number(value) and value >= RELIABLE_VISIBILITY for value in series_visibility
        )
        self.series.update(timestamp, angles, reliable_series, side, trusted_time=trusted_time)
        if segment is not None:
            timing = self.tracker.last_rep
            self.series.rep(self.counter.count, timing)
            self._record_rep(segment, timing)
        return result

    def _record_rep(self, segment, timing):
        start, bottom, rise, end = timing
        while self.samples and self.samples[0].time < start:
            self.samples.popleft()
        sample_rows = [sample for sample in self.samples if sample.time <= end]
        usable = [sample for sample in sample_rows if sample.eligible]
        complete_window = bool(sample_rows and sample_rows[0].time == start and sample_rows[-1].time == end)
        coverage = len(usable) / len(sample_rows) if complete_window else 0.
        metrics = {}
        for sample in usable:
            for name, value in sample.angles.items():
                if is_valid_number(value):
                    metrics.setdefault(name, []).append(value)
        ranges = {name: round(max(values) - min(values), 2) for name, values in metrics.items()}
        observations = dict.fromkeys(message for sample in usable for message in sample.observations)
        rules = self.score_rules
        eccentric = max(0., bottom - start)
        concentric = end - rise if rise is not None and rise < end else None
        duration = max(0., end - start)
        primary = "knee_angle" if self.exercise == "squat" else "elbow_angle"
        minimum_angle = min(metrics.get(primary, ()), default=None)
        if self.exercise == "squat":
            depth = min((sample.depth for sample in usable if sample.depth is not None), default=None)
            depth_score = score_between(depth, rules.squat_depth_goal, rules.squat_depth_limit)
            alignment = score_between(max(metrics.get("trunk_angle", ()), default=None),
                                      rules.squat_trunk_goal, rules.squat_trunk_limit)
            if depth is not None and depth > rules.squat_depth_goal:
                observations["Hip height stayed above the projected knee level at the deepest measured point."] = None
        else:
            depth = None
            depth_score = score_between(minimum_angle, rules.pushup_depth_goal, rules.pushup_depth_limit)
            alignment = score_between(min(metrics.get("hip_angle", ()), default=None),
                                      rules.pushup_alignment_goal, rules.pushup_alignment_limit)
        tempo = min(100., 100 * min(eccentric, concentric) / rules.tempo_goal_seconds) if concentric is not None else None
        components = {"depth": depth_score, "alignment": alignment, "tempo": tempo}
        weights = dict(depth=rules.depth_weight, alignment=rules.alignment_weight, tempo=rules.tempo_weight)
        available = sum(weights[key] for key, value in components.items() if value is not None)
        scoring_coverage = available / sum(weights.values())
        score = None
        if coverage >= rules.min_coverage and scoring_coverage >= rules.min_component_weight:
            score = round(sum(value * weights[key] for key, value in components.items()
                              if value is not None) / available, 1)
            self.scored += 1
            self.score_total += score
        self.component_coverage += scoring_coverage if coverage >= rules.min_coverage else 0.
        self.duration_total += duration
        self.duration_squared += duration**2
        self.tension += duration
        primary_rom = ranges.get(primary)
        if primary_rom is not None:
            self.rom_count += 1
            self.rom_total += primary_rom
            self.rom_squared += primary_rom**2
        minimum_hip = min(metrics.get("hip_angle", ()), default=None)
        maximum_trunk = max(metrics.get("trunk_angle", ()), default=None)
        evidence = RepEvidence(score, coverage, tuple(key for key, value in components.items() if value is not None),
                               self.tracker.side, self.series.has_trusted_timing(start, end))
        self.quality.record(evidence, duration=duration, lowering=eccentric, rising=concentric,
                            depth=depth if self.exercise == "squat" else minimum_angle,
                            trunk=maximum_trunk if self.exercise == "squat" else minimum_hip)
        self.reps.append({
            "number": self.counter.count, "start_frame": segment[0], "end_frame": segment[1],
            "duration_seconds": round(duration, 3), "eccentric_seconds": round(eccentric, 3),
            "concentric_seconds": round(concentric, 3) if concentric is not None else None,
            "estimated_time_under_tension_seconds": round(duration, 3), "angle_range_degrees": ranges,
            "minimum_primary_angle_degrees": round(minimum_angle, 2) if minimum_angle is not None else None,
            "minimum_hip_angle_degrees": round(minimum_hip, 2) if minimum_hip is not None else None,
            "maximum_trunk_angle_degrees": round(maximum_trunk, 2) if maximum_trunk is not None else None,
            "projected_depth_above_knee_ratio": round(depth, 3) if depth is not None else None,
            "tracking_coverage": round(coverage, 3), "form_score": score,
            "scoring_coverage": round(scoring_coverage, 3) if coverage >= rules.min_coverage else 0.,
            "score_components": {name: round(value, 1) if value is not None else None
                                 for name, value in components.items()} if score is not None else None,
            "form_observations": list(observations)[:8],
        })
        for message in observations:
            if len(self.observations) < 12:
                self.observations.setdefault(message, None)

    def snapshot(self, *, recent=MAX_REPS, include_angles=True):
        count = self.counter.count
        rules = self.score_rules
        tracking = self.tracked / self.frames if self.frames else None
        scored_fraction = self.scored / count if count else 0.
        score = (round(self.score_total / self.scored, 1) if self.scored
                 and scored_fraction >= rules.min_coverage and tracking is not None and tracking >= rules.min_coverage else None)
        quality = self.quality.snapshot(count, score)
        result = {
            "schema_version": 1, "exercise": self.exercise, "pose_engine": self.pose_engine, "pose_device": self.pose_device,
            "pose_config": self.pose_config,
            "completed_repetitions": count,
            "session_duration_seconds": round(max(0., self.last_time - self.first_time), 3) if self.frames else None,
            "estimated_time_under_tension_seconds": round(self.tension, 3),
            "repetitions": list(self.reps)[-recent:], "repetitions_omitted": max(0, count - min(recent, len(self.reps))),
            "angle_range_degrees": {name: round(high - low, 2) for name, (low, high) in self.angle_ranges.items()},
            "form_score": score, "score_status": "available" if score is not None else "insufficient_data",
            "scoring_coverage": round(self.component_coverage / count, 3) if count else None,
            "tracking": {"frames": self.frames, "tracked_frames": self.tracked, "eligible_frames": self.eligible,
                         "coverage": round(tracking, 3) if tracking is not None else None,
                         "eligible_coverage": round(self.eligible / self.frames, 3) if self.frames else None,
                         "mean_min_landmark_visibility": round(self.confidence_total / self.tracked, 3) if self.tracked and self.pose_engine == "mediapipe" else None},
            "tempo_cv": _cv(self.duration_total, self.duration_squared, count),
            "primary_joint_range_cv": _cv(self.rom_total, self.rom_squared, self.rom_count),
            "form_score_change_points": quality["score_change_points"],
            "movement_quality": quality,
            "bilateral_symmetry": None, "bilateral_status": SIDE_VIEW_ONLY,
            "heel_movement": None, "form_observations": list(self.observations),
            "measurement_limitations": ["Side-view 2D projection. Bilateral symmetry and heel motion are unavailable.",
                                        "The heuristic score and any score trend are not clinical or fatigue measures."],
        }
        if self.pose_engine == "yolo":
            result["measurement_limitations"].append(
                "YOLO COCO keypoint score gates differ from MediaPipe visibility. No foot or depth landmarks are inferred.")
        if include_angles and (series := self.series.snapshot()) is not None:
            result["angle_series"] = series
        return result


def _cv(total, squared, count):
    if count < 2 or total <= 0:
        return None
    average = total / count
    return round(sqrt(max(0., squared / count - average**2)) / average, 3)
