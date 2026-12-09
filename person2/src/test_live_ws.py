import cv2
import numpy as np
from fastapi.testclient import TestClient

import live_ws
import pose_adapter
from api_server import create_app

ORIGIN = {"origin": "http://localhost:5173"}
FRAME = cv2.imencode(".jpg", np.zeros((160, 200, 3), np.uint8))[1].tobytes()
WRISTS = {"top": (160, 40), "bottom": (100, 100), "middle": (145, 85)}


class Detector:
    sample = ("left", "top")
    closed = False

    def detect_pose(self, frame, draw):
        side, phase = self.sample
        points = {f"{side}_{joint}": point for joint, point in
                  (("shoulder", (40, 40)), ("elbow", (100, 40)), ("wrist", WRISTS[phase]))}
        return frame, {"pose_detected": True, "landmarks": points,
                       "visibility": dict.fromkeys(points, 0.2 if side == "hidden" else 0.99)}

    def close(self):
        self.closed = True


def sample(socket, detector, side, phase):
    detector.sample = side, phase
    socket.send_bytes(FRAME)
    return socket.receive_json()


def test_right_side_full_partial_and_stationary_cycles(monkeypatch):
    detector = Detector()
    monkeypatch.setattr(pose_adapter, "create_person1_detector", lambda **_: detector)
    with TestClient(create_app()) as client:
        with client.websocket_connect("/ws/live", headers=ORIGIN) as ws:
            assert ws.receive_json()["type"] == "ready"
            phases = ["bottom", "top", "middle", "top", "bottom", "bottom", "top", "top"]
            results = [sample(ws, detector, "right", phase) for phase in phases]
            assert [r["phase"].lower() for r in results] == phases
            assert [r["repetitions"] for r in results] == [0, 0, 0, 0, 0, 0, 1, 1]
            ws.send_json({"type": "reset"})
            assert ws.receive_json() == {"type": "reset", "repetitions": 0}
            assert sample(ws, detector, "right", "top")["repetitions"] == 0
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
            sample(one, first, "left", "top")
            sample(one, first, "left", "bottom")
            with client.websocket_connect("/ws/live", headers=ORIGIN) as two:
                assert two.receive_json()["type"] == "ready"
                assert sample(two, second, "right", "top")["repetitions"] == 0
                assert sample(one, first, "left", "top")["repetitions"] == 1
                sample(one, first, "left", "bottom")
                assert sample(one, first, "right", "top")["repetitions"] == 1
                sample(one, first, "right", "bottom")
                clock[0] += 2
                assert sample(one, first, "right", "top")["repetitions"] == 1
                sample(two, second, "right", "top")
                sample(two, second, "right", "bottom")
                result = sample(two, second, "hidden", "bottom")
                assert result["phase"] == "UNKNOWN" and result["repetitions"] == 0
                assert sample(two, second, "right", "top")["repetitions"] == 1
    assert first.closed and second.closed
