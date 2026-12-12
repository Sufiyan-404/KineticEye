"""Private-media-free checks of the production OpenCV decode path."""
import shutil
import subprocess

import cv2
import numpy as np
import pytest

import video_analysis_demo as video
from api_server import classify_video_error
from test_pushup_posture import plank_points, pose_data, run_recorded


@pytest.mark.parametrize("angle", [0, 90, 180, 270])
@pytest.mark.parametrize("portrait", [False, True])
def test_rotated_mp4_preserves_pixels_order_and_time(tmp_path, angle, portrait):
    if not shutil.which("ffmpeg"):
        pytest.skip("FFmpeg CLI is needed only to tag these synthetic fixtures")
    raw, tagged = tmp_path / "raw.mp4", tmp_path / "tagged.mp4"
    height, width = (128, 80) if portrait else (80, 128)
    writer = cv2.VideoWriter(str(raw), cv2.VideoWriter_fourcc(*"mp4v"), 20, (width, height))
    assert writer.isOpened()
    for n in range(4):
        frame = np.full((height, width, 3), n * 30, np.uint8)
        frame[:32, :32, 2] = 250
        writer.write(frame)
    writer.release()
    help_text = subprocess.check_output(["ffmpeg", "-h", "full"], stderr=subprocess.STDOUT)
    tags = (["-display_rotation", str(angle), "-i", str(raw)] if b"-display_rotation" in help_text
            else ["-i", str(raw), "-metadata:s:v:0", f"rotate={angle}"])
    subprocess.run(["ffmpeg", "-loglevel", "error", *tags, "-c", "copy", str(tagged)], check=True)
    source, oriented = video.open_video(raw), video.open_video(tagged)
    try:
        assert video.display_rotation(oriented) == -angle % 360
        for n in range(4):
            ok, image = oriented.read()
            assert ok
            assert np.array_equal(image, np.rot90(source.read()[1], angle // 90))
            assert oriented.get(cv2.CAP_PROP_POS_MSEC) == pytest.approx(n * 50)
        assert not oriented.read()[0]
    finally:
        source.release()
        oriented.release()


@pytest.mark.parametrize("automatic", [False, True])
def test_decoder_is_only_rotation_owner(monkeypatch, automatic):
    class Capture:
        enabled = automatic
        calls = 0

        def get(self, key):
            return 90 if key == cv2.CAP_PROP_ORIENTATION_META else self.enabled

        def set(self, key, value):
            assert key == cv2.CAP_PROP_ORIENTATION_AUTO and value == 1
            self.calls += 1
            self.enabled = True

        def isOpened(self):
            return True

    capture = Capture()
    monkeypatch.setattr(cv2, "VideoCapture", lambda _: capture)
    assert video.open_video("example.mp4") is capture
    assert capture.enabled and capture.calls == int(not automatic)


def test_unsupported_decoder_releases_capture_and_returns_safe_error(monkeypatch):
    class Capture:
        released = False

        def isOpened(self):
            return True

        def get(self, key):
            return 90 if key == cv2.CAP_PROP_ORIENTATION_META else 0

        def set(self, key, value):
            return False

        def release(self):
            self.released = True

    capture = Capture()
    monkeypatch.setattr(cv2, "VideoCapture", lambda _: capture)
    with pytest.raises(video.VideoAnalysisError) as caught:
        video.open_video("private-video.mp4")
    assert capture.released
    error = classify_video_error(str(caught.value))
    assert error.status_code == 422 and error.code == "unsupported_rotation"
    assert "private-video" not in error.message


def test_low_before_start_is_a_notice_only(monkeypatch):
    top, low = (pose_data(plank_points(phase)) for phase in ("top", "bottom"))
    for poses, notice in [([low] * 5 + [top] * 5, True), ([top] * 5 + [low] * 5, False)]:
        summary, result = run_recorded(monkeypatch, poses)
        assert summary.repetitions == 0
        assert ("start_notice" in result["workout"]) == notice
