import asyncio
import csv
import re
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Event
from uuid import uuid4

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

import api_server
import video_analysis_demo as video
from feedback_report import build_feedback_report
from test_pushup_posture import plank_points, pose_data

UPLOAD = {"file": ("fixture.mp4", b"fixture", "video/mp4")}


def test_full_and_sampled_reps_and_in_memory_report(monkeypatch, tmp_path):
    phases = ["top"] * 8 + ["middle"] * 4 + ["bottom"] * 8 + ["middle"] * 4 + ["top"] * 8
    frame = np.zeros((480, 960, 3), dtype=np.uint8)
    sizes = []
    source_indexes = []

    class Capture:
        def __init__(self):
            source_indexes.clear()
            self.index = 0

        def get(self, prop):
            return 30 if prop == cv2.CAP_PROP_FPS else len(phases)

        def read(self):
            if self.index == len(phases):
                return False, None
            source_indexes.append(self.index)
            self.index += 1
            return True, frame

        def release(self):
            pass

    class Detector:
        def detect_pose(self, image, draw):
            sizes.append(image.shape[:2])
            scale = image.shape[1] / 640
            points = {name: (x * scale, y * scale)
                      for name, (x, y) in plank_points(phases[source_indexes[-1]]).items()}
            return image, pose_data(points)

        def close(self):
            pass

    monkeypatch.setattr(video, "open_video", lambda _: Capture())
    monkeypatch.setattr(video, "create_person1_detector", lambda **_: Detector())
    source, output = tmp_path / "fixture.mp4", tmp_path / "frames.csv"
    source.touch()
    csv_summary = video.process_video(source, output, progress_every=0)
    with output.open(newline="") as stream:
        assert len(list(csv.DictReader(stream))) == len(phases)

    full, report = video.analyze_recorded(source, video.VideoOptions(), None)
    assert full.repetitions == csv_summary.repetitions == 1
    assert full.output_csv is None and full.frames_processed == len(phases)
    assert len(report["repetitions"]) == len(build_feedback_report(output)["repetitions"]) == 1
    assert sizes[-1] == (480, 960)

    sampled, sampled_report = video.analyze_recorded(
        source, video.VideoOptions(max_edge=640, target_fps=15), None)
    assert sampled.repetitions == full.repetitions
    assert sampled.frames_processed == len(phases) // 2 and sizes[-1] == (320, 640)
    assert sampled_report["repetitions"][0]["end_frame"] == report["repetitions"][0]["end_frame"] == 26
    assert sampled_report["coaching_signals"]["reps"]["depth"] == 1
    for endpoint in ("start_frame", "end_frame"):
        assert sampled_report["workout"]["repetitions"][0][endpoint] == sampled_report["repetitions"][0][endpoint]


def test_progress_duplicate_capacity_and_release():
    app = api_server.create_app()
    analyzing = Event()
    finish = Event()
    paths = []

    def recorded(path, options, publish):
        paths.append(Path(path))
        publish(10, 20)
        analyzing.set()
        assert finish.wait(5)
        return video.VideoSummary(20, 20, None, 1), None

    pipeline = api_server.VideoPipeline(None, video.VideoAnalysisError, recorded)
    app.dependency_overrides[api_server.get_pipeline_loader] = lambda: lambda: pipeline
    identifier = str(uuid4())
    headers = {"X-Analysis-ID": identifier}
    path = f"/analysis-progress/{identifier}"
    with TestClient(app) as client, ThreadPoolExecutor() as pool:
        pending = pool.submit(client.post, "/analyze-video", files=UPLOAD, headers=headers)
        try:
            assert analyzing.wait(5)
            progress = client.get(path)
            assert progress.json() == {"stage": "analyzing", "frames_decoded": 10, "estimated_frames": 20}
            assert client.post("/analyze-video", files=UPLOAD, headers=headers).status_code == 409
            assert client.post("/analyze-video", files=UPLOAD).status_code == 503
        finally:
            finish.set()
        assert pending.result(timeout=5).json()["repetitions"] == 1
        assert client.get(path).status_code == 404
        assert not paths[0].parent.exists()
        assert client.post("/analyze-video", files=UPLOAD).status_code == 200


def test_disconnect_stops_frame_processing_and_releases_upload(monkeypatch, tmp_path):
    app = api_server.create_app()
    analysis_id = str(uuid4())
    work = tmp_path / "recorded"
    work.mkdir()
    monkeypatch.setattr(api_server, "make_work_directory", lambda: str(work))
    first_frame = Event()
    capture_released = Event()
    closed = Event()
    disconnected_during_frame = Event()
    analyzed_frames = []
    monkeypatch.setattr(api_server, "Event", lambda: disconnected_during_frame)
    frame = np.zeros((12, 12, 3), dtype=np.uint8)

    class Capture:
        def get(self, _):
            return 20

        def read(self):
            return True, frame

        def release(self):
            capture_released.set()

    class Detector:
        def detect_pose(self, image, draw):
            analyzed_frames.append(image)
            first_frame.set()
            assert disconnected_during_frame.wait(3)
            return image, pose_data({})

        def close(self):
            closed.set()

    monkeypatch.setattr(video, "open_video", lambda _: Capture())
    monkeypatch.setattr(video, "create_person1_detector", lambda **_: Detector())
    pipeline = api_server.VideoPipeline(None, video.VideoAnalysisError, video.analyze_recorded)
    app.dependency_overrides[api_server.get_pipeline_loader] = lambda: lambda: pipeline

    async def request_then_disconnect():
        body = (b'--fixture\r\nContent-Disposition: form-data; name="file"; '
                b'filename="fixture.mp4"\r\nContent-Type: video/mp4\r\n\r\nfixture\r\n--fixture--\r\n')
        scope = {
            "type": "http", "method": "POST", "path": "/analyze-video",
            "query_string": b"", "headers": [
                (b"content-type", b"multipart/form-data; boundary=fixture"),
                (b"x-analysis-id", analysis_id.encode()),
            ],
        }
        next_message = {"type": "http.request", "body": body, "more_body": False}

        async def receive():
            nonlocal next_message
            if next_message is not None:
                message, next_message = next_message, None
                return message
            assert await asyncio.to_thread(first_frame.wait, 3)
            return {"type": "http.disconnect"}

        async def send(message):
            pass

        await asyncio.wait_for(app(scope, receive, send), timeout=5)

    asyncio.run(request_then_disconnect())
    assert len(analyzed_frames) == 1 and capture_released.is_set() and closed.is_set()
    assert not work.exists()
    assert not app.state.video_busy and analysis_id not in app.state.analysis_progress


@pytest.mark.parametrize(("failure", "status", "code"), [
    (video.VideoTimeLimit, 504, "analysis_timeout"),
    (video.VideoSizeLimit, 422, "video_limit_exceeded"),
])
def test_limits_are_safe_and_cleanup_is_preserved(failure, status, code):
    app = api_server.create_app()
    paths = []

    def recorded(path, options, publish):
        paths.append(Path(path))
        raise failure("internal temporary details")

    pipeline = api_server.VideoPipeline(None, video.VideoAnalysisError, recorded)
    app.dependency_overrides[api_server.get_pipeline_loader] = lambda: lambda: pipeline
    with TestClient(app) as client:
        response = client.post("/analyze-video", files=UPLOAD)
        assert response.status_code == status
        assert response.json()["error"]["code"] == code
        assert not re.search("internal|kineticeye_", response.text)
        assert not paths[0].parent.exists()
        assert not app.state.video_busy


@pytest.mark.parametrize("cancelled", [True, False])
def test_completion_checks_cancellation_and_deadline_after_cleanup(monkeypatch, cancelled):
    from test_pushup_posture import Detector, FRAME

    class Capture:
        released = False
        frames = iter([FRAME])

        def get(self, prop):
            return 15 if prop == cv2.CAP_PROP_FPS else 0

        def read(self):
            frame = next(self.frames, None)
            return frame is not None, frame

        def release(self):
            self.released = True

    capture = Capture()
    monkeypatch.setattr(video, "open_video", lambda _: capture)
    monkeypatch.setattr(video, "create_person1_detector", lambda **_: Detector([pose_data({})]))
    monkeypatch.setattr(video, "monotonic", lambda: 91 if capture.released else 0)
    options = video.VideoOptions(cancelled=lambda: cancelled and capture.released)
    with pytest.raises(video.VideoCancelled if cancelled else video.VideoTimeLimit):
        video.analyze_recorded("synthetic.mp4", options, None)
