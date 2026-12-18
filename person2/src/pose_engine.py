"""Shared pixel-space pose contract for the two application analysis paths."""

from dataclasses import dataclass, field, replace
import hashlib
import json
import logging
import os
from pathlib import Path
from typing import Literal, Protocol

from pose_adapter import Person1DetectorError, pose_data_to_landmarks
from pushup_angle_demo import VISIBILITY_THRESHOLD, is_valid_number

logger = logging.getLogger("kineticeye.pose")
MODEL_NAME = "yolo26n-pose.pt"
DEFAULT_MODEL_PATH = Path(__file__).resolve().parents[2] / "weights" / MODEL_NAME
EXERCISE_JOINTS = tuple(f"{side}_{joint}" for side in ("left", "right")
                        for joint in ("shoulder", "elbow", "wrist", "hip", "knee", "ankle"))
FOOT_JOINTS = tuple(f"{side}_{joint}" for side in ("left", "right") for joint in ("heel", "foot_index"))
YOLO_VISUAL_SCORE = .65
REQUIRED_JOINTS = ("shoulder", "elbow", "wrist", "hip", "ankle")


class PoseEngineUnavailable(RuntimeError):
    """An actionable configuration error safe to show to API clients."""


@dataclass(frozen=True)
class PoseConfig:
    engine: str = "mediapipe"
    device: str = "cpu"
    image_size: int = 320
    model_path: Path = DEFAULT_MODEL_PATH
    person_confidence: float = .35
    keypoint_confidence: float = .50
    cpu_threads: int = 4
    half: bool = False
    fallback: str = "none"

    @classmethod
    def from_environment(cls):
        engine = os.getenv("KINETICEYE_POSE_ENGINE", "mediapipe").strip().lower()
        if engine == "mediapipe":
            return cls()
        if engine != "yolo":
            raise PoseEngineUnavailable("KINETICEYE_POSE_ENGINE must be mediapipe or yolo.")
        try:
            half = os.getenv("KINETICEYE_YOLO_HALF", "0").strip()
            if half not in ("0", "1"):
                raise ValueError
            return cls(
                engine=engine,
                device=os.getenv("KINETICEYE_YOLO_DEVICE", "cpu").strip().lower(),
                image_size=int(os.getenv("KINETICEYE_YOLO_IMGSZ", "320")),
                model_path=Path(os.getenv("KINETICEYE_YOLO_MODEL", str(DEFAULT_MODEL_PATH))),
                person_confidence=float(os.getenv("KINETICEYE_YOLO_PERSON_CONF", ".35")),
                keypoint_confidence=float(os.getenv("KINETICEYE_YOLO_KEYPOINT_CONF", ".50")),
                cpu_threads=int(os.getenv("KINETICEYE_YOLO_CPU_THREADS", "4")),
                half=half == "1",
                fallback=os.getenv("KINETICEYE_POSE_FALLBACK", "none").strip().lower(),
            )
        except ValueError:
            raise PoseEngineUnavailable("Invalid YOLO image size, confidence, CPU threads, or FP16 setting.") from None


@dataclass(frozen=True)
class PoseLandmark:
    x: float
    y: float
    confidence: float | None


@dataclass(frozen=True)
class PoseFrame:
    """Anatomical landmarks in source BGR frame pixels, x right and y down."""

    width: int
    height: int
    landmarks: dict[str, PoseLandmark]
    capabilities: tuple[str, ...]
    engine: str
    device: str
    confidence_kind: Literal["visibility", "keypoint_score"]
    person_detected: bool
    person_confidence: float | None = None
    keypoint_threshold: float = VISIBILITY_THRESHOLD
    frame_id: int | None = None
    timestamp: float | None = None
    subject_id: int | None = None
    timings_ms: dict[str, float] = field(default_factory=dict)

    def is_reliable(self, name):
        point = self.landmarks.get(name)
        return point is not None and point.confidence is not None and point.confidence >= self.keypoint_threshold

    @property
    def tracking_valid(self):
        return self.person_detected and any(
            all(self.is_reliable(f"{side}_{joint}") for joint in REQUIRED_JOINTS)
            for side in ("left", "right")
        )

    @property
    def continuity_key(self):
        return self.engine, self.device, self.subject_id, self.width, self.height

    def exercise_landmarks(self, *, presentation=False):
        """Adapt to the existing validator's visibility input without equating scores."""
        result = {}
        for name in EXERCISE_JOINTS + (FOOT_JOINTS if presentation else ()):
            point = self.landmarks.get(name)
            if point is None:
                continue
            if self.confidence_kind == "keypoint_score":
                if not self.is_reliable(name) or (presentation and point.confidence < YOLO_VISUAL_SCORE):
                    continue
                # A YOLO score has already passed its separate gate. The legacy
                # visibility slot now carries eligibility, not the model score.
                visibility = 1.0
            else:
                visibility = point.confidence
            result[name] = {"x": point.x, "y": point.y, "visibility": visibility}
        return result

    def overlay_landmarks(self, *, feet=False):
        return {name: {"x": int(self.landmarks[name].x), "y": int(self.landmarks[name].y)}
                for name in EXERCISE_JOINTS + (FOOT_JOINTS if feet else ()) if self.is_reliable(name)}


class PoseEngine(Protocol):
    def process(self, frame, *, frame_id=None, timestamp=None) -> PoseFrame: ...
    def reset(self) -> None: ...
    def close(self) -> None: ...


class MediaPipeEngine:
    name = "mediapipe"
    device = "cpu"

    def __init__(self, detector):
        self.detector = detector

    def process(self, frame, *, frame_id=None, timestamp=None):
        height, width = frame.shape[:2]
        _, data = self.detector.detect_pose(frame, draw=False)
        original = pose_data_to_landmarks(data)
        landmarks = {}
        for name, point in original.items():
            visibility = point.get("visibility")
            landmarks[name] = PoseLandmark(
                point["x"], point["y"], visibility if is_valid_number(visibility) else None)
        return PoseFrame(
            width, height, landmarks, tuple(getattr(self.detector, "landmark_names", original)),
            "mediapipe", "cpu", "visibility", bool(data.get("pose_detected")),
            frame_id=frame_id, timestamp=timestamp, timings_ms=data.get("timings_ms", {}),
        )

    def reset(self):
        # Preserve the existing MediaPipe graph; reset clears the exercise state.
        pass

    def close(self):
        self.detector.close()


def selected_pose_config(engine=None):
    if engine == "mediapipe":
        return PoseConfig()
    config = PoseConfig.from_environment()
    if engine == "yolo" and config.engine != "yolo":
        raise PoseEngineUnavailable("YOLO is not enabled on this backend. Select MediaPipe.")
    return config


def available_pose_engines():
    options = [{"id": "mediapipe", "label": "MediaPipe CPU — stable"}]
    try:
        config = selected_pose_config()
        if config.engine == "yolo":
            from yolo_pose import validate_config
            if config.fallback not in ("none", "cpu", "mediapipe"):
                raise PoseEngineUnavailable("KINETICEYE_POSE_FALLBACK must be none, cpu or mediapipe.")
            validate_config(config)
            options.append({"id": "yolo", "device": config.device,
                            "label": f"YOLO26n-Pose {config.device} {config.image_size} — experimental"})
    except PoseEngineUnavailable as error:
        return {"engines": options, "unavailable": str(error)}
    return {"engines": options}


def measurement_config(engine, capture=None):
    settings = [engine.name, engine.device, capture]
    if engine.name == "yolo":
        config = engine.config
        settings.extend((config.image_size, config.person_confidence, config.keypoint_confidence,
                         config.half, engine.checkpoint, YOLO_VISUAL_SCORE))
    return hashlib.sha256(json.dumps(settings, separators=(",", ":")).encode()).hexdigest()[:24]


def create_pose_engine(mediapipe_factory, config=None) -> PoseEngine:
    config = config or PoseConfig.from_environment()
    if config.engine == "yolo":
        if config.fallback not in ("none", "cpu", "mediapipe"):
            raise PoseEngineUnavailable("KINETICEYE_POSE_FALLBACK must be none, cpu or mediapipe.")
        from yolo_pose import YoloPoseEngine
        try:
            return YoloPoseEngine(config)
        except PoseEngineUnavailable as error:
            if config.fallback == "cpu" and config.device in ("cuda", "mps"):
                logger.warning("Using configured YOLO CPU fallback: %s", error)
                return YoloPoseEngine(replace(config, device="cpu", half=False))
            if config.fallback != "mediapipe":
                raise
            logger.warning("Using configured MediaPipe fallback: %s", error)
    elif config.engine != "mediapipe":
        raise PoseEngineUnavailable("KINETICEYE_POSE_ENGINE must be mediapipe or yolo.")
    try:
        return MediaPipeEngine(mediapipe_factory(
            static_image_mode=False, model_complexity=1, smooth_landmarks=True,
            min_detection_confidence=.5, min_tracking_confidence=.5, include_all_landmarks=True,
        ))
    except (Person1DetectorError, ImportError) as error:
        raise PoseEngineUnavailable("MediaPipe is unavailable in this environment.") from error
