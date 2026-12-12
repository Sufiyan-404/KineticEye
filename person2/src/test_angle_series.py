from types import SimpleNamespace

from angle_series import AngleSeries
from live_visual_feedback import reference_phase
from repetition_counter import STATE_COMING_UP, STATE_GOING_DOWN


def test_sampling_records_real_variable_timestamps_and_marks_short_tracking_gaps():
    recorder = AngleSeries("pushup")
    recorder.update(10.000, {"elbow_angle": 170, "hip_angle": 163}, True, "left")
    recorder.update(10.071, {"elbow_angle": 150}, True, "left")
    recorder.update(10.110, {}, False, "left")
    recorder.update(10.228, {"elbow_angle": 100, "hip_angle": 157}, True, "left")
    recorder.update(10.474, {"elbow_angle": 120, "hip_angle": 159}, True, "right")
    recorder.update(10.714, {}, False, "right")
    recorder.update(10.951, {"elbow_angle": 165}, True, "right")
    series = recorder.snapshot()
    assert [point["time"] for point in series["samples"]] == [0, .228, .474, .714, .951]
    assert series["samples"][1]["breaks"] == ["elbow_angle", "hip_angle"]
    assert series["samples"][2]["breaks"] == ["elbow_angle", "hip_angle"]
    assert series["samples"][3]["valid"] is False and series["samples"][3]["angles"] == {}
    assert series["samples"][4]["angles"] == {"elbow_angle": 165}


def test_skips_untrusted_timestamps_and_does_not_publish_ambiguous_rep_boundaries():
    recorder = AngleSeries("squat")
    recorder.update(1, {}, False, "left", trusted_time=False)
    assert recorder.snapshot() is None
    recorder.update(2, {"knee_angle": 170}, True, "left")
    recorder.update(2.12, {"knee_angle": 90}, True, "left", trusted_time=False)
    recorder.update(2.37, {"knee_angle": 160, "trunk_angle": 20}, True, "left")
    recorder.rep(1, (2, 2.12, None, 2.37))
    recorder.update(2.9, {"knee_angle": 155}, True, "left")
    recorder.rep(2, (2.37, 2.5, 2.6, 2.9))
    series = recorder.snapshot()
    assert [point["time"] for point in series["samples"]] == [0, .37, .9]
    assert series["samples"][1]["breaks"] == ["knee_angle", "hip_angle", "trunk_angle"]
    assert series["boundaries"] == [{"number": 2, "start": .37, "end": .9}]


def test_bound_and_reset_independently_of_scoring(monkeypatch):
    monkeypatch.setenv("KINETICEYE_ANGLE_SAMPLE_HZ", "4")
    monkeypatch.setenv("KINETICEYE_ANGLE_MAX_SAMPLES", "20")
    recorder = AngleSeries("squat")
    for index in range(25):
        recorder.update(index * .25, {"knee_angle": 90}, True, "left")
    recorder.rep(1, (0, .2, .4, .5))
    recorder.rep(2, (4, 4.2, 4.4, 4.5))
    series = recorder.snapshot()
    assert series["sample_hz"] == 4 and series["truncated"] is True
    assert len(series["samples"]) == 20 and series["samples"][0]["time"] == 1.25
    assert series["boundaries"] == [{"number": 2, "start": 4, "end": 4.5}]
    assert AngleSeries("squat").snapshot() is None


def test_reference_phase_uses_tracker_state_and_rejects_missing_or_low_confidence_joints():
    joints = ("shoulder", "elbow", "wrist", "hip", "knee", "ankle", "heel", "foot_index")
    landmarks = {f"right_{joint}": {"visibility": .92} for joint in joints}
    workout = SimpleNamespace(exercise="pushup", tracker=SimpleNamespace(side="right"),
                              counter=SimpleNamespace(state=STATE_GOING_DOWN))
    assert reference_phase(workout, landmarks, "TOP", "valid", "ready") == "start"
    assert reference_phase(workout, landmarks, "MIDDLE", "valid", "active") == "lowering"
    assert reference_phase(workout, landmarks, "BOTTOM", "valid", "active") == "bottom"
    workout.counter.state = STATE_COMING_UP
    assert reference_phase(workout, landmarks, "MIDDLE", "valid", "active") == "rising"
    assert reference_phase(workout, landmarks, "MIDDLE", "valid", "tracking_lost") is None
    landmarks["right_knee"]["visibility"] = .61
    assert reference_phase(workout, landmarks, "MIDDLE", "valid", "active") is None
    landmarks["right_knee"]["visibility"] = .92
    workout.exercise = "squat"
    for phase, expected in (("STANDING", "start"), ("DESCENT", "lowering"), ("BOTTOM", "bottom"), ("ASCENT", "rising")):
        assert reference_phase(workout, landmarks, phase, "valid_with_observations", "active") == expected
    del landmarks["right_heel"]
    assert reference_phase(workout, landmarks, "STANDING", "valid", "ready") is None
