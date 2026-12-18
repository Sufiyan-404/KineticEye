"""Prerecorded demo smoke coverage through the existing real MediaPipe API."""

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from api_server import create_app


def test_prerecorded_negative_control_can_generate_no_key_reports(tmp_path, monkeypatch):
    monkeypatch.setenv("KINETICEYE_AI_ENABLED", "false")
    monkeypatch.setenv("KINETICEYE_COACH_PROVIDER", "off")
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    source = tmp_path / "synthetic-empty.mp4"
    writer = cv2.VideoWriter(str(source), cv2.VideoWriter_fourcc(*"mp4v"), 10, (320, 240))
    if not writer.isOpened():
        pytest.skip("OpenCV's MP4 encoder is unavailable on this machine.")
    try:
        for _ in range(8):
            writer.write(np.zeros((240, 320, 3), np.uint8))
    finally:
        writer.release()
    clip = source.read_bytes()
    with TestClient(create_app()) as client:
        assert client.get("/eye/status").json() == {"hostedAvailable": False}
        for exercise in ("pushup", "squat"):
            response = client.post(f"/analyze-video?exercise={exercise}",
                                   files={"file": (source.name, clip, "video/mp4")})
            assert response.status_code == 200
            measured = response.json()
            telemetry = measured["form_feedback"]["workout"]
            assert measured["frames_processed"] == 8
            assert measured["repetitions"] == measured["frames_with_person"] == 0
            assert telemetry["exercise"] == exercise and telemetry["pose_engine"] == "mediapipe"
            assert telemetry["form_score"] is None
            answer = client.post("/eye/coach", json={
                "mode": "report", "exercise": exercise, "hostedConsent": False,
                "context": {"exercise": exercise, "telemetryVersion": 1, "current": {
                    "source": "recorded", "status": "completed", "engine": telemetry["pose_engine"],
                    "device": telemetry["pose_device"], "repetitions": telemetry["completed_repetitions"],
                    "analyzedSeconds": telemetry["session_duration_seconds"], "score": telemetry["form_score"],
                    "trackingCoverage": telemetry["tracking"]["coverage"],
                }},
            })
            assert answer.status_code == 200
            report = answer.json()
            assert report["source"] == "rule_based"
            assert "0 completed repetitions" in report["summary"]
            assert "A form score is unavailable for this workout." in report["limitations"]
        invalid = client.post("/analyze-video", files={"file": ("broken.mp4", b"invalid clip", "video/mp4")})
        assert invalid.status_code == 422
        assert invalid.json()["error"]["code"] == "unreadable_video"
