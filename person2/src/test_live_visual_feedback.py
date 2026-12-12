"""Presentation metadata must not assign form ratings to unavailable measurements."""

from types import SimpleNamespace

from live_visual_feedback import visual_feedback
from squat_tracking import SquatRules
from workout_telemetry import ScoreRules


def workout(exercise="pushup", side="right"):
    return SimpleNamespace(exercise=exercise, tracker=SimpleNamespace(side=side, rules=SquatRules()),
                           score_rules=ScoreRules())


def test_pushup_visual_grades_and_measured_side():
    angles = {"elbow_angle": 108, "hip_angle": 155, "shoulder_angle": 65}
    result = visual_feedback(workout(), angles, {"movement_phase": "BOTTOM"}, "valid", "active")
    assert result["side"] == "right"
    assert {key: rating["level"] for key, rating in result["ratings"].items()} == {
        "elbow_angle": "significant", "hip_angle": "moderate", "shoulder_angle": "within",
    }
    top = visual_feedback(workout(), angles, {"movement_phase": "TOP"}, "valid", "ready")
    assert "elbow_angle" not in top["ratings"]


def test_pushup_unavailable_or_ineligible_is_unrated():
    phase = {"movement_phase": "BOTTOM"}
    assert visual_feedback(workout(), {"elbow_angle": 88}, phase, "insufficient_tracking", "paused")["ratings"] == {}
    result = visual_feedback(workout(), {"hip_angle": None, "shoulder_angle": float("nan")},
                             phase, "valid", "active")
    assert result["ratings"] == {}


def test_squat_projected_depth_trunk_knee_and_hip_are_phase_aware():
    exercise = workout("squat", "left")
    angles = {"knee_angle": 99, "hip_angle": 130, "trunk_angle": 65}
    result = visual_feedback(exercise, angles, {"movement_phase": "BOTTOM", "depth_ratio": .12}, "valid", "active")
    assert result["side"] == "left"
    assert {key: rating["level"] for key, rating in result["ratings"].items()} == {
        "knee_angle": "within", "hip_angle": "within", "depth": "moderate", "trunk_angle": "significant",
    }
    descent = visual_feedback(exercise, angles, {"movement_phase": "DESCENT", "depth_ratio": .12},
                              "valid", "active")
    assert set(descent["ratings"]) == {"trunk_angle"}
    unsupported = visual_feedback(exercise, angles, {"movement_phase": "BOTTOM"}, "unsupported_view", "paused")
    assert unsupported["ratings"] == {}
