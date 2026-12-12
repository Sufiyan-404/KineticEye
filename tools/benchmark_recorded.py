"""Profile local recorded analysis of the same clip across repository versions."""

import argparse
import hashlib
import json
import os
from collections import defaultdict
from functools import wraps
from pathlib import Path
import statistics
import sys
from time import perf_counter

import cv2
from fastapi.testclient import TestClient

try:
    import resource
except ImportError:
    resource = None


def generate_clip(repo, clip):
    image = cv2.imread(str(repo / "frontend/public/images/pushup-form-reference.webp"))
    if image is None:
        raise SystemExit("Could not read the project's form reference image.")
    image = cv2.resize(image, (1280, 720))
    writer = cv2.VideoWriter(str(clip), cv2.VideoWriter_fourcc(*"mp4v"), 30, (1280, 720))
    try:
        if not writer.isOpened():
            raise SystemExit("OpenCV could not create the benchmark MP4.")
        for _ in range(180):
            writer.write(image)
    finally:
        writer.release()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--clip", required=True, type=Path)
    parser.add_argument("--generate-static", action="store_true")
    parser.add_argument("--runs", type=int, default=4, help="Includes one warm-up run.")
    args = parser.parse_args()
    if args.runs < 2 or (args.generate_static and args.clip.exists()):
        parser.error("Use at least two runs and a new path when generating a clip.")

    repo = args.repo.resolve()
    clip = args.clip.resolve()
    if args.generate_static:
        generate_clip(repo, clip)
    video_bytes = clip.read_bytes()
    sys.path.insert(0, str(repo / "person2" / "src"))
    os.environ["KINETICEYE_COACH_PROVIDER"] = "off"
    os.environ["KINETICEYE_MAX_UPLOAD_MB"] = "100"
    import api_server

    stages = defaultdict(float)

    def timed(function, name):
        @wraps(function)
        def run(*values, **kwargs):
            start = perf_counter()
            try:
                return function(*values, **kwargs)
            finally:
                stages[name] += perf_counter() - start
        return run

    def wrap(obj, attribute, name=None):
        setattr(obj, attribute, timed(getattr(obj, attribute), name or attribute))

    def wrap_async(obj, attribute, name=None):
        function = getattr(obj, attribute)

        @wraps(function)
        async def run(*values, **kwargs):
            start = perf_counter()
            try:
                return await function(*values, **kwargs)
            finally:
                stages[name or attribute] += perf_counter() - start
        setattr(obj, attribute, run)

    started = perf_counter()
    import feedback_report
    import video_analysis_demo
    from mediapipe.python.solutions.pose import Pose
    cold_import = perf_counter() - started

    class ProfiledCapture:
        def __init__(self, capture):
            self.capture = capture
            self.read = timed(capture.read, "decode")

        def __getattr__(self, name):
            return getattr(self.capture, name)

    open_video = video_analysis_demo.open_video
    video_analysis_demo.open_video = lambda path: ProfiledCapture(open_video(path))
    for name in ("analyze_frame", "create_person1_detector", "extract_features",
                 "pose_data_to_landmarks", "analyze_landmarks", "write_csv"):
        wrap(video_analysis_demo, name)
    wrap(Pose, "process", "pose_process")
    wrap(cv2, "cvtColor", "convert_color")
    wrap(cv2, "resize")
    wrap(feedback_report, "build_feedback_report")
    if hasattr(feedback_report, "build_feedback_from_rows"):
        wrap(feedback_report, "build_feedback_from_rows")
    wrap_async(api_server, "save_upload", "temp_copy")

    from fastapi import routing
    from starlette.responses import JSONResponse
    if hasattr(routing, "serialize_response"):
        wrap_async(routing, "serialize_response", "api_response_model")
    wrap(JSONResponse, "render", "json_encode")
    measurements = []
    with TestClient(api_server.app) as client:
        for _ in range(args.runs):
            stages.clear()
            start = perf_counter()
            reply = client.post("/analyze-video", files={"file": ("profile.mp4", video_bytes, "video/mp4")})
            duration = perf_counter() - start
            reply.raise_for_status()
            result = reply.json()
            peak_rss_mib = None
            if sys.platform == "linux":
                peak_rss_mib = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024
            measurements.append({
                "request_seconds": round(duration, 4),
                "process_peak_rss_mib": round(peak_rss_mib, 1) if peak_rss_mib is not None else None,
                "frames_analyzed": result["frames_processed"],
                "frames_with_pose": result["frames_with_person"],
                "repetitions": result["repetitions"],
                "stages_ms": {name: round(seconds * 1000, 2) for name, seconds in stages.items()},
            })

    print(json.dumps({
        "clip_sha256": hashlib.sha256(video_bytes).hexdigest(), "clip_bytes": len(video_bytes),
        "cold_import_seconds": round(cold_import, 4),
        "warm_median_seconds": statistics.median(run["request_seconds"] for run in measurements[1:]),
        "runs": measurements,
    }, indent=2))


if __name__ == "__main__":
    main()
