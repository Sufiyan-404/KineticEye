import pytest

from angle_series import AngleSeries
from measurement_quality import MovementQuality, RepEvidence, frame_confidence
from tools.tracking_filters import LandmarkFilter
from workout_telemetry import WorkoutAnalysis


def record(quality, score, coverage=.95, side="left", components=("depth", "alignment", "tempo"), trusted=True):
    quality.record(RepEvidence(score, coverage, components, side, trusted), duration=1.5, lowering=.6,
                   rising=.5, depth=score, trunk=30)


def test_measured_change_compares_first_and_last_completed_rep_windows():
    quality = MovementQuality()
    for score in (80, 81, 82, 20, 79, 76, 77, 78):
        record(quality, score)
    output = quality.snapshot(8, 75)
    assert output["trend_status"] == "available"
    assert output["score_change_points"] == -4
    assert output["completed_rep_metrics"]["duration"] == {"count": 8, "mean": 1.5, "sd": 0}
    assert output["completed_rep_metrics"]["depth"]["sd"] > 0


@pytest.mark.parametrize("last_rep", [
    {"coverage": .70}, {"side": "right"}, {"components": ("depth", "alignment")}, {"trusted": False},
])
def test_does_not_replace_bad_terminal_reps_with_older_good_reps(last_rep):
    quality = MovementQuality()
    for _ in range(6):
        record(quality, 80)
    record(quality, 72, **last_rep)
    assert quality.trend(7, 80) == ("incomparable_measurements", None)
    if last_rep.get("trusted") is False:
        assert quality.metrics["duration"].summary()["count"] == 6
        assert quality.metrics["depth"].summary()["count"] == 7


def test_quality_decline_with_lower_visibility_coverage_remains_unavailable():
    quality = MovementQuality()
    for score, coverage in [(80, 1.)] * 3 + [(65, .81)] * 3:
        record(quality, score, coverage)
    assert quality.trend(6, 72) == ("incomparable_measurements", None)
    assert quality.trend(5, 72) == ("insufficient_repetitions", None)


def test_confidence_states_and_bilateral_unavailable_even_with_two_visible_sides():
    joints = {f"{side}_{joint}": {"visibility": .95} for side in ("left", "right")
              for joint in ("shoulder", "elbow", "wrist", "hip", "knee", "ankle")}
    assert frame_confidence("pushup", "left", joints, "valid", "active", "TOP") == "reliable"
    assert frame_confidence("squat", "right", joints, "unsupported_view", "paused", "UNKNOWN") == "unsupported_view"
    assert frame_confidence("squat", "right", joints, "valid", "positioning", "SHALLOW") == "incomplete_cycle"
    joints["left_ankle"]["visibility"] = .61
    assert frame_confidence("pushup", "left", joints, "valid", "active", "TOP") == "provisional"
    joints["left_ankle"]["visibility"] = .45
    assert frame_confidence("pushup", "left", joints, "insufficient_tracking", "paused", "TOP") == "insufficient_tracking"
    del joints["left_ankle"]
    assert frame_confidence("pushup", "left", joints, "insufficient_tracking", "paused", "TOP") == "missing_landmarks"
    workout = WorkoutAnalysis("squat")
    workout.update(joints, 0, 0, (640, 480))
    result = workout.snapshot()
    assert result["bilateral_symmetry"] is None and result["bilateral_status"] == "unsupported_side_view"
    assert result["movement_quality"]["completed_rep_metrics"]["duration"]["count"] == 0


def test_long_session_keeps_bounded_latest_window_with_real_gaps_and_marker_limit():
    series = AngleSeries("squat")
    for tick in range(1700):
        time = tick * .2
        valid = tick < 1500 or tick >= 1520
        series.update(time, {"knee_angle": 100} if valid else {}, valid, "left")
        if tick and tick % 5 == 0:
            series.rep(tick // 5, (time - .8, time - .6, time - .4, time))
    result = series.snapshot()
    assert len(result["samples"]) == 600 and result["evicted_samples"] == 1100
    assert result["samples"][0]["time"] == 220
    assert result["samples"][-1]["time"] == 339.8
    assert sum(not point["valid"] for point in result["samples"]) == 20
    assert len(result["boundaries"]) == 50 and result["boundaries_truncated"]
    assert result["boundaries"][-1]["end"] == 339


@pytest.mark.parametrize("mode", ["ema", "one-euro"])
def test_experimental_filters_handle_variable_time_visibility_and_context_reset(mode):
    candidate = LandmarkFilter(mode)
    context = ("pushup", "left", 640, 480, "subject-1", "session-1")
    def point(time, x, *, visibility=.9, key=context):
        return candidate.update(time, {"hip": (x, .4, visibility)}, key)
    assert point(0, .2) == {"hip": (.2, .4)}
    between = point(.04, .6)["hip"][0]
    assert .2 < between < .6
    assert point(.08, .5, visibility=.3) == {}
    assert point(.12, .7) == {"hip": (.7, .4)}
    assert point(.54, .9) == {"hip": (.9, .4)}
    assert point(.58, .1, key=(*context[:-2], "subject-2", "session-1")) == {"hip": (.1, .4)}
    for i, replacement in ((0, "squat"), (1, "right"), (2, 800), (5, "session-2")):
        altered = list(context)
        altered[i] = replacement
        assert point(.61 + i * .03, .23, key=tuple(altered)) == {"hip": (.23, .4)}
    assert point(.50, .35) == {"hip": (.35, .4)}
