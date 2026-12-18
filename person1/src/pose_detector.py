"""
Reusable MediaPipe pose detector.

Input:
    An OpenCV BGR frame (numpy.ndarray).

Output:
    detect_pose(...) returns (annotated_frame, pose_data), where pose_data has
    "pose_detected", "landmarks", and "visibility" keys.

This module deliberately contains no form analysis, rep counting, or UI logic.
"""

from time import perf_counter
from typing import Dict, Optional, Tuple, Any

import cv2
import mediapipe as mp


LandmarkPoint = Optional[Tuple[int, int]]

# MediaPipe Pose landmark names to expose to the rest of the project.
POSE_LANDMARKS = {
    "left_shoulder": "LEFT_SHOULDER",
    "left_elbow": "LEFT_ELBOW",
    "left_wrist": "LEFT_WRIST",
    "left_hip": "LEFT_HIP",
    "left_knee": "LEFT_KNEE",
    "left_ankle": "LEFT_ANKLE",
    "right_shoulder": "RIGHT_SHOULDER",
    "right_elbow": "RIGHT_ELBOW",
    "right_wrist": "RIGHT_WRIST",
    "right_hip": "RIGHT_HIP",
    "right_knee": "RIGHT_KNEE",
    "right_ankle": "RIGHT_ANKLE",
}


MEDIAPIPE_LANDMARK_NAMES = (
    "nose", "left_eye_inner", "left_eye", "left_eye_outer", "right_eye_inner",
    "right_eye", "right_eye_outer", "left_ear", "right_ear", "left_mouth", "right_mouth",
    "left_shoulder", "right_shoulder", "left_elbow", "right_elbow", "left_wrist",
    "right_wrist", "left_pinky", "right_pinky", "left_index", "right_index", "left_thumb",
    "right_thumb", "left_hip", "right_hip", "left_knee", "right_knee", "left_ankle",
    "right_ankle", "left_heel", "right_heel", "left_foot_index", "right_foot_index",
)


class PoseDetector:
    """Detect body landmarks and optionally draw the skeleton on frames."""

    def __init__(
        self,
        static_image_mode: bool = False,
        model_complexity: int = 1,
        smooth_landmarks: bool = True,
        enable_segmentation: bool = False,
        min_detection_confidence: float = 0.5,
        min_tracking_confidence: float = 0.5,
        visibility_threshold: float = 0.0,
        include_all_landmarks: bool = False,
    ) -> None:
        """
        Create the detector.

        visibility_threshold=0.0 preserves any landmark MediaPipe returns.
        Increase it (for example, to 0.5) to treat low-visibility landmarks
        as unavailable while retaining their reported visibility values.
        """
        self.visibility_threshold = visibility_threshold
        self.include_all_landmarks = include_all_landmarks
        self._mp_pose = mp.solutions.pose
        self._mp_drawing = mp.solutions.drawing_utils
        self.landmark_names = MEDIAPIPE_LANDMARK_NAMES if include_all_landmarks else tuple(POSE_LANDMARKS)

        self._pose = self._mp_pose.Pose(
            static_image_mode=static_image_mode,
            model_complexity=model_complexity,
            smooth_landmarks=smooth_landmarks,
            enable_segmentation=enable_segmentation,
            min_detection_confidence=min_detection_confidence,
            min_tracking_confidence=min_tracking_confidence,
        )

    def detect_pose(
        self, frame: Any, draw: bool = True
    ) -> Tuple[Any, Dict[str, Any]]:
        """
        Process one BGR frame.

        Returns:
            (annotated_frame, pose_data)

        Each coordinate is an (x, y) pixel tuple or None. Each visibility
        entry is a float in [0, 1] when available, otherwise None.
        """
        if frame is None or not hasattr(frame, "shape") or len(frame.shape) < 2:
            raise ValueError("frame must be a valid OpenCV image array")

        height, width = frame.shape[:2]
        if width == 0 or height == 0:
            raise ValueError("frame has zero width or height")

        started = perf_counter()
        # MediaPipe expects RGB, while OpenCV frames are BGR.
        rgb_frame = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        rgb_frame.flags.writeable = False
        prepared = perf_counter()
        results = self._pose.process(rgb_frame)
        inferred = perf_counter()

        landmarks: Dict[str, LandmarkPoint] = {
            name: None for name in self.landmark_names
        }
        visibility: Dict[str, Optional[float]] = {
            name: None for name in self.landmark_names
        }

        pose_detected = results.pose_landmarks is not None

        if pose_detected:
            detected = results.pose_landmarks.landmark
            indexes = (enumerate(MEDIAPIPE_LANDMARK_NAMES) if self.include_all_landmarks else
                       ((getattr(self._mp_pose.PoseLandmark, enum_name).value, public_name)
                        for public_name, enum_name in POSE_LANDMARKS.items()))
            for landmark_index, public_name in indexes:
                # Guard against incomplete landmark arrays.
                if landmark_index >= len(detected):
                    continue

                landmark = detected[landmark_index]
                confidence = float(landmark.visibility)
                visibility[public_name] = confidence

                if confidence < self.visibility_threshold:
                    continue

                # Convert normalized coordinates using this frame's dimensions.
                x_px = int(round(landmark.x * width))
                y_px = int(round(landmark.y * height))

                # Keep coordinates inside the image, including for landmarks
                # predicted slightly beyond its borders.
                x_px = max(0, min(width - 1, x_px))
                y_px = max(0, min(height - 1, y_px))
                landmarks[public_name] = (x_px, y_px)

            if draw:
                self._mp_drawing.draw_landmarks(
                    frame,
                    results.pose_landmarks,
                    self._mp_pose.POSE_CONNECTIONS,
                )

        pose_data = {
            "pose_detected": pose_detected,
            "landmarks": landmarks,
            "visibility": visibility,
        }
        if self.include_all_landmarks:
            pose_data["timings_ms"] = {
                "preprocess": (prepared - started) * 1000,
                "inference": (inferred - prepared) * 1000,
                "postprocess": (perf_counter() - inferred) * 1000,
            }
        return frame, pose_data

    def close(self) -> None:
        """Release MediaPipe resources."""
        self._pose.close()

    def __enter__(self) -> "PoseDetector":
        return self

    def __exit__(self, exc_type, exc_value, traceback) -> None:
        self.close()
