import cv2
import numpy as np
from fastapi.testclient import TestClient

import live_ws
import pose_adapter
from api_server import create_app
from test_pushup_posture import plank_points, pose_data

ORIGIN = {"origin": "http://localhost:5173"}
FRAME = cv2.imencode(".jpg", np.zeros((360, 640, 3), np.uint8))[1].tobytes()


class Detector:
    sample = ("left", "top")
    closed = False

    def detect_pose(self, frame, draw):
        side, phase = self.sample
        if side == "hidden":
            return frame, pose_data({})
        return frame, pose_data(plank_points(phase), side)

    def close(self):
        self.closed = True


def sample(socket, detector, clock, side, phase, frames=1):
    detector.sample = side, phase
    for _ in range(frames):
        clock[0] += .07
        socket.send_bytes(FRAME)
        result = socket.receive_json()
    return result


def test_right_side_full_partial_and_stationary_cycles(monkeypatch):
    detector = Detector()
    clock = [1.]
    monkeypatch.setattr(live_ws, "monotonic", lambda: clock[0])
    monkeypatch.setattr(pose_adapter, "create_person1_detector", lambda **_: detector)
    with TestClient(create_app()) as client:
        with client.websocket_connect("/ws/live", headers=ORIGIN) as ws:
            assert ws.receive_json()["type"] == "ready"
            phases = ["bottom", "top", "middle", "top", "bottom", "top", "top"]
            results = [sample(ws, detector, clock, "right", phase, frames=4) for phase in phases]
            assert [r["phase"].lower() for r in results] == phases
            assert [r["repetitions"] for r in results] == [0, 0, 0, 0, 0, 1, 1]
            assert results[4]["visual_feedback"]["side"] == "right"
            assert "elbow_angle" in results[4]["visual_feedback"]["ratings"]
            assert "elbow_angle" not in results[5]["visual_feedback"]["ratings"]
            sample(ws, detector, clock, "right", "bottom", frames=4)
            ws.send_json({"type": "reset"})
            assert ws.receive_json() == {"type": "reset", "repetitions": 0}
            assert sample(ws, detector, clock, "right", "top", frames=4)["repetitions"] == 0
    assert detector.closed


def test_sessions_and_tracking_continuity(monkeypatch):
    first, second = Detector(), Detector()
    detectors = iter((first, second))
    monkeypatch.setattr(pose_adapter, "create_person1_detector", lambda **_: next(detectors))
    clock = [1.]
    monkeypatch.setattr(live_ws, "monotonic", lambda: clock[0])
    with TestClient(create_app()) as client:
        with client.websocket_connect("/ws/live", headers=ORIGIN) as one:
            assert one.receive_json()["type"] == "ready"
            sample(one, first, clock, "left", "top", frames=4)
            sample(one, first, clock, "left", "bottom", frames=4)
            with client.websocket_connect("/ws/live", headers=ORIGIN) as two:
                assert two.receive_json()["type"] == "ready"
                assert sample(two, second, clock, "right", "top", frames=4)["repetitions"] == 0
                assert sample(one, first, clock, "left", "top", frames=4)["repetitions"] == 1
                sample(one, first, clock, "left", "bottom", frames=4)
                assert sample(one, first, clock, "right", "top", frames=4)["repetitions"] == 1
                sample(one, first, clock, "right", "bottom", frames=4)
                clock[0] += 2
                assert sample(one, first, clock, "right", "top", frames=4)["repetitions"] == 1
                sample(two, second, clock, "right", "top", frames=4)
                sample(two, second, clock, "right", "bottom", frames=4)
                result = sample(two, second, clock, "hidden", "bottom")
                assert result["phase"] == "UNKNOWN" and result["repetitions"] == 0
                assert result["readiness"] == "tracking_lost"
                assert result["visual_feedback"]["ratings"] == {}
                assert sample(two, second, clock, "right", "top", frames=4)["repetitions"] == 0
    assert first.closed and second.closed


def test_frame_ids_are_optional_and_stay_associated_across_reset(monkeypatch):
    detector = Detector()
    monkeypatch.setattr(pose_adapter, "create_person1_detector", lambda **_: detector)
    with TestClient(create_app()) as client:
        with client.websocket_connect("/ws/live", headers=ORIGIN) as ws:
            assert ws.receive_json()["type"] == "ready"
            ws.send_bytes(FRAME)
            assert "frame_id" not in ws.receive_json()
            ws.send_json({"type": "frame", "id": 12})
            ws.send_bytes(FRAME)
            assert ws.receive_json()["frame_id"] == 12
            ws.send_json({"type": "frame", "id": 13})
            ws.send_bytes(b"bad jpeg")
            assert ws.receive_json()["frame_id"] == 13
            ws.send_json({"type": "frame", "id": 14})
            ws.send_json({"type": "reset"})
            assert ws.receive_json() == {"type": "reset", "repetitions": 0}
            ws.send_bytes(FRAME)
            assert "frame_id" not in ws.receive_json()


def test_finish_includes_frames_since_last_periodic_snapshot(monkeypatch):
    detector = Detector()
    clock = [1.0]
    monkeypatch.setattr(live_ws, "monotonic", lambda: clock[0])
    monkeypatch.setattr(pose_adapter, "create_person1_detector", lambda **_: detector)
    with TestClient(create_app()) as client:
        with client.websocket_connect("/ws/live", headers=ORIGIN) as ws:
            assert ws.receive_json()["type"] == "ready"
            ws.send_bytes(FRAME)
            first = ws.receive_json()["workout"]
            assert first["tracking"]["frames"] == 1
            clock[0] += 0.25
            ws.send_bytes(FRAME)
            assert "workout" not in ws.receive_json()
            ws.send_json({"type": "finish"})
            reply = ws.receive_json()
            assert reply["type"] == "finished"
            assert reply["workout"]["tracking"]["frames"] == 2
            assert reply["workout"]["session_duration_seconds"] == 0.25
            assert reply["workout"]["completed_repetitions"] == 0


def test_decode_failure_interrupts_armed_cycle(monkeypatch):
    detector = Detector()
    clock = [1.]
    monkeypatch.setattr(live_ws, "monotonic", lambda: clock[0])
    monkeypatch.setattr(pose_adapter, "create_person1_detector", lambda **_: detector)
    with TestClient(create_app()) as client:
        with client.websocket_connect("/ws/live", headers=ORIGIN) as ws:
            assert ws.receive_json()["type"] == "ready"
            sample(ws, detector, clock, "left", "top", 4)
            sample(ws, detector, clock, "left", "bottom", 4)
            ws.send_bytes(b"corrupt")
            assert ws.receive_json()["type"] == "error"
            assert sample(ws, detector, clock, "left", "top", 4)["repetitions"] == 0


def test_unexpected_processing_detail_stays_private(monkeypatch, caplog):
    def fail(self, data):
        raise ValueError("private-fixture-detail")

    monkeypatch.setattr(pose_adapter, "create_person1_detector", lambda **_: Detector())
    monkeypatch.setattr(live_ws.Session, "process", fail)
    with TestClient(create_app()) as client:
        with client.websocket_connect("/ws/live", headers=ORIGIN) as ws:
            assert ws.receive_json()["type"] == "ready"
            ws.send_json({"type": "frame", "id": 1})
            ws.send_bytes(FRAME)
            assert ws.receive_json() == {"type": "error", "message": "Frame processing failed", "frame_id": 1}
    assert "private-fixture-detail" not in caplog.text
