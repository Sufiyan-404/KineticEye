"""Synthetic pixel landmarks and transport tests for the squat prototype."""

from dataclasses import replace

import pytest
from fastapi.testclient import TestClient

from api_server import create_app
import live_ws
import pose_adapter
from test_pushup_posture import Detector, FRAME, JPEG, plank_points, pose_data, standing
import video_analysis_demo as video
from squat_tracking import SquatRules, SquatTracker
from workout_telemetry import MAX_REPS, WorkoutAnalysis


def squat(phase="top", *, side="left", leaning=False):
    shoulder, hip, knee, ankle = {
        "top": ((305, 100), (300, 180), (303, 245), (301, 310)),
        "middle": ((324, 126), (294, 205), (321, 250), (301, 310)),
        "bottom": ((338, 153), (280, 240), (333, 252), (301, 310)),
    }[phase]
    if leaning and phase == "bottom":
        shoulder = (373, 196)
    return pose_data(dict(shoulder=shoulder, hip=hip, knee=knee, ankle=ankle), side)


def repetition(**kwargs):
    return [squat(phase, **kwargs) for phase in
            ("top", "middle", "bottom", "middle", "top") for _ in range(6)]


def track(poses, *, tracker=None, times=None, exercise="squat"):
    tracker = tracker or WorkoutAnalysis(exercise)
    times = times if times is not None else [index / 15 for index in range(len(poses))]
    frames = []
    for index, (pose, time) in enumerate(zip(poses, times)):
        frames.append(tracker.update(pose_adapter.pose_data_to_landmarks(pose), time, index, (640, 360)))
    return tracker, frames


@pytest.mark.parametrize("side,leaning", [("left", False), ("right", False), ("left", True)])
def test_complete_squat_with_measured_timing_and_form(side, leaning):
    poses = repetition(side=side, leaning=leaning)
    times = [i * .061 + (i % 4) * .006 for i in range(len(poses))]
    tracker, frames = track(poses, times=times)
    report = tracker.snapshot()
    assert tracker.counter.count == report["completed_repetitions"] == 1
    assert [next(i for i, frame in enumerate(frames) if frame[1]["movement_phase"] == phase)
            for phase in ("STANDING", "DESCENT", "BOTTOM", "ASCENT", "COMPLETED")] == sorted(
                next(i for i, frame in enumerate(frames) if frame[1]["movement_phase"] == phase)
                for phase in ("STANDING", "DESCENT", "BOTTOM", "ASCENT", "COMPLETED"))
    assert report["session_duration_seconds"] == pytest.approx(times[-1], abs=.0006)
    rep, = report["repetitions"]
    assert rep["eccentric_seconds"] > 0 and rep["concentric_seconds"] > 0
    assert rep["duration_seconds"] > rep["eccentric_seconds"] + rep["concentric_seconds"]
    assert rep["estimated_time_under_tension_seconds"] == rep["duration_seconds"]
    assert rep["angle_range_degrees"]["knee_angle"] > 60
    marker, = report["angle_series"]["boundaries"]
    assert marker["number"] == 1
    assert marker["end"] - marker["start"] == pytest.approx(rep["duration_seconds"], abs=.001)
    assert {point["time"] for point in report["angle_series"]["samples"]} <= {round(time, 3) for time in times}
    assert report["form_score"] is not None
    assert report["bilateral_symmetry"] is None and report["heel_movement"] is None
    if leaning:
        assert any("trunk leaned" in msg for msg in rep["form_observations"])


def move_joint(pose, name, point):
    return dict(pose, landmarks=dict(pose["landmarks"], **{f"left_{name}": point}))


@pytest.mark.parametrize("activity", ["standing", "walking", "elbows", "curl", "isolated_knee",
                                      "seated_start", "long_hold", "bending", "shallow",
                                      "partial", "jitter"])
def test_non_squat_or_incomplete_sequences_do_not_count(activity):
    top, middle, bottom = [squat(phase) for phase in ("top", "middle", "bottom")]

    def upright_arm(wrist):
        arm = standing(wrist)["landmarks"]
        pose = move_joint(top, "elbow", arm["left_elbow"])
        return move_joint(pose, "wrist", wrist)

    arms = [upright_arm(wrist) for wrist in ((280, 182), (332, 130), (307, 92))]
    motion = {
        "standing": [top] * 30,
        "walking": [top, move_joint(middle, "ankle", (255, 300)),
                    move_joint(middle, "ankle", (355, 310))] * 10,
        "elbows": [arms[0]] * 7 + [arms[1]] * 7 + [arms[0]] * 7,
        "curl": [arms[0]] * 7 + [arms[2]] * 7 + [arms[0]] * 7,
        "isolated_knee": [top] * 7 + [move_joint(top, "knee", (360, 232))] * 7 + [top] * 7,
        "seated_start": [bottom] * 10 + [middle] * 7 + [top] * 8,
        "long_hold": [top] * 6 + [middle] * 6 + [bottom] * 40 + [middle] * 6 + [top] * 6,
        "bending": [top] * 7 + [move_joint(top, "shoulder", (376, 165))] * 7 + [top] * 7,
        "shallow": [top] * 7 + [middle] * 10 + [top] * 7,
        "partial": [top] * 7 + [middle] * 7 + [bottom] * 10,
        "jitter": [top] * 7 + [middle] * 7 + [bottom, middle] * 6 + [top] * 7,
    }[activity]
    tracker, _ = track(motion)
    report = tracker.snapshot()
    assert report["completed_repetitions"] == 0 and report["repetitions"] == []
    assert report["form_score"] is None and report["score_status"] == "insufficient_data"


@pytest.mark.parametrize("interruption", ["missing", "confidence", "side", "jump", "planted_foot", "gap"])
def test_incomplete_cycle_is_discarded_and_completed_rep_is_kept(interruption):
    top, middle, bottom = [squat(phase) for phase in ("top", "middle", "bottom")]
    first = repetition() + [middle] * 6 + [bottom] * 6
    tail = [middle] * 6 + [top] * 6
    gap = 0.
    if interruption == "missing":
        first += [pose_data({})]
    elif interruption == "confidence":
        weak = squat("bottom")
        weak["visibility"]["left_ankle"] = .1
        first += [weak]
    elif interruption == "side":
        tail = [squat("middle", side="right")] * 6 + [squat(side="right")] * 6
    elif interruption == "jump":
        first += [pose_data({name[5:]: (x + 110, y) for name, (x, y) in bottom["landmarks"].items()})]
    elif interruption == "planted_foot":
        first += [move_joint(bottom, "ankle", (331, 310))]
    else:
        gap = 1.
    times = [index / 15 for index in range(len(first))]
    times.extend((len(first) + index) / 15 + gap for index in range(len(tail)))
    tracker, frames = track(first + tail, times=times)
    assert tracker.counter.count == len(tracker.snapshot()["repetitions"]) == 1
    if interruption in ("missing", "confidence"):
        assert frames[len(first) - 1][3] == "tracking_lost"


def test_front_view_is_rejected_and_missing_has_no_score_or_confidence():
    front = squat()
    for key, point in list(front["landmarks"].items()):
        front["landmarks"][key.replace("left", "right")] = (point[0] + 65, point[1])
        front["visibility"][key.replace("left", "right")] = .95
    _, frames = track([front] * 10)
    assert all(reply[2] == "unsupported_view" for reply in frames)
    tracker, _ = track([pose_data({})] * 10)
    report = tracker.snapshot()
    assert report["tracking"]["coverage"] == 0
    assert report["tracking"]["mean_min_landmark_visibility"] is None and report["form_score"] is None


def test_squat_depth_override_and_legacy_pushup_timing():
    squat_tracker = WorkoutAnalysis("squat")
    squat_tracker.tracker = SquatTracker(replace(SquatRules(), min_hip_drop=.80))
    squat_tracker.counter = squat_tracker.tracker.counter
    assert track(repetition(), tracker=squat_tracker)[0].counter.count == 0
    pushups = [pose_data(plank_points(phase)) for phase in ("top", "middle", "bottom", "middle", "top") for _ in range(5)]
    tracker, _ = track(pushups, exercise="pushup")
    report = tracker.snapshot()
    assert report["completed_repetitions"] == 1
    assert report["repetitions"][0]["angle_range_degrees"]["elbow_angle"] > 40


@pytest.mark.parametrize("exercise", ["pushup", "squat"])
@pytest.mark.parametrize("intervals", [(67,), (44,), (67, 44)])
def test_live_sampling_cadence_keeps_cycles_and_rejects_interrupted_returns(exercise, intervals):
    # Keep wall-clock phase length fixed as the number of camera samples changes.
    cycle = ["top", "middle", "bottom", "middle", "top"]
    phases = cycle * 5 + ["middle", "bottom", "lost", "top"]
    poses, times = [], []
    elapsed = 0
    for index, phase in enumerate(phases):
        if phase == "lost":
            pose = pose_data({})
        else:
            pose = squat(phase) if exercise == "squat" else pose_data(plank_points(phase))
        while elapsed < (index + 1) * 400:
            poses.append(pose)
            times.append(elapsed / 1000)
            elapsed += intervals[((len(times) - 1) // 12) % len(intervals)]
    tracker, _ = track(poses, times=times, exercise=exercise)
    assert tracker.counter.count == 5


def test_report_bounds_rep_list_and_measures_consistency():
    tracker, _ = track(repetition() * (MAX_REPS + 3))
    report = tracker.snapshot()
    assert report["completed_repetitions"] == MAX_REPS + 3
    assert len(report["repetitions"]) == MAX_REPS and report["repetitions_omitted"] == 3
    assert report["tempo_cv"] is not None and report["primary_joint_range_cv"] == 0
    assert report["form_score_change_points"] is not None


def test_low_session_coverage_with_a_completed_rep_has_no_session_score():
    tracker, _ = track([pose_data({})] * 60 + repetition())
    report = tracker.snapshot()
    assert report["completed_repetitions"] == 1 and report["tracking"]["coverage"] < .65
    assert report["form_score"] is None
    assert report["repetitions"][0]["form_score"] is not None


def test_live_and_recorded_squat_paths_and_frame_id(monkeypatch):
    poses = repetition(side="right")
    monkeypatch.setattr(pose_adapter, "create_person1_detector", lambda **_: Detector(poses))
    times = iter(i / 15 for i in range(len(poses)))
    monkeypatch.setattr(live_ws, "monotonic", lambda: next(times))

    class Capture:
        def __init__(self):
            self.index = 0

        def get(self, prop):
            if prop == video.cv2.CAP_PROP_POS_MSEC:
                # A visible edit discontinuity retains its effect on measured time.
                return (self.index - 1) * 67 + (120 if self.index > 12 else 0)
            return 15 if prop == video.cv2.CAP_PROP_FPS else len(poses)

        def read(self):
            self.index += 1
            return (True, FRAME) if self.index <= len(poses) else (False, None)

        def release(self):
            pass

    monkeypatch.setattr(video, "open_video", lambda _: Capture())
    monkeypatch.setattr(video, "create_person1_detector", lambda **_: Detector(poses))
    with TestClient(create_app()) as client:
        with client.websocket_connect("/ws/live?exercise=squat", headers={"Origin": "http://localhost:5173"}) as ws:
            assert ws.receive_json() == {"type": "ready", "repetitions": 0, "supports_finish": True,
                                         "pose_engine": "mediapipe", "pose_device": "cpu"}
            report = None
            for index in range(len(poses)):
                ws.send_json({"type": "frame", "id": index + 1})
                ws.send_bytes(JPEG)
                result = ws.receive_json()
                assert result["frame_id"] == index + 1 and result["exercise"] == "squat"
                report = result.get("workout", report)
            assert result["repetitions"] == report["completed_repetitions"] == 1
            ws.send_json({"type": "reset"})
            assert ws.receive_json() == {"type": "reset", "repetitions": 0}
        file = {"file": ("fixture.mp4", b"fixture", "video/mp4")}
        assert client.post("/analyze-video?exercise=unknown", files=file).status_code == 422
        response = client.post("/analyze-video?exercise=squat", files=file)
    assert response.status_code == 200, response.text
    data = response.json()
    recorded = data["form_feedback"]["workout"]
    assert data["repetitions"] == recorded["completed_repetitions"] == 1
    assert recorded["session_duration_seconds"] == pytest.approx(2.063)
    assert "coaching_token" not in data


@pytest.mark.parametrize("interval", [.044, .067, .1])
@pytest.mark.parametrize("motion,expected", [
    ("hold", 0), ("rebound", 0), ("stalled_rebound", 0), ("return_to_depth", 0),
    ("short_reentry", 1), ("continuous_ascent", 1), ("normal", 1), ("incomplete", 0),
])
def test_bottom_hold_requires_leaving_depth(interval, motion, expected):
    top, middle, bottom = [squat(phase) for phase in ("top", "middle", "bottom")]
    rebound = move_joint(bottom, "hip", (280, 233))
    n = round(.4 / interval)
    hold = round(2 / interval)
    extra = {
        "hold": [bottom] * hold,
        "rebound": [rebound] + [bottom] * hold,
        "stalled_rebound": [rebound] * hold,
        "return_to_depth": [middle] * n + [bottom] * hold,
        "short_reentry": [middle] * n + [bottom] * n,
        "continuous_ascent": [middle] * hold,
        "normal": [],
        "incomplete": [],
    }[motion]
    poses = [top] * n + [middle] * n + [bottom] * n + extra + [middle] * n
    if motion != "incomplete":
        poses += [top] * n
    tracker, frames = track(poses, times=[i * interval for i in range(len(poses))])
    assert tracker.counter.count == expected
    if motion == "stalled_rebound":
        assert frames[3 * n][1]["movement_phase"] == "BOTTOM"


def test_failed_live_initialization_closes_detector(monkeypatch):
    closed = []
    detector = Detector([])
    monkeypatch.setattr(detector, "close", lambda: closed.append(True))
    monkeypatch.setattr(pose_adapter, "create_person1_detector", lambda **_: detector)
    monkeypatch.setenv("KINETICEYE_SQUAT_RULES", '{"typo": 1}')
    with pytest.raises(TypeError, match="typo"):
        live_ws.Session("squat")
    assert closed == [True]
