"""
Webcam/video-file demo for person1/src/pose_detector.py.

Examples:
    python pose_demo.py
    python pose_demo.py path/to/video.mp4
"""

import argparse
from pathlib import Path

import cv2

from pose_detector import PoseDetector


def parse_args():
    parser = argparse.ArgumentParser(
        description="Display MediaPipe pose landmarks on a webcam or video."
    )
    parser.add_argument(
        "video",
        nargs="?",
        help="Optional video file path. If omitted, the default webcam is used.",
    )
    parser.add_argument(
        "--camera",
        type=int,
        default=0,
        help="Camera index when no video path is provided (default: 0).",
    )
    parser.add_argument(
        "--visibility-threshold",
        type=float,
        default=0.0,
        help="Hide coordinates below this visibility value (default: 0.0).",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()

    if args.video:
        video_path = Path(args.video).expanduser()
        if not video_path.is_file():
            print(f"Error: video file not found: {video_path}")
            return 1
        capture = cv2.VideoCapture(str(video_path))
    else:
        capture = cv2.VideoCapture(args.camera)

    if not capture.isOpened():
        source = args.video if args.video else f"camera index {args.camera}"
        print(f"Error: could not open {source}. Check the path or camera access.")
        capture.release()
        return 1

    detector = PoseDetector(
        min_detection_confidence=0.5,
        min_tracking_confidence=0.5,
        visibility_threshold=args.visibility_threshold,
    )

    window_name = "Sports Video Analytics - Pose Demo"
    try:
        while True:
            success, frame = capture.read()
            if not success:
                # Normal end-of-file for video, or a camera read failure.
                break

            annotated_frame, pose_data = detector.detect_pose(frame, draw=True)

            status = "Pose detected" if pose_data["pose_detected"] else "No pose detected"
            cv2.putText(
                annotated_frame,
                status,
                (15, 30),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.8,
                (0, 255, 0) if pose_data["pose_detected"] else (0, 0, 255),
                2,
                cv2.LINE_AA,
            )

            cv2.imshow(window_name, annotated_frame)
            if cv2.waitKey(1) & 0xFF == ord("q"):
                break
    except KeyboardInterrupt:
        print("\nStopped by user.")
    finally:
        capture.release()
        detector.close()
        cv2.destroyAllWindows()

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
