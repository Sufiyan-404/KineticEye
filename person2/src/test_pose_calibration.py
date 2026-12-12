"""Known projected geometry and local tracing through the actual recorded path."""

import copy
from pathlib import Path
import sys
from types import SimpleNamespace

import cv2
import numpy as np
import pytest

from angle_calculator import calculate_angle
from pose_adapter import create_person1_detector
from pose_engine import MediaPipeEngine, PoseConfig
from pushup_angle_demo import analyze_landmarks
from pushup_tracking import PushupTracker
from test_pose_engines import fake_model, model_result
from test_pushup_posture import Detector, FRAME, plank_points, pose_data, standing
import video_analysis_demo as video
from yolo_pose import YoloPoseEngine

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "tools"))
import pose_calibration as calibration


@pytest.mark.parametrize("width,height,side", [(1024, 576, "left"), (576, 1024, "right")])
@pytest.mark.parametrize("device,size", [("cpu", 320), ("openvino", 640)])
def test_projected_right_angle_across_adapters(monkeypatch, width, height, side, device, size):
    # Equal diagonals perpendicular in pixels cease to be perpendicular in unit coordinates.
    frame = video._resize_frame(np.zeros((height * 2, width * 2, 3), np.uint8), max(width, height))
    assert frame.shape[:2] == (height, width)
    coords = [(120, 120), (200, 200), (120, 280)]
    if side == "right":
        coords = [(width - x, y) for x, y in coords]
    normalized = [(x / width, y / height) for x, y in coords]
    assert abs(calculate_angle(*normalized) - 90) > 25
    offset = int(side == "right")
    points = [SimpleNamespace(x=0, y=0, visibility=0)] * 33
    for i, (x, y) in zip((11, 13, 15), normalized):
        points[i + offset] = SimpleNamespace(x=x, y=y, visibility=.9)
    graph = SimpleNamespace(process=lambda _: SimpleNamespace(pose_landmarks=SimpleNamespace(landmark=points)))
    pose = SimpleNamespace(Pose=lambda **kw: graph)
    monkeypatch.setitem(sys.modules, "mediapipe", SimpleNamespace(
        solutions=SimpleNamespace(pose=pose, drawing_utils=None)))
    mp = MediaPipeEngine(create_person1_detector(include_all_landmarks=True)).process(frame)
    # Supply the independent COCO ordering, without looking up names in the adapter.
    result = model_result([((1, 1, width - 1, height - 1), .9, {"nose": (1, 1)}, {})], shape=frame.shape[:2])
    for i, xy in zip((5, 7, 9), coords):
        result.keypoints.xy.values[0, i + offset] = xy
        result.keypoints.conf.values[0, i + offset] = .9
    fake_model(monkeypatch, [result])
    yolo = YoloPoseEngine(PoseConfig("yolo", device, size)).process(frame)
    for detector in (mp, yolo):
        chain = PushupTracker._chain(detector.exercise_landmarks(), side)
        assert [(chain["left_" + j]["x"], chain["left_" + j]["y"])
                for j in ("shoulder", "elbow", "wrist")] == coords
        assert analyze_landmarks(chain)[0]["elbow_angle"] == pytest.approx(90)


def replay(monkeypatch, poses, trace=None, times=None):
    class Capture:
        frame = -1

        def read(self):
            self.frame += 1
            return self.frame < len(poses), FRAME

        def get(self, prop):
            if prop == cv2.CAP_PROP_FPS:
                return 15
            if prop == cv2.CAP_PROP_POS_MSEC:
                return 1000 * (times[self.frame] if times else self.frame / 15)
            return len(poses)

        def release(self):
            pass

    monkeypatch.setattr(video, "open_video", lambda _: Capture())
    monkeypatch.setattr(video, "create_person1_detector", lambda **_: Detector(poses))
    return video._collect_frames("control", options=video.VideoOptions(pose_config=PoseConfig()),
                                 completed=[], form_rows=[], diagnostic=trace)


TOP = pose_data(plank_points("top"))
MID = pose_data(plank_points("middle"))
LOW = pose_data(plank_points("bottom"))


def test_unarmed_first_descent_then_valid_cycle_then_unfinished_return(monkeypatch):
    poses = [MID, LOW, LOW] + [TOP] * 5 + [LOW] * 5 + [TOP] * 5 + [LOW] * 5 + [MID]
    trace = calibration.Trace()
    original = replay(monkeypatch, poses)
    assert replay(monkeypatch, poses, trace) == original
    assert original[0].repetitions == 1
    assert trace.rows[1]["phase"] == "BOTTOM" and not trace.rows[1]["bottom"]
    assert [r["frame"] for r in trace.rows if r["top"]] == [5, 14]
    assert [r["frame"] for r in trace.rows if r["bottom"]] == [9, 19]
    assert trace.rows[14]["rep"] == 1 and trace.rows[14]["timing"]
    assert trace.rows[-1]["state"] == "COMING_UP"
    sections = list(calibration.windows(trace.rows, [6, 16]))
    assert [s["completions"] for s in sections] == [[], [14]]


@pytest.mark.parametrize("poses", [
    [standing((280, 182))] * 5 + [LOW] * 5 + [TOP] * 5,
    [TOP] * 5 + [LOW] * 5 + [standing((280, 182))] * 5,
    [TOP] * 5 + [MID] * 5 + [TOP] * 5,
    [TOP] * 30,
    [TOP] * 5 + [LOW] * 5 + [TOP],
    [TOP] * 5 + [LOW] * 5 + [pose_data({})] + [TOP] * 5,
    [TOP] * 5 + [LOW] * 5 + [pose_data(dict(plank_points("bottom"), wrist=None))] + [TOP] * 5,
])
def test_negative_controls_stay_zero_with_diagnostics(monkeypatch, poses):
    trace = calibration.Trace()
    assert replay(monkeypatch, poses, trace)[0].repetitions == 0
    assert not any(r["rep"] for r in trace.rows)


def test_rejection_side_switch_and_timing(monkeypatch):
    trace = calibration.Trace()
    poses = [TOP] * 5 + [LOW] * 5 + [pose_data(plank_points("top"), "right")] * 6
    times = [n / 15 for n in range(len(poses))]
    times[1], times[-1] = 0, 3
    assert replay(monkeypatch, poses, trace, times)[0].repetitions == 0
    assert not trace.rows[1]["trusted_pts"]
    assert trace.rows[10]["reset"] == "side_switch" and trace.rows[10]["rejected"]
    assert trace.rows[10]["side_switch"] and trace.rows[10]["side"] == "right"
    assert trace.rows[-1]["reset"] == "timestamp_gap"


def test_matching_requires_same_video_frame_and_clock(monkeypatch):
    trace = calibration.Trace()
    replay(monkeypatch, [TOP] * 5, trace)
    a = dict(sha256="fixture", size=trace.size, rows=trace.rows)
    b = copy.deepcopy(a)
    b["rows"][1]["side"] = "right"
    b["rows"][2]["eligible"] = False
    pairs = calibration.matched(a, b)
    assert pairs[0]["elbow_delta"] == pairs[0]["shoulder_px"] == 0
    assert pairs[1]["elbow_delta"] is pairs[2]["wrist_px"] is None
    for invalid in [dict(b, sha256="other"), dict(b, rows=b["rows"][:-1]), dict(b, size=[1, 2])]:
        with pytest.raises(ValueError):
            calibration.matched(a, invalid)
    b["rows"][2]["seconds"] += .01
    with pytest.raises(ValueError):
        calibration.matched(a, b)
    with pytest.raises(ValueError):
        list(calibration.windows(trace.rows, [3, 2]))


def test_private_output_and_no_overwrite(tmp_path, monkeypatch):
    target = calibration.ROOT / "calibration-output"
    monkeypatch.setattr(sys, "argv", ["calibration", "trace", "--profile", "mp",
                                      "--out", str(target), "fixture.mp4"])
    with pytest.raises(SystemExit) as caught:
        calibration.main()
    assert caught.value.code == 2
    path = tmp_path / "private.json"
    calibration.save_json(path, {})
    with pytest.raises(FileExistsError):
        calibration.save_json(path, {"test": True})
    assert path.read_text() == "{}"


def test_body_descent_before_ready_and_lost_elbow_are_distinct(monkeypatch):
    hidden = copy.deepcopy(LOW)
    hidden["visibility"]["left_elbow"] = .1
    trace = calibration.Trace()
    replay(monkeypatch, [LOW] * 4 + [TOP] * 5 + [LOW] * 4 + [hidden], trace)
    assert trace.rows[0]["unarmed_bottom"] and not trace.rows[0]["rejected"]
    assert trace.rows[-1]["tracking_loss"] and trace.rows[-1]["rejected"]
    assert trace.rows[-1]["reset"] == "insufficient_tracking"
    assert trace.rows[-1]["elbow_angle"] is None
