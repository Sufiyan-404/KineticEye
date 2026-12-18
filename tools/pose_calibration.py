"""Offline push-up calibration. Traces and optional overlays are private evaluation data."""

import argparse
import csv
from dataclasses import asdict
import hashlib
import json
from math import dist
import os
from pathlib import Path
from statistics import median
import sys
from time import perf_counter

import cv2

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "person2" / "src"))

from form_analyzer import (BOTTOM_ELBOW_MAX_ANGLE, DEPTH_ELBOW_MAX_ANGLE, PHASE_BOTTOM,
                           TOP_ELBOW_MIN_ANGLE)
from pose_engine import PoseConfig, REQUIRED_JOINTS
from repetition_counter import STATE_COMING_UP, STATE_GOING_DOWN, STATE_WAITING_FOR_TOP
from video_analysis_demo import VideoOptions, _collect_frames, open_video


class Trace:
    """Observe the recorded path after each decision, without feeding values back."""

    def __init__(self):
        self.rows = []
        self.key = None
        self.side = "left"

    def __call__(self, pose, trusted, workout, angles, form, posture, readiness, segment):
        tracker = workout.tracker
        prev = self.rows[-1] if self.rows else {}
        before = prev.get("state", STATE_WAITING_FOR_TOP)
        state = tracker.counter.state
        side = tracker.measurement_side
        points = {j: asdict(point) for j in REQUIRED_JOINTS
                  if (point := pose.landmarks.get(f"{side}_{j}")) is not None}
        changed = self.key is not None and pose.continuity_key != self.key
        reset = "continuity" if changed else tracker.reset_reason
        dwell = tracker._candidate[0] if tracker._candidate else None
        top = state == STATE_GOING_DOWN and (before != state or segment is not None)
        bottom = state == STATE_COMING_UP and before != state
        eligible = posture in ("valid", "valid_with_observations")
        self.rows.append(dict(
            frame=pose.frame_id, seconds=pose.timestamp, trusted_pts=trusted,
            engine=pose.engine, device=pose.device, detected=pose.person_detected,
            side=side, side_switch=self.side != tracker.side, points=points,
            confidence_kind=pose.confidence_kind, threshold=pose.keypoint_threshold,
            chain_reliable=all(pose.is_reliable(f"{side}_{j}") for j in REQUIRED_JOINTS),
            posture=posture, eligible=eligible, tracking_loss=posture == "insufficient_tracking",
            readiness=readiness, phase=form["movement_phase"], state=state, **angles,
            clearance=tracker._previous.clearance if tracker._previous else None,
            dwell_since=dwell, dwell_cancelled=prev.get("dwell_since") is not None
            and prev["dwell_since"] != dwell and not (top or bottom),
            top=top, bottom=bottom, candidate_start=top,
            unarmed_bottom=eligible and state == STATE_WAITING_FOR_TOP and form["movement_phase"] == PHASE_BOTTOM,
            rep=tracker.counter.count if segment is not None else None,
            timing=tracker.last_rep, reset=reset,
            rejected=bool(reset and before != STATE_WAITING_FOR_TOP),
        ))
        self.key, self.side = pose.continuity_key, tracker.side
        if len(self.rows) == 1:
            self.size = [pose.width, pose.height]
            self.rules = asdict(tracker.rules)


def digest(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def trace_video(path, config):
    trace = Trace()
    started = perf_counter()
    summary, _, workout = _collect_frames(
        str(path), options=VideoOptions(pose_config=config, timeout_seconds=900),
        completed=[], form_rows=[], diagnostic=trace)
    elapsed = perf_counter() - started
    rows = trace.rows
    changes = [abs(a["elbow_angle"] - b["elbow_angle"]) for a, b in zip(rows, rows[1:])
               if a["eligible"] and b["eligible"] and not b["reset"]]
    return dict(
        sha256=digest(path), size=trace.size, rules=trace.rules, config=workout["pose_config"],
        gates=dict(top=TOP_ELBOW_MIN_ANGLE, bottom=BOTTOM_ELBOW_MAX_ANGLE, depth=DEPTH_ELBOW_MAX_ANGLE),
        detected=summary.frames_with_person, count=summary.repetitions, tracking=workout["tracking"],
        provisional_score=workout["form_score"], duration=workout["session_duration_seconds"],
        estimated_tension=workout["estimated_time_under_tension_seconds"],
        elapsed=round(elapsed, 3), median_step_deg=median(changes) if changes else None,
        eof_state=rows[-1]["state"], eof_pending_return=rows[-1]["state"] == STATE_COMING_UP,
        repetitions=workout["repetitions"], omitted=workout["repetitions_omitted"],
        rows=rows)


def save_json(path, data):
    with path.open("x", encoding="utf-8") as stream:
        json.dump(data, stream, allow_nan=False)


def run(args):
    if args.profile == "mp":
        config = PoseConfig()
    else:
        if not args.model:
            raise ValueError("Supply --model with local weights or an OpenVINO directory")
        config = PoseConfig("yolo", "openvino" if args.profile.startswith("ov") else "cpu",
                            int(args.profile[2:]), args.model)
    for path in args.videos:
        if not path.is_file():
            raise ValueError("Expected a local recording")
        target = args.out / f"{path.stem}.{args.profile}.json"
        if target.exists():
            raise FileExistsError("Choose a fresh private output directory")
        data = trace_video(path, config)
        data["profile"] = args.profile
        save_json(target, data)
        print(path.name, args.profile, len(data["rows"]), "frames,", data["count"], "reps", flush=True)


def matched(first, second):
    """Align by file, decoded frame AND time. Keep mismatched sides out of deltas."""
    if first["sha256"] != second["sha256"] or first["size"] != second["size"]:
        raise ValueError("Different recordings or decoded dimensions")
    pairs = []
    for n, (a, b) in enumerate(zip(first["rows"], second["rows"], strict=True)):
        if a["frame"] != n or b["frame"] != n or abs(a["seconds"] - b["seconds"]) > 1e-6:
            raise ValueError(f"Frame or timestamp mismatch at {n}")
        row = dict(frame=n, seconds=a["seconds"], trusted=a["trusted_pts"] and b["trusted_pts"],
                   side_a=a["side"], side_b=b["side"], rep_a=a["rep"], rep_b=b["rep"],
                   both_eligible=a["eligible"] and b["eligible"])
        compare = row["both_eligible"] and a["side"] == b["side"]
        for joint in ("elbow", "shoulder", "hip"):
            x, y = a[joint + "_angle"], b[joint + "_angle"]
            row[joint + "_a"], row[joint + "_b"] = x, y
            row[joint + "_delta"] = y - x if compare and None not in (x, y) else None
        for joint in ("shoulder", "elbow", "wrist"):
            if compare:
                p, q = a["points"][joint], b["points"][joint]
                row[joint + "_px"] = dist((p["x"], p["y"]), (q["x"], q["y"]))
            else:
                row[joint + "_px"] = None
        pairs.append(row)
    return pairs


def windows(rows, ends, depth_limit=DEPTH_ELBOW_MAX_ANGLE):
    """Inclusive visual return anchors. A leftover tail never implies completion."""
    start = 0
    for end in ends:
        if not start <= end < len(rows):
            raise ValueError("Return frames must be strictly increasing and in range")
        section = rows[start:end + 1]
        lowest = min((r for r in section if r["eligible"]), key=lambda r: r["elbow_angle"], default=None)
        yield dict(start=start, end=end, minimum=lowest["elbow_angle"] if lowest else None,
                   minimum_frame=lowest["frame"] if lowest else None,
                   depth_met=lowest["elbow_angle"] <= depth_limit if lowest else None,
                   completions=[r["frame"] for r in section if r["rep"]])
        start = end + 1


def overlays(video, traces, frames, out):
    if digest(video) != traces[0]["sha256"]:
        raise ValueError("Overlay source differs from trace")
    if min(frames) < 0 or max(frames) >= len(traces[0]["rows"]):
        raise ValueError("Overlay frame outside recording")
    cap = open_video(video)
    try:
        for n in range(max(frames) + 1):
            ok, image = cap.read()
            if not ok or list(image.shape[1::-1]) != traces[0]["size"]:
                raise ValueError("Overlay decode mismatch")
            if n not in frames:
                continue
            for index, (trace, color) in enumerate(zip(traces, [(0, 230, 255), (255, 100, 255)])):
                row = trace["rows"][n]
                previous = None
                for joint in ("shoulder", "elbow", "wrist"):
                    point = row["points"].get(joint)
                    if not point or point["confidence"] is None or point["confidence"] < row["threshold"]:
                        previous = None
                        continue
                    xy = round(point["x"]), round(point["y"])
                    cv2.circle(image, xy, 5, color, 2, cv2.LINE_AA)
                    if previous:
                        cv2.line(image, previous, xy, color, 2, cv2.LINE_AA)
                    previous = xy
                angle = f'{row["elbow_angle"]:.1f}' if row["eligible"] else "ineligible"
                label = f'{n} {row["seconds"]:.3f}s {trace["profile"]} {row["side"]} {angle}'
                cv2.putText(image, label, (8, 24 + 25 * index), 0, .6, color, 2, cv2.LINE_AA)
            target = out / f"frame-{n}.jpg"
            if target.exists() or not cv2.imwrite(str(target), image):
                raise OSError("Cannot write new overlay")
    finally:
        cap.release()


def compare(args):
    traces = [json.loads(p.read_text(encoding="utf-8")) for p in (args.first, args.second)]
    pairs = matched(*traces)
    summary = {"frames": len(pairs), "both_eligible": sum(r["both_eligible"] for r in pairs),
               "side_disagreements": sum(r["side_a"] != r["side_b"] and r["both_eligible"] for r in pairs),
               "fallback_times": sum(not r["trusted"] for r in pairs)}
    for metric in ("elbow_delta", "shoulder_delta", "hip_delta", "shoulder_px", "elbow_px", "wrist_px"):
        values = [(abs(r[metric]), r["frame"]) for r in pairs if r[metric] is not None]
        if values:
            peak, frame = max(values)
            summary[metric] = dict(n=len(values), median_abs=median(x for x, _ in values),
                                   peak_abs=peak, peak_frame=frame)
    for name, trace in zip(("a", "b"), traces):
        summary[name] = dict(profile=trace["profile"], count=trace["count"],
                             windows=list(windows(trace["rows"], args.ends, trace["gates"]["depth"])))
    save_json(args.out / "comparison.json", summary)
    with (args.out / "aligned.csv").open("x", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=pairs[0])
        writer.writeheader()
        writer.writerows(pairs)
    if args.overlay_frames:
        if not args.video or not args.video.is_file():
            raise ValueError("Supply --video for optional private overlays")
        overlays(args.video, traces, args.overlay_frames, args.out)
    print(json.dumps(summary, indent=2))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(required=True)
    record = commands.add_parser("trace", help="Run one local engine at source resolution and cadence")
    record.add_argument("--profile", choices=["mp", "pt320", "pt640", "ov320", "ov640"], required=True)
    record.add_argument("--model", type=Path)
    record.add_argument("videos", nargs="+", type=Path)
    record.set_defaults(action=run)
    pair = commands.add_parser("compare", help="Align two private traces from the same file")
    pair.add_argument("first", type=Path)
    pair.add_argument("second", type=Path)
    pair.add_argument("--ends", nargs="+", type=int, default=[], help="Zero-based inclusive visual return frames")
    pair.add_argument("--video", type=Path)
    pair.add_argument("--overlay-frames", nargs="+", type=int)
    pair.set_defaults(action=compare)
    for command in (record, pair):
        command.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    args.out = args.out.resolve()
    if args.out.is_relative_to(ROOT) or any(
            (p / ".git").is_file() or (p / ".git" / "HEAD").is_file()
            for p in (args.out, *args.out.parents)):
        parser.error("Keep private results outside Git checkouts")
    args.out.mkdir(mode=0o700, parents=True, exist_ok=True)
    os.environ.update(YOLO_OFFLINE="true", YOLO_AUTOINSTALL="false", OPENVINO_TELEMETRY_OPTOUT="1")
    args.action(args)


if __name__ == "__main__":
    main()
