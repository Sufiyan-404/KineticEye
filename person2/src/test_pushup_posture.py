"""Synthetic landmarks exercise the two analysis entry points without a camera."""

import cv2
import numpy as np
import pytest

import live_ws
import pose_adapter
import video_analysis_demo as video
from pushup_tracking import PushupTracker

FRAME = np.zeros((360, 640, 3), dtype=np.uint8)
JPEG = cv2.imencode(".jpg", FRAME)[1].tobytes()


def pose_data(points, side="left"):
    landmarks = {f"{side}_{name}": point for name, point in points.items()}
    return {"pose_detected": bool(points), "landmarks": landmarks,
            "visibility": dict.fromkeys(landmarks, 0.98)}


class Detector:
    def __init__(self, poses):
        self.poses = iter(poses)

    def detect_pose(self, frame, draw):
        return frame, next(self.poses)

    def close(self):
        pass


def run_live(monkeypatch, poses):
    times = iter(i / 15 for i in range(len(poses)))
    monkeypatch.setattr(live_ws, "monotonic", lambda: next(times))
    monkeypatch.setattr(pose_adapter, "create_person1_detector", lambda **_: Detector(poses))
    session = live_ws.Session()
    try:
        return [session.process(JPEG) for _ in poses]
    finally:
        session.close()


def run_recorded(monkeypatch, poses, options=None):
    class Capture:
        def __init__(self):
            self.frames = iter(poses)

        def get(self, prop):
            return 15 if prop == cv2.CAP_PROP_FPS else len(poses)

        def read(self):
            return (True, FRAME) if next(self.frames, None) is not None else (False, None)

        def release(self):
            pass

    monkeypatch.setattr(video, "open_video", lambda _: Capture())
    monkeypatch.setattr(video, "create_person1_detector", lambda **_: Detector(poses))
    return video.analyze_recorded("fixture.mp4", options or video.VideoOptions(), None)


def standing(wrist):
    return pose_data(dict(shoulder=(280, 75), elbow=(280, 130), wrist=wrist,
                          hip=(285, 180), ankle=(290, 311)))


def plank_points(phase, sag=False):
    shoulder, elbow, hip = {
        "top": ((420, 150), (420, 210), (270, 201)),
        "middle": ((411, 186), (434, 220), (267, 222)),
        "bottom": ((393, 218), (427, 231), (260, 233)),
    }[phase]
    if sag:
        hip = (hip[0], hip[1] + 39)
    return dict(shoulder=shoulder, elbow=elbow, wrist=(420, 270), hip=hip, ankle=(115, 253))


def track(poses, times=None, tracker=None):
    tracker = tracker or PushupTracker()
    times = times if times is not None else (i / 15 for i in range(len(poses)))
    results = [
        tracker.update(pose_adapter.pose_data_to_landmarks(pose), timestamp, i)
        for i, (pose, timestamp) in enumerate(zip(poses, times))
    ]
    return tracker, results



@pytest.mark.parametrize("path", ["live", "recorded"])
def test_standing_elbow_cycle_does_not_count(monkeypatch, path):
    top = standing((280, 182))
    bottom = standing((332, 130))
    poses = [top] * 5 + [bottom] * 5 + [top] * 5
    if path == "live":
        assert run_live(monkeypatch, poses)[-1]["repetitions"] == 0
    else:
        summary, report = run_recorded(monkeypatch, poses)
        assert summary.repetitions == 0
        assert report["repetitions"] == []
        assert report["coaching_signals"]["session"] == []


@pytest.mark.parametrize("wrist", [(307, 92), (332, 130)])
def test_upright_curls_and_press_motion_stay_ineligible(wrist):
    poses = [standing((280, 182))] * 5 + [standing(wrist)] * 5 + [standing((280, 182))] * 5
    tracker, results = track(poses)
    assert [results[i][1]["movement_phase"] for i in (2, 7, 12)] == ["TOP", "BOTTOM", "TOP"]
    assert tracker.counter.count == 0
    assert all(sample[3] == "paused" for sample in results)


def test_overhead_shoulder_press_does_not_count():
    points = dict(shoulder=(280, 105), elbow=(280, 55), hip=(285, 180), ankle=(290, 311))
    top = pose_data(dict(points, wrist=(280, 8)))
    bottom = pose_data(dict(points, wrist=(332, 55)))
    tracker, results = track([top] * 5 + [bottom] * 5 + [top] * 5)
    assert [results[i][1]["movement_phase"] for i in (2, 7, 12)] == ["TOP", "BOTTOM", "TOP"]
    assert tracker.counter.count == 0


@pytest.mark.parametrize("side,sag", [("left", False), ("right", False), ("left", True)])
def test_eligible_reps_and_form_observations(monkeypatch, side, sag):
    top = pose_data(plank_points("top", sag), side)
    bottom = pose_data(plank_points("bottom", sag), side)
    poses = [top] * 5 + [bottom] * 5 + [top] * 5
    replies = run_live(monkeypatch, poses)
    summary, report = run_recorded(monkeypatch, poses)
    assert replies[-1]["repetitions"] == summary.repetitions == len(report["repetitions"]) == 1
    if sag:
        assert any(result["posture_status"] == "valid_with_observations" for result in replies)
        assert report["coaching_signals"]["reps"]["hip_angle"] == 1


def test_stationary_plank_and_elbow_motion_without_body_descent():
    top = pose_data(plank_points("top"))
    bent = pose_data(dict(plank_points("top"), elbow=(510, 210)))
    tracker, results = track([top] * 10 + [bent] * 5 + [top] * 5)
    assert results[11][1]["movement_phase"] == "BOTTOM"
    assert tracker.counter.count == 0


@pytest.mark.parametrize("interruption", ["standing", "missing", "low_confidence", "side", "jump", "gap"])
def test_incomplete_cycle_is_abandoned_and_completed_count_is_preserved(interruption):
    top, bottom = [pose_data(plank_points(phase)) for phase in ("top", "bottom")]
    sequence = [top] * 5 + [bottom] * 5 + [top] * 5 + [bottom] * 5
    after = [top] * 7
    pause = 0.
    if interruption == "standing":
        sequence += [standing((280, 182))]
    elif interruption == "missing":
        sequence += [pose_data({})]
    elif interruption == "low_confidence":
        hidden = pose_data(plank_points("bottom"))
        hidden["visibility"]["left_ankle"] = .15
        sequence += [hidden]
    elif interruption == "side":
        after = [pose_data(plank_points("top"), "right")] * 7
    elif interruption == "jump":
        after = [pose_data({name: (x + 160, y) for name, (x, y) in plank_points("top").items()})] * 7
    else:
        pause = 2.
    times = [i / 15 for i in range(len(sequence))]
    times.extend((len(sequence) + i) / 15 + pause for i in range(len(after)))
    tracker, results = track(sequence + after, times)
    assert sum(result[-1] is not None for result in results) == tracker.counter.count == 1
    if interruption in {"missing", "low_confidence"}:
        assert results[len(sequence) - 1][2:4] == ("insufficient_tracking", "tracking_lost")


def test_reset_during_partial_and_threshold_jitter():
    top = pose_data(plank_points("top"))
    bottom = pose_data(plank_points("bottom"))
    middle = pose_data(plank_points("middle"))
    tracker, _ = track([top] * 5 + [bottom] * 5)
    tracker.reset()
    track([top] * 5 + [bottom, middle] * 5 + [top] * 5, tracker=tracker)
    assert tracker.counter.count == 0


def test_fast_cycle_does_not_count_later_when_top_is_held():
    top = pose_data(plank_points("top"))
    bottom = pose_data(plank_points("bottom"))
    tracker, _ = track([top, top, bottom, bottom, top, top, top],
                      [0., .11, .13, .19, .22, .36, .52])
    assert tracker.counter.count == 0


def test_hysteresis_accepts_small_bottom_jitter_but_rejects_a_single_spike():
    top = pose_data(plank_points("top"))
    middle = pose_data(plank_points("middle"))
    crossed = pose_data(dict(plank_points("bottom"), elbow=(423, 231)))
    just_above_threshold = pose_data(dict(plank_points("bottom"), elbow=(422, 231)))
    outside_hysteresis = pose_data(dict(plank_points("bottom"), elbow=(420, 231)))
    for following, expected in ((just_above_threshold, 1), (outside_hysteresis, 0)):
        tracker, _ = track([top] * 5 + [middle] * 3 + [crossed, following] + [top] * 5)
        assert tracker.counter.count == expected


def test_uploaded_feedback_cannot_recount_an_interrupted_cycle(monkeypatch):
    top, bottom = [pose_data(plank_points(phase), "right") for phase in ("top", "bottom")]
    poses = [top] * 5 + [bottom] * 5 + [top] * 5 + [bottom] * 5 + [standing((280, 182))] + [top] * 5
    summary, report = run_recorded(monkeypatch, poses)
    assert summary.repetitions == len(report["repetitions"]) == 1
    assert report["repetitions"][0]["end_frame"] < 15


def test_clamped_landmark_at_image_edge_pauses_count():
    tracker = PushupTracker()
    clipped = pose_data(dict(plank_points("top"), ankle=(0, 253)))
    assert tracker.update(pose_adapter.pose_data_to_landmarks(clipped), 0., 0, (640, 360))[2:4] == (
        "insufficient_tracking", "paused")


def test_calibration_override_updates_new_trackers(monkeypatch):
    monkeypatch.setenv("KINETICEYE_PUSHUP_RULES", '{"min_descent": 0.6}')
    top, bottom = [pose_data(plank_points(phase)) for phase in ("top", "bottom")]
    tracker, _ = track([top] * 5 + [bottom] * 5 + [top] * 5)
    assert tracker.counter.count == 0


def test_pixel_scale_and_mirrored_side_keep_count():
    for scale, mirrored in ((.5, False), (1.5, True)):
        def transformed(phase):
            return pose_data({joint: (scale * ((640 - x) if mirrored else x), scale * y)
                              for joint, (x, y) in plank_points(phase).items()})
        tracker, _ = track([transformed("top")] * 5 + [transformed("bottom")] * 5
                           + [transformed("top")] * 5)
        assert tracker.side == "left"
        assert tracker.counter.count == 1
