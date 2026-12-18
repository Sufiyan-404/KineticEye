"""Run from the repository root. Optional --fixture must be consented local footage."""

import argparse
import json
import math
import random
from pathlib import Path
from statistics import mean, median
import sys
from time import perf_counter_ns

from tracking_filters import LandmarkFilter

MODES = ("ema", "one-euro")


def synthetic():
    rng = random.Random(1127)
    rows = []
    time = 0.
    for index in range(460):
        time += (.016, .034, .025, .061, .042)[index % 5]
        if time < 3:
            motion, truth = "stationary", .4
        elif time < 7:
            motion, truth = "slow", .4 + .12 * math.sin(2 * math.pi * .35 * (time - 3))
        elif time < 11:
            motion, truth = "fast", .4 + .12 * math.sin(2 * math.pi * 1.8 * (time - 7))
        else:
            motion, truth = "step", .4 if time < 12 else .62
        visible = not 13 < time < 13.4
        rows.append((time, motion, truth, truth + rng.gauss(0, .008), visible))
    result = {}
    for mode in ("unfiltered input", *MODES):
        candidate = LandmarkFilter(mode) if mode in MODES else None
        errors = {key: [] for key in ("stationary", "slow", "fast")}
        times = []
        step_delay = recovery_error = None
        gap_seen = False
        for time, motion, truth, noisy, visible in rows:
            values = {"wrist": (noisy, .4, .92)} if visible else {}
            before = perf_counter_ns()
            point = candidate.update(time, values, "synthetic") if candidate else ({"wrist": (noisy, .4)} if visible else {})
            times.append((perf_counter_ns() - before) / 1000)
            if not visible:
                assert not point
                gap_seen = True
                continue
            measured = point["wrist"][0]
            if gap_seen and recovery_error is None:
                recovery_error = abs(measured - noisy)
            if motion in errors:
                errors[motion].append(measured - truth)
            if time >= 12 and step_delay is None and measured >= .4 + .9 * .22:
                step_delay = (time - 12) * 1000
        result[mode] = {
            **{f"{key}_rms_at_640px": round(640 * math.sqrt(mean(v*v for v in values)), 2)
               for key, values in errors.items()},
            "step_to_90_ms": round(step_delay, 1) if step_delay is not None else None,
            "recovery_error_px": round(640 * recovery_error, 3),
            "update_median_us_one_landmark": round(median(times), 2),
        }
    return result


def fixture_results(path):
    import cv2
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "person2" / "src"))
    from pose_adapter import create_person1_detector, pose_data_to_landmarks
    from workout_telemetry import WorkoutAnalysis
    from video_analysis_demo import open_video

    outputs = {}
    completed = {}
    comparable = {}
    for smooth in (True, False):
        label = "MediaPipe baseline" if smooth else "MediaPipe smoothing off (diagnostic)"
        capture = open_video(path)
        detector = create_person1_detector(static_image_mode=False, model_complexity=1, smooth_landmarks=smooth)
        filters = {key: LandmarkFilter(key) for key in MODES} if not smooth else {}
        points = {key: {} for key in (label, *filters)}
        filtered_cost = {key: [] for key in filters}
        trackers = {exercise: WorkoutAnalysis(exercise) for exercise in ("pushup", "squat")}
        previous = -1.
        index = 0
        width = height = 1
        try:
            while index < 300:
                okay, frame = capture.read()
                if not okay:
                    break
                height, width = frame.shape[:2]
                timestamp = capture.get(cv2.CAP_PROP_POS_MSEC) / 1000
                if not math.isfinite(timestamp) or timestamp <= previous:
                    raise ValueError("Fixture needs strictly increasing video presentation timestamps.")
                previous = timestamp
                _, data = detector.detect_pose(frame, draw=False)
                landmarks = pose_data_to_landmarks(data)
                normalized = {joint: (point["x"] / width, point["y"] / height, point["visibility"])
                              for joint, point in landmarks.items()
                              if isinstance(point.get("visibility"), (float, int)) and point["visibility"] >= .65}
                for tracker in trackers.values():
                    tracker.update(landmarks, timestamp, index, (width, height))
                processed = {label: {key: value[:2] for key, value in normalized.items()}}
                for key, candidate in filters.items():
                    before = perf_counter_ns()
                    processed[key] = candidate.update(timestamp, normalized, (width, height))
                    filtered_cost[key].append((perf_counter_ns() - before) / 1000)
                for key, current in processed.items():
                    for joint, value in current.items():
                        points[key].setdefault(joint, []).append(value)
                index += 1
        finally:
            detector.close()
            capture.release()
        if index < 2:
            raise ValueError("Fixture needs at least two decodable frames.")
        completed[label] = {name: {"reps": tracker.counter.count,
                                  "angle_samples": len(tracker.series.samples),
                                  "valid_angle_samples": sum(point["valid"] for point in tracker.series.samples)}
                            for name, tracker in trackers.items()}
        for key, joints in points.items():
            comparable[key] = {joint: values for joint, values in joints.items() if len(values) == index}
            outputs[key] = {"frames": index}
            if key in filtered_cost:
                outputs[key]["update_median_us_all_visible"] = round(median(filtered_cost[key]), 2)
    common = set.intersection(*(set(joints) for joints in comparable.values()))
    for key, joints in comparable.items():
        variances = []
        for joint in sorted(common):
            values = joints[joint]
            mx, my = map(mean, zip(*values))
            variances.extend(((x - mx) * width)**2 + ((y - my) * height)**2 for x, y in values)
        outputs[key]["stationary_rms_px"] = round(math.sqrt(mean(variances)), 3) if variances else None
        outputs[key]["common_landmarks"] = len(common)
    return {"fixture_landmarks": outputs, "diagnostic_tracker_results": completed}


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--fixture", type=Path, help="Local stationary MP4 with reliable presentation timestamps")
if __name__ == "__main__":
    args = parser.parse_args()
    print(json.dumps({"synthetic": synthetic(), **(fixture_results(args.fixture) if args.fixture else {})}, indent=2))
