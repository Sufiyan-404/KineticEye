"""Exercise both adapters without importing the optional inference packages."""

from dataclasses import replace
import sys
from threading import Lock
from types import SimpleNamespace

import numpy as np
import pytest
from fastapi.testclient import TestClient

from api_server import create_app
import live_ws
from pose_engine import MODEL_NAME, MediaPipeEngine, PoseConfig, PoseEngineUnavailable, create_pose_engine
from test_pushup_posture import Detector, FRAME, JPEG, plank_points, pose_data, standing
import video_analysis_demo as video
from yolo_pose import COCO_LANDMARKS, YoloPoseEngine
import yolo_pose


class Tensor:
    def __init__(self, values):
        self.values = np.asarray(values)

    def __getitem__(self, index):
        return Tensor(self.values[index])

    def cpu(self):
        return self

    def tolist(self):
        return self.values.tolist()


def model_result(people, *, shape=FRAME.shape[:2], no_confidence=False):
    bounds, scores, rows, certainty = [], [], [], []
    for box, score, points, keypoint_scores in people:
        bounds.append(box)
        scores.append(score)
        rows.append([points.get(name, (0, 0)) for name in COCO_LANDMARKS])
        certainty.append([keypoint_scores.get(name, .95) if name in points else 0 for name in COCO_LANDMARKS])
    return SimpleNamespace(
        orig_shape=shape,
        boxes=SimpleNamespace(conf=Tensor(scores), xyxy=Tensor(bounds)),
        keypoints=SimpleNamespace(xy=Tensor(rows), conf=None if no_confidence else Tensor(certainty)),
        speed={"preprocess": 1., "inference": 4., "postprocess": 2.},
    )


def person(phase="top", side="left", *, box=(105, 130, 450, 285), score=.85):
    return box, score, pose_data(plank_points(phase), side)["landmarks"], {}


class Model:
    task = "pose"

    def __init__(self, results):
        self.results = iter(results)
        self.calls = []

    def predict(self, **kwargs):
        self.calls.append(kwargs)
        return [next(self.results)]


def fake_model(monkeypatch, results):
    model = Model(results)
    monkeypatch.setattr(yolo_pose, "_load_model", lambda config: (model, Lock()))
    return model


def test_mediapipe_contract_without_optional_dependencies(monkeypatch):
    monkeypatch.delenv("KINETICEYE_POSE_ENGINE", raising=False)
    monkeypatch.setitem(sys.modules, "torch", None)
    monkeypatch.setitem(sys.modules, "ultralytics", None)
    points = pose_data(plank_points("top"), "right")
    points["landmarks"]["left_heel"] = (100, 200)
    points["visibility"]["left_heel"] = .8
    points["visibility"]["right_knee"] = .2
    engine = create_pose_engine(lambda **kwargs: Detector([points]))
    pose = engine.process(FRAME, frame_id=4, timestamp=.5)
    assert (pose.engine, pose.device, pose.confidence_kind) == ("mediapipe", "cpu", "visibility")
    assert (pose.width, pose.height, pose.frame_id, pose.timestamp) == (640, 360, 4, .5)
    assert pose.person_confidence is None and pose.tracking_valid
    assert pose.landmarks["left_heel"].confidence == .8 and "left_heel" in pose.capabilities
    assert "left_heel" not in pose.overlay_landmarks()


def test_yolo_mapping_keeps_source_pixels_anatomical_sides_and_confidence(monkeypatch):
    box, score, points, _ = person(side="right")
    points["left_knee"] = (701, 251)
    points["right_knee"] = (300, 900)  # outside the image
    points["left_eye"] = (0, 0)       # missing YOLO placeholder
    frame = np.zeros((810, 901, 3), dtype=np.uint8)
    result = model_result([(box, score, points, {"left_knee": .42})], shape=frame.shape[:2])
    model = fake_model(monkeypatch, [result])
    detector = YoloPoseEngine(PoseConfig(engine="yolo", image_size=640, keypoint_confidence=.4))
    pose = detector.process(frame, frame_id=3, timestamp=.17)
    assert (pose.width, pose.height) == (901, 810)
    assert (pose.engine, pose.device, pose.confidence_kind) == ("yolo", "cpu", "keypoint_score")
    assert (pose.frame_id, pose.timestamp, pose.person_confidence, pose.subject_id) == (3, .17, .85, 1)
    assert pose.tracking_valid and pose.is_reliable("left_knee")
    assert len(pose.capabilities) == 17 and "left_heel" not in pose.capabilities
    assert "left_eye" not in pose.landmarks and "right_knee" not in pose.landmarks
    assert pose.landmarks["left_knee"].confidence == .42
    assert pose.exercise_landmarks()["left_knee"] == {"x": 701, "y": 251, "visibility": 1.}
    assert pose.overlay_landmarks()["right_wrist"] == {"x": 420, "y": 270}
    assert "left_wrist" not in pose.overlay_landmarks()
    assert model.calls[0]["source"] is frame and model.calls[0]["imgsz"] == 640
    assert not model.calls[0]["rect"]


def test_missing_or_low_yolo_confidence_is_not_invented(monkeypatch):
    box, score, points, _ = person()
    fake_model(monkeypatch, [
        model_result([(box, score, points, {"left_wrist": .4})]),
        model_result([person()], no_confidence=True),
    ])
    engine = YoloPoseEngine(PoseConfig(engine="yolo"))
    first, second = (engine.process(FRAME) for _ in range(2))
    assert first.person_detected and not first.tracking_valid
    assert first.landmarks["left_wrist"].confidence == .4
    assert "left_wrist" not in first.exercise_landmarks()
    assert second.person_detected and not second.landmarks and not second.tracking_valid


def test_subject_selection_follows_overlap_then_reacquires_and_resets(monkeypatch):
    first = person(box=(90, 135, 350, 280), score=.85)
    preferred = person(box=(360, 30, 630, 345), score=.93)
    fake_model(monkeypatch, [
        model_result([first]), model_result([preferred, first]),
        model_result([preferred]), model_result([]), model_result([preferred]),
        model_result([preferred, first]),
    ])
    engine = YoloPoseEngine(PoseConfig(engine="yolo"))
    a, b, c, missing = [engine.process(FRAME, timestamp=i / 10) for i in range(4)]
    assert a.subject_id == b.subject_id and b.person_confidence == first[1]
    assert c.subject_id != b.subject_id and c.person_confidence == preferred[1]
    assert missing.subject_id is None and not missing.person_detected
    assert engine.process(FRAME, timestamp=2.).subject_id != c.subject_id
    engine.reset()
    assert engine.process(FRAME, timestamp=2.1).subject_id == 4


def test_offline_model_is_required_and_fallback_is_explicit(tmp_path, monkeypatch):
    config = PoseConfig(engine="yolo", model_path=tmp_path / MODEL_NAME)
    with pytest.raises(PoseEngineUnavailable, match="local official"):
        create_pose_engine(lambda **_: pytest.fail("implicit fallback"), config)
    assert isinstance(create_pose_engine(lambda **_: Detector([]),
                                         replace(config, fallback="mediapipe")), MediaPipeEngine)
    config.model_path.touch()
    monkeypatch.setitem(sys.modules, "ultralytics", None)
    with pytest.raises(PoseEngineUnavailable, match="optional YOLO dependencies"):
        YoloPoseEngine(config)


def test_cuda_mps_availability_and_explicit_cpu_fallback(monkeypatch, tmp_path):
    model_path = tmp_path / MODEL_NAME
    model_path.touch()
    monkeypatch.setattr(yolo_pose, "model_fingerprint", lambda _: yolo_pose.WEIGHT_SHA256)
    model = Model([])
    initialized = []
    monkeypatch.setattr(yolo_pose, "_models", {})
    monkeypatch.setitem(sys.modules, "torch", SimpleNamespace(
        cuda=SimpleNamespace(is_available=lambda: False),
        backends=SimpleNamespace(mps=SimpleNamespace(is_available=lambda: False)),
        set_num_threads=lambda count: initialized.append(count),
    ))
    monkeypatch.setitem(sys.modules, "ultralytics", SimpleNamespace(YOLO=lambda *_args, **_kw: model))
    for device in ("cuda", "mps"):
        config = PoseConfig(engine="yolo", model_path=model_path, device=device)
        with pytest.raises(PoseEngineUnavailable, match="unavailable"):
            YoloPoseEngine(config)
        engine = create_pose_engine(lambda **_: pytest.fail("unexpected MediaPipe fallback"),
                                    replace(config, fallback="cpu"))
        assert engine.device == "cpu"
    assert initialized == [4]   # one cached CPU model, separate session state


@pytest.mark.parametrize("mode", ["live", "recorded"])
def test_yolo_routes_share_posture_gate_and_preserve_checkpoints(monkeypatch, mode):
    upright_top = standing((280, 182))["landmarks"]
    upright_bottom = standing((332, 130))["landmarks"]
    poses = ([(110, 50, 480, 340), .9, upright_top, {}],
             [(110, 50, 480, 340), .9, upright_bottom, {}],
             [(110, 50, 480, 340), .9, upright_top, {}],
             person("top"), person("bottom"), person("top"))
    samples = [model_result([person_result]) for person_result in poses for _ in range(6)]
    fake_model(monkeypatch, samples + [model_result([person("top")])])
    monkeypatch.setenv("KINETICEYE_POSE_ENGINE", "yolo")
    if mode == "live":
        timestamps = iter(i / 15 for i in range(len(samples) + 1))
        monkeypatch.setattr(live_ws, "monotonic", lambda: next(timestamps))
        with TestClient(create_app()) as client:
            with client.websocket_connect("/ws/live", headers={"Origin": "http://localhost:5173"}) as ws:
                assert ws.receive_json()["type"] == "ready"
                for index in range(len(samples)):
                    ws.send_json({"type": "frame", "id": index + 1})
                    ws.send_bytes(JPEG)
                    reply = ws.receive_json()
                    assert reply["pose_engine"] == "yolo" and reply["frame_id"] == index + 1
                    if index < 18:
                        assert reply["repetitions"] == 0
                assert reply["repetitions"] == 1
                ws.send_json({"type": "reset"})
                assert ws.receive_json() == {"type": "reset", "repetitions": 0}
                ws.send_bytes(JPEG)
                assert ws.receive_json()["readiness"] == "positioning"
    else:
        class Capture:
            frames = iter(samples)

            def get(self, prop):
                return 15 if prop == video.cv2.CAP_PROP_FPS else len(samples)

            def read(self):
                return (True, FRAME) if next(self.frames, None) is not None else (False, None)

            def release(self):
                pass

        monkeypatch.setattr(video, "open_video", lambda path: Capture())
        with TestClient(create_app()) as client:
            response = client.post("/analyze-video", files={"file": ("fixture.mp4", b"fixture", "video/mp4")})
        assert response.status_code == 200, response.text
        result = response.json()
        report = result["form_feedback"]
        assert result["repetitions"] == len(report["repetitions"]) == 1
        assert report["repetitions"][0]["start_frame"] >= 18
        assert (report["workout"]["pose_engine"], report["workout"]["pose_device"]) == ("yolo", "cpu")


def test_engine_change_fails_before_accepting_mixed_measurements(monkeypatch):
    samples = [model_result([person(phase)]) for phase in
               ("top", "bottom", "top", "bottom", "top") for _ in range(6)]
    fake_model(monkeypatch, samples)
    original = YoloPoseEngine(PoseConfig(engine="yolo"))
    timestamps = iter(i / 15 for i in range(len(samples)))

    class ChangingEngine:
        name, device, config, checkpoint = original.name, original.device, original.config, original.checkpoint
        def process(self, frame, **kwargs):
            pose = original.process(frame, **kwargs)
            return replace(pose, engine="mediapipe") if pose.frame_id >= 24 else pose

        close = original.close

    monkeypatch.setattr(live_ws, "create_pose_engine", lambda *_: ChangingEngine())
    monkeypatch.setattr(live_ws, "monotonic", lambda: next(timestamps))
    session = live_ws.Session()
    try:
        results = [session.process(JPEG) for _ in range(24)]
        with pytest.raises(PoseEngineUnavailable, match="Pose engine changed"):
            session.process(JPEG)
    finally:
        session.close()
    assert results[17]["repetitions"] == 1
    assert session.tracker.snapshot()["completed_repetitions"] == 1
    assert session.tracker.snapshot()["pose_engine"] == "yolo"


def test_unavailable_engine_is_reported_by_both_api_paths(monkeypatch, tmp_path):
    monkeypatch.setenv("KINETICEYE_POSE_ENGINE", "yolo")
    monkeypatch.setenv("KINETICEYE_YOLO_MODEL", str(tmp_path / MODEL_NAME))
    monkeypatch.setenv("KINETICEYE_POSE_FALLBACK", "none")
    monkeypatch.setattr(video, "open_video", lambda path: SimpleNamespace(get=lambda key: 15, release=lambda: None))
    with TestClient(create_app()) as client:
        response = client.post("/analyze-video", files={"file": ("fixture.mp4", b"fixture", "video/mp4")})
        assert response.status_code == 503
        assert response.json()["error"]["code"] == "pose_engine_unavailable"
        assert str(tmp_path) not in response.text
        with client.websocket_connect("/ws/live", headers={"Origin": "http://localhost:5173"}) as ws:
            reply = ws.receive_json()
            assert reply["type"] == "error" and MODEL_NAME in reply["message"]
            assert str(tmp_path) not in reply["message"]


def test_engine_choices_and_explicit_mediapipe_recovery(monkeypatch, tmp_path):
    monkeypatch.setenv("KINETICEYE_POSE_ENGINE", "yolo")
    monkeypatch.setenv("KINETICEYE_YOLO_MODEL", str(tmp_path / MODEL_NAME))
    monkeypatch.setenv("KINETICEYE_POSE_FALLBACK", "none")
    import pose_adapter
    monkeypatch.setattr(pose_adapter, "create_person1_detector", lambda **_: Detector([]))
    with TestClient(create_app()) as client:
        status = client.get("/pose-engines").json()
        assert [engine["id"] for engine in status["engines"]] == ["mediapipe"]
        assert MODEL_NAME in status["unavailable"]
        with client.websocket_connect("/ws/live?engine=yolo", headers={"Origin": "http://localhost:5173"}) as ws:
            failure = ws.receive_json()
            assert failure["type"] == "error" and failure["fatal"]
        with client.websocket_connect("/ws/live?engine=mediapipe", headers={"Origin": "http://localhost:5173"}) as ws:
            ready = ws.receive_json()
            assert (ready["pose_engine"], ready["pose_device"]) == ("mediapipe", "cpu")
    monkeypatch.setenv("KINETICEYE_POSE_FALLBACK", "mediapipe")
    with TestClient(create_app()) as client:
        with client.websocket_connect("/ws/live?engine=yolo", headers={"Origin": "http://localhost:5173"}) as ws:
            assert ws.receive_json()["pose_engine"] == "mediapipe"


@pytest.mark.parametrize("mode", ["live", "recorded"])
def test_yolo_squat_validated_cycle_and_provenance(monkeypatch, mode):
    from test_squat_workout import repetition
    samples = [model_result([[(90, 30, 490, 350), .95, pose["landmarks"], {}]]) for pose in repetition()]
    fake_model(monkeypatch, samples)
    monkeypatch.setenv("KINETICEYE_POSE_ENGINE", "yolo")
    if mode == "live":
        timestamps = iter(i / 15 for i in range(len(samples)))
        monkeypatch.setattr(live_ws, "monotonic", lambda: next(timestamps))
        with TestClient(create_app()) as client:
            with client.websocket_connect("/ws/live?exercise=squat&engine=yolo",
                                          headers={"Origin": "http://localhost:5173"}) as ws:
                assert ws.receive_json()["pose_engine"] == "yolo"
                for _ in samples:
                    ws.send_bytes(JPEG)
                    assert ws.receive_json()["type"] == "analysis"
                ws.send_json({"type": "finish"})
                record = ws.receive_json()["workout"]
    else:
        class Capture:
            frames = iter(samples)
            number = 0

            def get(self, prop):
                if prop == video.cv2.CAP_PROP_POS_MSEC:
                    return (self.number - 1) * 1000 / 15
                return 15 if prop == video.cv2.CAP_PROP_FPS else len(samples)

            def read(self):
                self.number += 1
                return (True, FRAME) if next(self.frames, None) is not None else (False, None)

            def release(self):
                pass

        monkeypatch.setattr(video, "open_video", lambda _: Capture())
        with TestClient(create_app()) as client:
            response = client.post("/analyze-video?exercise=squat&engine=yolo",
                                   files={"file": ("fixture.mp4", b"fixture", "video/mp4")})
            assert response.status_code == 200, response.text
            record = response.json()["form_feedback"]["workout"]
    assert record["completed_repetitions"] == 1
    assert (record["pose_engine"], record["pose_device"]) == ("yolo", "cpu")
    assert len(record["pose_config"]) == 24
    assert record["tracking"]["mean_min_landmark_visibility"] is None
    assert record["bilateral_symmetry"] is None and record["heel_movement"] is None
    assert record["angle_series"]["boundaries"][0]["number"] == 1


def test_yolo_visual_gate_preserves_analyzable_joints_without_claiming_high_confidence():
    from pose_engine import PoseFrame, PoseLandmark

    pose = PoseFrame(640, 360, {"left_knee": PoseLandmark(100, 200, .6)}, ("left_knee",),
                     "yolo", "cpu", "keypoint_score", True, keypoint_threshold=.5)
    assert "left_knee" in pose.exercise_landmarks()
    assert "left_knee" in pose.overlay_landmarks()
    assert "left_knee" not in pose.exercise_landmarks(presentation=True)


def test_openvino_size_mismatch_fails_before_inference(tmp_path):
    folder = tmp_path / yolo_pose.OPENVINO_DIRECTORY
    folder.mkdir()
    (folder / "yolo26n-pose.xml").write_text('<net><data shape="1,3,320,320" /></net>')
    (folder / "yolo26n-pose.bin").touch()
    (folder / "metadata.yaml").touch()
    config = PoseConfig(engine="yolo", device="openvino", image_size=640, model_path=folder)
    with pytest.raises(PoseEngineUnavailable, match="export size"):
        yolo_pose.validate_model_path(config)


@pytest.mark.parametrize("device", ["cpu", "cuda", "mps"])
def test_engine_listing_checks_dependencies_and_device(monkeypatch, tmp_path, device):
    monkeypatch.setenv("KINETICEYE_POSE_ENGINE", "yolo")
    monkeypatch.setenv("KINETICEYE_YOLO_DEVICE", device)
    path = tmp_path / MODEL_NAME
    path.touch()
    monkeypatch.setenv("KINETICEYE_YOLO_MODEL", str(path))
    monkeypatch.setattr(yolo_pose, "find_spec", lambda name: None)
    with TestClient(create_app()) as client:
        status = client.get("/pose-engines").json()
        assert "optional YOLO dependencies" in status["unavailable"]
        assert [item["id"] for item in status["engines"]] == ["mediapipe"]
        monkeypatch.setattr(yolo_pose, "find_spec", lambda name: object())
        hardware = SimpleNamespace(is_available=lambda: False, device_count=lambda: 1)
        monkeypatch.setitem(sys.modules, "torch", SimpleNamespace(
            cuda=hardware, backends=SimpleNamespace(mps=hardware)))
        if device != "cpu":
            status = client.get("/pose-engines").json()
            assert "unavailable" in status["unavailable"]
            assert len(status["engines"]) == 1
        hardware.is_available = lambda: True
        options = client.get("/pose-engines").json()["engines"]
        assert options[1]["id"] == "yolo" and options[1]["device"] == device
