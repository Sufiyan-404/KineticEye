"""
video_analysis_demo.py

Processes a LOCAL VIDEO FILE frame by frame and saves one row of push-up
features per frame to a CSV file.

It is the video version of single_frame_demo.py. It only connects pieces that
already exist:

    video file
        -> OpenCV reads one frame                 (this file)
        -> PoseDetector.detect_pose(frame)        (Person 1: person1/src/
              pose_detector.py, loaded by pose_adapter.py; it converts
              BGR -> RGB itself and returns landmarks in PIXELS)
        -> pose_data_to_landmarks()               (pose_adapter.py: reshape
              only; visibility copied unchanged)
        -> analyze_landmarks()                    (pushup_angle_demo.py: NO
              image size, the pixels are already final; visibility check
              (threshold 0.5), joint angles, rule-based form analysis)
        -> extract_features()                     (feature_extractor.py)
        -> one row per frame
        -> RepetitionCounter.update(phase)        (repetition_counter.py: once
              per decoded frame; the total is only printed, it is NOT a CSV
              column)
        -> CSV file                               (Python's built-in csv module)

This file contains NO maths and NO form rules.

Rules of the output:
    * Exactly ONE row for every frame OpenCV could decode, even when no
      person is detected (the angles are then empty and the form status is
      INCOMPLETE_DATA).
    * frame_number is the zero-based position of the frame in the video:
      0 for the first decoded frame, 1 for the next, and so on.
    * The columns are exactly feature_extractor.FEATURE_COLUMNS (11 columns,
      same order as always). An unavailable angle is an EMPTY cell in the CSV.

Usage (all project files must be in the same folder):
    python video_analysis_demo.py VIDEO [OUTPUT_CSV]

Examples:
    python video_analysis_demo.py my_pushups.mp4
    python video_analysis_demo.py my_pushups.mp4 results/pushups.csv
    python video_analysis_demo.py "C:\\Videos\\my pushups.mp4" features.csv

If OUTPUT_CSV is left out, the file is named after the video (my_pushups.mp4
-> my_pushups_features.csv) and saved in the folder you run the command from.
An existing CSV with the same name is overwritten.

Film yourself SIDE-ON with your LEFT side facing the camera, so the left
shoulder, elbow, wrist, hip and ankle are visible (the existing angle code
only uses the left side).
"""

import argparse
import csv
import logging
import math
import os
import sys
from collections import namedtuple
from dataclasses import dataclass
from time import monotonic, perf_counter
from typing import Callable

import cv2

from feature_extractor import extract_features, FEATURE_COLUMNS
from pose_adapter import (
    Person1DetectorError,
    create_person1_detector,
    pose_data_to_landmarks,
)
from pose_engine import (PoseConfig, PoseEngineUnavailable, create_pose_engine, measurement_config,
                         selected_pose_config)
from pushup_angle_demo import analyze_landmarks
from workout_telemetry import WorkoutAnalysis
from repetition_counter import RepetitionCounter

# Print a short progress line after every this-many frames.
PROGRESS_EVERY = 100
logger = logging.getLogger("kineticeye.video")

# What process_video() returns.
VideoSummary = namedtuple(
    "VideoSummary",
    ["frames_processed", "frames_with_person", "output_csv", "repetitions"],
    defaults=[0])


class VideoAnalysisError(Exception):
    """A problem we can explain to the user in one friendly sentence."""


# ===========================================================================
# 1. CHECKING THE PATHS (before any slow work starts)
# ===========================================================================

def default_output_path(video_path):
    """my_pushups.mp4 -> my_pushups_features.csv (in the current folder)."""
    stem = os.path.splitext(os.path.basename(os.fspath(video_path)))[0]
    return (stem or "video") + "_features.csv"


def _same_file(path_a, path_b):
    """True if both paths point at the same file on disk."""
    try:
        if os.path.exists(path_a) and os.path.exists(path_b):
            return os.path.samefile(path_a, path_b)
    except OSError:
        pass
    return os.path.normcase(os.path.abspath(path_a)) == os.path.normcase(
        os.path.abspath(path_b))


def check_paths(video_path, output_csv):
    """
    Check both paths and raise VideoAnalysisError with a clear message if
    something is wrong. Nothing is opened or created here, so a typo is
    reported straight away instead of after minutes of processing.
    """
    if not isinstance(video_path, (str, os.PathLike)) or not str(video_path):
        raise VideoAnalysisError(
            "No video file was given. Pass the path of a video, for example: "
            "python video_analysis_demo.py my_pushups.mp4")

    video_path = os.fspath(video_path)
    if not os.path.exists(video_path):
        raise VideoAnalysisError(
            f"Video file not found: {video_path}\n"
            "Check the spelling and the folder. If the path contains spaces, "
            "put it in quotes.")
    if os.path.isdir(video_path):
        raise VideoAnalysisError(
            f"{video_path} is a folder, not a video file. "
            "Give the path of the video itself.")

    output_csv = os.fspath(output_csv)
    if os.path.isdir(output_csv):
        raise VideoAnalysisError(
            f"The output path {output_csv} is a folder. "
            "Give a file name ending in .csv.")
    output_folder = os.path.dirname(os.path.abspath(output_csv))
    if not os.path.isdir(output_folder):
        raise VideoAnalysisError(
            f"The folder for the output file does not exist: {output_folder}\n"
            "Create it first or choose another output path.")
    if _same_file(video_path, output_csv):
        raise VideoAnalysisError(
            "The output CSV would overwrite the video itself. "
            "Choose a different output path.")


# ===========================================================================
# 2. WORKING ON ONE FRAME
# ===========================================================================

def _analyze_with_detector(frame, pose):
    """
    Person 1's class-based detector (PoseDetector): it takes the original BGR
    frame, converts it to RGB ITSELF and returns landmarks that are already in
    PIXELS. So there is no colour conversion here and NO image size is given
    to analyze_landmarks() (giving one would scale the pixels a second time).
    Returns (landmarks, (angles, analysis, notes)).
    """
    landmarks = _detect_landmarks(frame, pose)
    return landmarks, analyze_landmarks(landmarks)


def _detect_landmarks(frame, pose):
    _, pose_data = pose.detect_pose(frame, draw=False)
    return pose_data_to_landmarks(pose_data)


def _analyze_with_mediapipe(frame, pose):
    """
    A MediaPipe-compatible pose object (anything with process(rgb_frame), such
    as mp_pose.Pose): this function converts BGR to RGB (once), and the 0-1
    landmarks are scaled to pixels by analyze_landmarks() (once), using the
    real size of the frame.
    Returns (landmarks, (angles, analysis, notes)).
    """
    from pose_detector import get_landmarks

    # The real size of the frame. OpenCV frames are NumPy arrays whose shape
    # is (height, width, colours): the HEIGHT comes first.
    frame_height, frame_width = frame.shape[:2]

    # OpenCV gives BGR; MediaPipe expects RGB.
    rgb_frame = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
    results = pose.process(rgb_frame)
    landmarks = get_landmarks(results)

    # Convert to pixels, check visibility, measure angles, analyze the form.
    return landmarks, analyze_landmarks(
        landmarks, image_width=frame_width, image_height=frame_height)


def analyze_frame(frame, frame_number, pose):
    """
    Run one decoded BGR frame through the whole pipeline.

    `pose` is the object that finds the person. Two kinds are supported:
      * Person 1's class-based PoseDetector (has detect_pose()): used by
        process_video(). It does its own BGR -> RGB conversion and returns
        pixel coordinates.
      * a MediaPipe-compatible object (has process()), as before: this
        function converts the colours and scales the 0-1 landmarks.
    Either way the colours are converted once and the coordinates are scaled
    once.

    Returns (row, person_found):
        row          : the 11-column feature dictionary for this frame
        person_found : True if a person was detected in the frame
    This never skips a frame: with nobody detected, the landmark dictionary is
    empty, every angle becomes None and the analyzer reports INCOMPLETE_DATA.
    """
    if hasattr(pose, "detect_pose"):
        landmarks, (angles, analysis, _notes) = _analyze_with_detector(
            frame, pose)
    elif hasattr(pose, "process"):
        landmarks, (angles, analysis, _notes) = _analyze_with_mediapipe(
            frame, pose)
    else:
        raise TypeError(
            "pose must have a detect_pose() method (Person 1's PoseDetector) "
            f"or a process() method (MediaPipe), but got {type(pose).__name__}.")

    return _feature_row(angles, analysis, frame_number), bool(landmarks)


def _feature_row(angles, analysis, frame_number):
    return extract_features(
        elbow_angle=angles["elbow_angle"],
        hip_angle=angles["hip_angle"],
        shoulder_angle=angles["shoulder_angle"],
        analysis=analysis,
        frame_number=frame_number,
    )


# ===========================================================================
# 3. OPENING THE VIDEO AND WRITING THE CSV
# ===========================================================================

def display_rotation(capture):
    """OpenCV exposes clockwise display rotation, which can differ in sign from ffprobe."""
    if not hasattr(cv2, "CAP_PROP_ORIENTATION_META") or not hasattr(capture, "set"):
        return 0
    value = capture.get(cv2.CAP_PROP_ORIENTATION_META)
    return int(value) % 360 if value in (-270, -180, -90, 90, 180, 270) else 0


def open_video(video_path):
    """Open the video with OpenCV, or raise VideoAnalysisError."""
    capture = cv2.VideoCapture(os.fspath(video_path))
    if not capture.isOpened():
        capture.release()
        raise VideoAnalysisError(
            f"OpenCV could not open {video_path} as a video. The file may be "
            "damaged, not a video, or in a format your OpenCV cannot read. "
            "Try an .mp4 file.")
    # Let the decoder own rotation, including on builds where AUTO defaults to off.
    # Never infer orientation from portrait dimensions or rotate the pixels twice.
    try:
        if display_rotation(capture) and not capture.get(cv2.CAP_PROP_ORIENTATION_AUTO):
            capture.set(cv2.CAP_PROP_ORIENTATION_AUTO, 1)
            if not capture.get(cv2.CAP_PROP_ORIENTATION_AUTO):
                raise VideoAnalysisError("Video rotation unsupported. Export an upright MP4 and retry.")
        return capture
    except Exception:
        capture.release()
        raise


def get_total_frames(capture):
    """Approximate number of frames (only used for progress), or None."""
    try:
        total = int(capture.get(cv2.CAP_PROP_FRAME_COUNT))
    except (TypeError, ValueError, OverflowError, AttributeError):
        return None
    return total if total > 0 else None


def write_csv(rows, output_csv):
    """Write the feature rows to a CSV file (header first, FEATURE_COLUMNS)."""
    try:
        with open(output_csv, "w", newline="", encoding="utf-8") as file:
            writer = csv.DictWriter(file, fieldnames=FEATURE_COLUMNS)
            writer.writeheader()
            writer.writerows(rows)
    except OSError as error:
        raise VideoAnalysisError(
            f"Could not write the CSV file {output_csv}: {error.strerror or error}\n"
            "Is the file open in another program (for example Excel)?"
        ) from error


# ===========================================================================
# 4. THE MAIN LOOP
# ===========================================================================

def process_video(video_path, output_csv=None, progress_every=PROGRESS_EVERY):
    """
    Read every frame of the video, build one feature row per frame and save
    them all to output_csv. Returns a VideoSummary.

    Raises VideoAnalysisError (with a friendly message) if the path is wrong,
    the video cannot be opened, it contains no readable frame, or the CSV
    cannot be written. The video and the MediaPipe model are always released,
    even if something goes wrong half way. No CSV is written in that case.
    """
    if output_csv is None:
        output_csv = default_output_path(video_path)
    check_paths(video_path, output_csv)

    summary, rows, _ = _collect_frames(video_path, progress_every=progress_every)
    write_csv(rows, output_csv)
    return summary._replace(output_csv=output_csv)


@dataclass(frozen=True)
class VideoOptions:
    max_edge: int = 0
    target_fps: int = 0
    timeout_seconds: int = 90
    max_frames: int = 3600
    cancelled: Callable[[], bool] | None = None
    exercise: str = "pushup"
    pose_config: PoseConfig | None = None


class VideoCancelled(VideoAnalysisError):
    """The upload client disconnected before analysis finished."""


class VideoTimeLimit(VideoAnalysisError):
    """The request exceeded its cooperative processing deadline."""


class VideoSizeLimit(VideoAnalysisError):
    """The decoded video exceeds the service's processing limits."""


def analyze_recorded(video_path, options, progress):
    """Analyze an API upload and return its summary and report without a CSV."""
    from feedback_report import build_feedback_from_rows

    started = monotonic()
    completed, form_rows = [], []
    summary, rows, telemetry = _collect_frames(
        video_path, options=options, callback=progress, completed=completed, form_rows=form_rows)
    feedback = {"summary": [], "recommendations": [], "repetitions": []}
    if options.exercise == "pushup":
        try:
            feedback = build_feedback_from_rows(rows, completed=completed, form_rows=form_rows) or feedback
        except Exception:
            logger.exception("Optional form feedback was unavailable")
    else:
        summary_text = list(telemetry["form_observations"])
        if not summary.repetitions:
            summary_text.insert(0, "No complete squat met the side-view depth and return rules.")
        if not telemetry["tracking"]["eligible_frames"]:
            summary_text.append("Use a side view with the shoulder, hip, knee and ankle visible.")
        feedback = {"summary": summary_text, "recommendations": [], "repetitions": [],
                    "calibration_note": "Provisional squat assessment using side-view 2D landmarks."}
    feedback["workout"] = telemetry
    logger.info("Recorded analysis including feedback: %.3fs", monotonic() - started)
    return summary, feedback


def _collect_frames(video_path, *, progress_every=0, options=None, callback=None,
                    completed=None, form_rows=None, diagnostic=None):
    started = monotonic()
    deadline = started + options.timeout_seconds if options else math.inf
    cancelled = options.cancelled if options else None
    if cancelled and cancelled():
        raise VideoCancelled()
    tracker = None
    counter = RepetitionCounter()
    capture = open_video(video_path)
    detector = None
    rows = []
    frames_with_person = 0
    decoded = 0
    continuity_key = None
    origin_pts = last_time = None
    first_ready = None
    early_bottom = False
    decode_seconds = resize_seconds = analysis_seconds = 0.
    try:
        total_frames = get_total_frames(capture)
        if options and total_frames and total_frames > options.max_frames:
            raise VideoSizeLimit("Video has too many frames.")
        spacing = 1.
        source_fps = 30.
        if options:
            source_fps = capture.get(cv2.CAP_PROP_FPS)
            if not math.isfinite(source_fps) or source_fps <= 0:
                source_fps = 30.
            if options.target_fps and source_fps > options.target_fps:
                spacing = source_fps / options.target_fps

        init_start = perf_counter()
        try:
            if completed is not None:
                config = options.pose_config or selected_pose_config()
                detector = create_pose_engine(create_person1_detector, config)
                rotation = display_rotation(capture)
                profile = ("recorded-v1", options.max_edge, options.target_fps)
                if rotation:
                    profile += ("display-rotation", rotation)
                tracker = WorkoutAnalysis(options.exercise, detector.name, detector.device,
                                          measurement_config(detector, profile))
                counter = tracker.counter
            else:
                detector = create_person1_detector(
                    static_image_mode=False, model_complexity=1, smooth_landmarks=True,
                    min_detection_confidence=.5, min_tracking_confidence=.5,
                )
        except Person1DetectorError as error:
            raise VideoAnalysisError(str(error)) from error
        init_seconds = perf_counter() - init_start

        while True:
            if cancelled and cancelled():
                raise VideoCancelled()
            if monotonic() >= deadline:
                raise VideoTimeLimit("Video analysis exceeded its processing time limit.")
            mark = perf_counter()
            success, frame = capture.read()
            decode_seconds += perf_counter() - mark
            if not success or frame is None:
                break
            frame_number = decoded
            decoded += 1
            if options:
                height, width = frame.shape[:2]
                if decoded > options.max_frames or height * width > 3840 * 2160:
                    raise VideoSizeLimit("Video exceeds the frame count or resolution limit.")
            if frame_number >= int(len(rows) * spacing):
                if options and options.max_edge:
                    mark = perf_counter()
                    frame = _resize_frame(frame, options.max_edge)
                    resize_seconds += perf_counter() - mark
                mark = perf_counter()
                if tracker is None:
                    row, person_found = analyze_frame(frame, frame_number, detector)
                    counter.update(row["rule_movement_phase"])
                else:
                    size = frame.shape[:2]
                    raw_pts = capture.get(cv2.CAP_PROP_POS_MSEC)
                    pts = raw_pts / 1000 if isinstance(raw_pts, (int, float)) else math.nan
                    if origin_pts is None and math.isfinite(pts) and pts >= 0:
                        origin_pts = pts - frame_number / source_fps
                    timestamp = pts - origin_pts if origin_pts is not None else math.nan
                    nominal = frame_number / source_fps
                    trusted_time = math.isfinite(timestamp) and timestamp >= 0 and (last_time is None or timestamp > last_time)
                    if not trusted_time:
                        timestamp = nominal if last_time is None else max(nominal, last_time + 1 / source_fps)
                    last_time = timestamp
                    pose = detector.process(frame, frame_id=frame_number, timestamp=timestamp)
                    if (pose.engine, pose.device) != (tracker.pose_engine, tracker.pose_device):
                        raise PoseEngineUnavailable("Pose engine changed. Start a new analysis.")
                    if continuity_key is not None and continuity_key != pose.continuity_key:
                        tracker.interrupt()
                    continuity_key = pose.continuity_key
                    landmarks = pose.exercise_landmarks()
                    angles, form, posture, readiness, segment = tracker.update(
                        landmarks, timestamp, len(rows), (size[1], size[0]), trusted_time=trusted_time,
                        presentation_landmarks=pose.exercise_landmarks(presentation=True))
                    if first_ready is None:
                        if readiness == "ready":
                            first_ready = timestamp
                        elif posture in ("valid", "valid_with_observations") and form["movement_phase"] == "BOTTOM":
                            early_bottom = True
                    # Private, local evaluation only. No HTTP option or persisted application trace.
                    if diagnostic is not None:
                        diagnostic(pose, trusted_time, tracker, angles, form, posture, readiness, segment)
                    row = (_feature_row(angles, form, frame_number) if options.exercise == "pushup"
                           else {"frame_number": frame_number})
                    person_found = bool(landmarks)
                    if posture in ("valid", "valid_with_observations"):
                        form_rows.append(row)
                    if segment is not None:
                        completed.append(segment)
                analysis_seconds += perf_counter() - mark
                rows.append(row)
                frames_with_person += person_found

            if callback and (decoded == 1 or decoded % 10 == 0):
                callback(decoded, total_frames)
            if progress_every and decoded % progress_every == 0:
                of_total = f" of about {total_frames}" if total_frames else ""
                print(f"  Processed {decoded}{of_total} frames...", flush=True)
    finally:
        try:
            if detector is not None:
                detector.close()
        finally:
            capture.release()

    # EOF reads and cleanup can outlast the last pre-read check.
    if cancelled and cancelled():
        raise VideoCancelled()
    if monotonic() >= deadline:
        raise VideoTimeLimit("Video analysis exceeded its processing time limit.")
    if not rows:
        raise VideoAnalysisError(
            f"No frames could be read from {video_path}. "
            "The video may be empty or damaged.")
    if options:
        logger.info(
            "Video frames decoded=%d analyzed=%d initialization=%.3fs decode=%.3fs "
            "resize=%.3fs inference_and_features=%.3fs total=%.3fs",
            decoded, len(rows), init_seconds, decode_seconds, resize_seconds,
            analysis_seconds, monotonic() - started)
    telemetry = tracker.snapshot() if tracker else None
    if telemetry is not None:
        # Keep completed segments in row coordinates for feedback, publish source indexes.
        for rep in telemetry["repetitions"]:
            for endpoint in ("start_frame", "end_frame"):
                rep[endpoint] = rows[rep[endpoint]]["frame_number"]
        if rotation:
            telemetry["display_rotation_degrees"] = rotation
        if first_ready is None:
            telemetry["start_notice"] = "No stable starting position was recognized."
        elif early_bottom:
            telemetry["start_notice"] = (
                f"A low position appeared before the first stable start at {first_ready:.2f} s. "
                "Counting began at that start.")
    return VideoSummary(len(rows), frames_with_person, None, counter.count), rows, telemetry


def _resize_frame(frame, max_edge):
    height, width = frame.shape[:2]
    scale = max_edge / max(height, width)
    if scale >= 1:
        return frame
    return cv2.resize(frame, (max(1, round(width * scale)), max(1, round(height * scale))),
                      interpolation=cv2.INTER_AREA)


# ===========================================================================
# 5. COMMAND LINE
# ===========================================================================

def build_parser():
    parser = argparse.ArgumentParser(
        prog="video_analysis_demo.py",
        description=("Analyse a video file frame by frame and save one row of "
                     "push-up features per frame to a CSV file."),
        epilog=("examples:\n"
                "  python video_analysis_demo.py my_pushups.mp4\n"
                "  python video_analysis_demo.py my_pushups.mp4 results.csv\n"
                "\n"
                "Film yourself side-on with your LEFT side facing the camera."),
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument(
        "video_path", metavar="VIDEO",
        help="path of the video file to analyse (put it in quotes if it "
             "contains spaces)")
    parser.add_argument(
        "output_csv", metavar="OUTPUT_CSV", nargs="?", default=None,
        help="where to save the CSV (default: <video name>_features.csv in "
             "the current folder)")
    return parser


def main(argv=None):
    """Run the script. Returns 0 on success, 1 on a problem, 130 if stopped."""
    args = build_parser().parse_args(argv)
    output_csv = args.output_csv or default_output_path(args.video_path)

    print(f"Analysing {args.video_path} ...")
    try:
        summary = process_video(args.video_path, output_csv)
    except VideoAnalysisError as error:
        print(f"Error: {error}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("\nStopped by the user. No CSV file was written.",
              file=sys.stderr)
        return 130

    print(f"Done. Processed {summary.frames_processed} frames.")
    print(f"A person was detected in {summary.frames_with_person} of them.")
    print(f"Repetitions counted: {summary.repetitions}")
    if summary.frames_with_person == 0:
        print("Warning: nobody was detected, so every angle in the CSV is "
              "empty. Make sure your whole body is visible in the video.")
    print(f"Saved the feature rows to: {summary.output_csv}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
