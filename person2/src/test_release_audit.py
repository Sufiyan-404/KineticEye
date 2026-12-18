"""Integration regressions for the pre-freeze transport and cleanup fixes."""

import asyncio
from threading import Event

import cv2
import httpx
import numpy as np
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect
import pytest

from api_server import ANALYZE_PATH, ApiSettings, MULTIPART_OVERHEAD_BYTES, create_app
import live_ws
import pose_adapter
from test_live_ws import Detector, FRAME, ORIGIN


def test_streaming_upload_limit_and_recovery_before_analysis():
    async def exercise():
        app = create_app(ApiSettings(1024, ("http://localhost:5173",)))
        budget = 1024 + MULTIPART_OVERHEAD_BYTES
        reads = 0

        async def upload():
            nonlocal reads
            yield b'--audit\r\nContent-Disposition: form-data; name="file"; filename="audit.mp4"\r\n\r\n'
            for _ in range(4):
                reads += 1
                yield b'x' * (budget // 2)
            yield b'\r\n--audit--\r\n'

        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://audit.test") as client:
            response = await client.post(ANALYZE_PATH, content=upload(), headers={
                "content-type": "multipart/form-data; boundary=audit", **ORIGIN,
            })
            assert response.status_code == 413
            assert response.json()["error"]["code"] == "file_too_large"
            assert response.headers["access-control-allow-origin"] == ORIGIN["origin"]
            assert response.headers["cache-control"] == "no-store"
            assert reads < 4
            assert not app.state.video_busy and not app.state.analysis_progress
            retry = await client.post(ANALYZE_PATH, files={"file": ("audit.mp4", b"corrupt", "video/mp4")})
            assert retry.status_code == 422
            assert not app.state.video_busy

    asyncio.run(exercise())


def test_dimensions_are_checked_before_decoding_and_valid_jpeg_still_runs(monkeypatch):
    oversized = cv2.imencode(".jpg", np.zeros((32, 1281, 3), np.uint8))[1].tobytes()
    decode = cv2.imdecode
    calls = []
    def track_decode(*args):
        calls.append(True)
        return decode(*args)
    monkeypatch.setattr(cv2, "imdecode", track_decode)
    monkeypatch.setattr(pose_adapter, "create_person1_detector", lambda **_: Detector())
    with TestClient(create_app()) as client:
        with client.websocket_connect("/ws/live", headers=ORIGIN) as ws:
            assert ws.receive_json()["type"] == "ready"
            ws.send_bytes(oversized)
            assert ws.receive_json()["message"] == "Frame resolution too large"
            assert calls == []
            ws.send_bytes(FRAME)
            assert ws.receive_json()["type"] == "analysis"
            assert calls == [True]


def test_tagged_duplicates_and_out_of_order_frames_do_not_update_telemetry(monkeypatch):
    monkeypatch.setattr(pose_adapter, "create_person1_detector", lambda **_: Detector())
    with TestClient(create_app()) as client:
        with client.websocket_connect("/ws/live", headers=ORIGIN) as ws:
            assert ws.receive_json()["type"] == "ready"
            for frame_id, expected in [(2, "analysis"), (2, "error"), (1, "error"), (3, "analysis")]:
                ws.send_json({"type": "frame", "id": frame_id})
                ws.send_bytes(FRAME)
                response = ws.receive_json()
                assert (response["type"], response["frame_id"]) == (expected, frame_id)
            ws.send_json({"type": "finish"})
            assert ws.receive_json()["workout"]["tracking"]["frames"] == 2


def test_connection_capacity_releases_detectors(monkeypatch):
    detectors = []
    def create_detector(**_):
        detector = Detector()
        detectors.append(detector)
        return detector
    monkeypatch.setattr(pose_adapter, "create_person1_detector", create_detector)
    app = create_app()
    with TestClient(app) as client:
        with client.websocket_connect("/ws/live", headers=ORIGIN) as a, client.websocket_connect("/ws/live", headers=ORIGIN) as b:
            assert a.receive_json()["type"] == b.receive_json()["type"] == "ready"
            with pytest.raises(WebSocketDisconnect) as full:
                with client.websocket_connect("/ws/live", headers=ORIGIN) as third:
                    third.receive_json()
            assert full.value.code == 1013
            for socket in (a, b):
                socket.send_json({"type": "finish"})
                assert socket.receive_json()["type"] == "finished"
                with pytest.raises(WebSocketDisconnect):
                    socket.receive_json()
        assert app.state.active_live_sessions == 0
        assert len(detectors) == 2 and all(detector.closed for detector in detectors)


def test_idle_timeout_releases_detector(monkeypatch):
    monkeypatch.setattr(live_ws, "IDLE_SECONDS", .25)
    detector = Detector()
    monkeypatch.setattr(pose_adapter, "create_person1_detector", lambda **_: detector)
    app = create_app()
    with TestClient(app) as client:
        with client.websocket_connect("/ws/live", headers=ORIGIN) as ws:
            assert ws.receive_json()["type"] == "ready"
            with pytest.raises(WebSocketDisconnect):
                ws.receive_json()
        assert app.state.active_live_sessions == 0 and detector.closed


def test_finish_queued_during_inference_closes_once(monkeypatch):
    entered, release = Event(), Event()
    class SlowDetector(Detector):
        def detect_pose(self, frame, draw):
            entered.set()
            assert release.wait(3)
            return super().detect_pose(frame, draw)
    detector = SlowDetector()
    monkeypatch.setattr(pose_adapter, "create_person1_detector", lambda **_: detector)
    app = create_app()
    with TestClient(app) as client:
        with client.websocket_connect("/ws/live", headers=ORIGIN) as ws:
            assert ws.receive_json()["type"] == "ready"
            ws.send_bytes(FRAME)
            assert entered.wait(3)
            try:
                ws.send_json({"type": "finish"})
            finally:
                release.set()
            assert ws.receive_json()["type"] == "analysis"
            assert ws.receive_json()["workout"]["tracking"]["frames"] == 1
    assert detector.closed and app.state.active_live_sessions == 0
