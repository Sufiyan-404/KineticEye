"""Benchmark one local pose engine in a fresh process on a video or still fixture."""

import argparse
from collections import Counter, defaultdict
from importlib import metadata
import json
import math
from pathlib import Path
import platform
from statistics import median
import sys
from time import perf_counter, process_time

import cv2

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "person2" / "src"))

from pose_adapter import create_person1_detector
from pose_engine import (DEFAULT_MODEL_PATH, EXERCISE_JOINTS, PoseConfig,
                         PoseEngineUnavailable, create_pose_engine)
from measurement_quality import JOINTS
from workout_telemetry import WorkoutAnalysis


def positive(value):
    number = int(value)
    if number < 1:
        raise argparse.ArgumentTypeError("must be a positive integer")
    return number


def resize(frame, max_edge):
    height, width = frame.shape[:2]
    if max_edge and max(height, width) > max_edge:
        scale = max_edge / max(height, width)
        return cv2.resize(frame, (max(1, round(width * scale)), max(1, round(height * scale))),
                          interpolation=cv2.INTER_AREA)
    return frame


def frames(path, limit):
    if path.suffix.lower() in (".jpg", ".jpeg", ".png", ".webp", ".bmp"):
        image = cv2.imread(str(path))
        if image is None:
            raise ValueError("Could not open the source image.")
        for index in range(limit):
            yield image, index / 30
        return
    from video_analysis_demo import open_video
    capture = open_video(path)
    try:
        if not capture.isOpened():
            raise ValueError("Could not open the source video.")
        source_fps = capture.get(cv2.CAP_PROP_FPS)
        if not math.isfinite(source_fps) or source_fps <= 0:
            source_fps = 30
        for index in range(limit):
            ok, frame = capture.read()
            if not ok:
                break
            yield frame, index / source_fps
    finally:
        capture.release()


def peak_memory_mib():
    if sys.platform == "win32":
        try:
            import psutil
        except ImportError:
            return None
        return round(psutil.Process().memory_info().peak_wset / 1024**2, 1)
    import resource
    units = 1024**2 if sys.platform == "darwin" else 1024
    return round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / units, 1)


def latency(values):
    ordered = sorted(values)
    return {"median_ms": round(median(ordered), 3),
            "p95_ms": round(ordered[math.ceil(len(ordered) * .95) - 1], 3)}


def package_versions(names):
    versions = {}
    for name in names:
        try:
            versions[name] = metadata.version(name)
        except metadata.PackageNotFoundError:
            pass
    return versions


def run(args):
    config = PoseConfig(engine=args.engine, device=args.device, image_size=args.imgsz,
                        model_path=args.model, person_confidence=args.person_conf,
                        keypoint_confidence=args.keypoint_conf, cpu_threads=args.threads, half=args.half)
    source = frames(args.source, args.frames)
    engine = None
    total_ms = defaultdict(list)
    coverage = Counter()
    shapes = Counter()
    tracker = WorkoutAnalysis(args.exercise)
    movement = []
    prior = None
    detected = valid = count = 0
    context = None
    try:
        first = next(source, None)
        if first is None:
            raise ValueError("The source video has no decodable frames.")
        began = perf_counter()
        engine = create_pose_engine(create_person1_detector, config)
        init_ms = (perf_counter() - began) * 1000
        warm_frame = resize(first[0], args.max_edge)
        began = perf_counter()
        for index in range(args.warmup):
            engine.process(warm_frame, frame_id=index, timestamp=index / 30)
        warmup_ms = (perf_counter() - began) * 1000
        engine.reset()
        cpu_start = process_time()
        while first is not None:
            frame, timestamp = first
            started = perf_counter()
            frame = resize(frame, args.max_edge)
            prepared = perf_counter()
            pose = engine.process(frame, frame_id=count, timestamp=timestamp)
            inferred = perf_counter()
            if context is not None and context != pose.continuity_key:
                tracker.interrupt()
                prior = None
            context = pose.continuity_key
            tracker.update(pose.exercise_landmarks(), timestamp, count, (pose.width, pose.height))
            stable = {name: point for name, point in pose.landmarks.items()
                      if name in EXERCISE_JOINTS and pose.is_reliable(name)}
            if args.stationary and prior:
                movement.extend(math.hypot(point.x - prior[name].x, point.y - prior[name].y)
                                for name, point in stable.items() if name in prior)
            prior = stable
            completed = perf_counter()
            for key, value in pose.timings_ms.items():
                total_ms[key].append(value)
            total_ms["source_resize"].append((prepared - started) * 1000)
            total_ms["pose"].append((inferred - prepared) * 1000)
            total_ms["end_to_end"].append((completed - started) * 1000)
            detected += pose.person_detected
            valid += pose.person_detected and any(
                all(pose.is_reliable(f"{side}_{joint}") for joint in JOINTS[args.exercise])
                for side in ("left", "right"))
            coverage.update(name for name in EXERCISE_JOINTS if pose.is_reliable(name))
            shapes[f"{pose.width}x{pose.height}"] += 1
            count += 1
            first = next(source, None)
        cpu_seconds = process_time() - cpu_start
    finally:
        try:
            if engine is not None:
                engine.close()
        finally:
            source.close()
    result = {
        "exercise": args.exercise, "engine": pose.engine, "device": pose.device, "model": args.model.name if args.engine == "yolo" else "MediaPipe Pose complexity 1",
        "imgsz": args.imgsz if args.engine == "yolo" else None,
        "half": args.half, "source": args.source.name, "source_sizes": dict(shapes),
        "machine": {"platform": platform.platform(), "processor": platform.processor(),
                    "python": platform.python_version(), "opencv": cv2.__version__,
                    "packages": package_versions(("mediapipe", "ultralytics", "torch", "torchvision", "openvino"))},
        "sample_count": count, "warmup_frames": args.warmup, "yolo_cpu_threads": args.threads,
        "yolo_person_confidence": args.person_conf, "yolo_keypoint_confidence": args.keypoint_conf,
        "init_ms": round(init_ms, 3), "warmup_total_ms": round(warmup_ms, 3),
        "latency": {key: latency(values) for key, values in total_ms.items()},
        "effective_analysis_fps": round(count * 1000 / sum(total_ms["end_to_end"]), 2),
        "cpu_seconds_in_sample_loop": round(cpu_seconds, 3), "peak_process_mib": peak_memory_mib(),
        "detection_pct": round(detected * 100 / count, 1),
        "required_chain_coverage_pct": round(valid * 100 / count, 1),
        "joint_coverage_pct": {joint: round(coverage[joint] * 100 / count, 1) for joint in EXERCISE_JOINTS},
        "repetitions": tracker.counter.count,
        "stationary_jitter_px": ({"median": round(median(movement), 3),
                                   "p95": round(sorted(movement)[math.ceil(len(movement) * .95) - 1], 3),
                                   "samples": len(movement)} if movement else None),
    }
    if args.expected_reps is not None:
        result["expected_repetitions"] = args.expected_reps
        result["repetition_delta"] = tracker.counter.count - args.expected_reps
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, required=True, help="Local MP4 or still image")
    parser.add_argument("--exercise", choices=("pushup", "squat"), default="pushup")
    parser.add_argument("--stationary", action="store_true", help="Measure interframe point jitter on a stationary source only")
    parser.add_argument("--engine", choices=("mediapipe", "yolo"), required=True)
    parser.add_argument("--device", choices=("cpu", "cuda", "mps", "openvino"), default="cpu")
    parser.add_argument("--model", type=Path, default=DEFAULT_MODEL_PATH)
    parser.add_argument("--imgsz", type=int, choices=(320, 640), default=320)
    parser.add_argument("--threads", type=positive, default=4, help="PyTorch CPU threads")
    parser.add_argument("--person-conf", type=float, default=.35)
    parser.add_argument("--keypoint-conf", type=float, default=.50)
    parser.add_argument("--half", action="store_true", help="CUDA FP16")
    parser.add_argument("--frames", type=positive, default=120)
    parser.add_argument("--warmup", type=positive, default=8)
    parser.add_argument("--max-edge", type=positive)
    parser.add_argument("--expected-reps", type=int, help="Use only with an independently labeled clip")
    parser.add_argument("--output", type=Path, help="Optional path for the benchmark JSON")
    args = parser.parse_args()
    if args.engine == "mediapipe" and (args.device != "cpu" or args.half):
        parser.error("The MediaPipe adapter uses CPU inference.")
    if args.expected_reps is not None and args.expected_reps < 0:
        parser.error("--expected-reps must be nonnegative.")
    try:
        result = run(args)
    except (PoseEngineUnavailable, ValueError) as error:
        parser.exit(2, f"{error}\n")
    report = json.dumps(result, indent=2)
    if args.output:
        args.output.write_text(report + "\n", encoding="utf-8")
    print(report)


if __name__ == "__main__":
    main()
