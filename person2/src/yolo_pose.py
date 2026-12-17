"""Optional local YOLO26n-Pose inference and per-session subject selection."""

import hashlib
from importlib.util import find_spec
import logging
from math import isfinite
import os
from threading import Lock
from time import perf_counter
from xml.etree import ElementTree

from pose_engine import MODEL_NAME, PoseEngineUnavailable, PoseFrame, PoseLandmark

COCO_LANDMARKS = (
    "nose", "left_eye", "right_eye", "left_ear", "right_ear", "left_shoulder",
    "right_shoulder", "left_elbow", "right_elbow", "left_wrist", "right_wrist",
    "left_hip", "right_hip", "left_knee", "right_knee", "left_ankle", "right_ankle",
)
WEIGHT_SHA256 = "eb3bb8268828aeaf515cec23a4bfafd793944a86fe9af94ba7823609c14522a9"
OPENVINO_DIRECTORY = "yolo26n-pose_openvino_model"
_models = {}
_models_lock = Lock()
logger = logging.getLogger("kineticeye.pose.yolo")


def validate_model_path(config):
    if config.image_size not in (320, 640) or not (
        0 < config.person_confidence <= 1 and 0 < config.keypoint_confidence <= 1
    ):
        raise PoseEngineUnavailable("YOLO requires image size 320 or 640 and confidence in (0, 1].")
    if config.device not in ("cpu", "cuda", "mps", "openvino"):
        raise PoseEngineUnavailable("YOLO device must be cpu, cuda, mps or openvino.")
    if config.half and config.device != "cuda":
        raise PoseEngineUnavailable("YOLO FP16 is supported only with the CUDA configuration.")
    if not 1 <= config.cpu_threads <= 32:
        raise PoseEngineUnavailable("YOLO CPU threads must be between 1 and 32.")
    path = config.model_path.expanduser().resolve()
    if config.device == "openvino":
        if not (path.name == OPENVINO_DIRECTORY and all(
            (path / file).is_file() for file in ("yolo26n-pose.xml", "yolo26n-pose.bin", "metadata.yaml")
        )):
            raise PoseEngineUnavailable("Export YOLO26n-Pose to OpenVINO and set KINETICEYE_YOLO_MODEL to its model directory.")
        try:
            with (path / "yolo26n-pose.xml").open("rb") as xml:
                parameter = next(element for _, element in ElementTree.iterparse(xml, events=("start",))
                                 if element.tag == "data" and "shape" in element.attrib)
            if parameter.attrib["shape"] != f"1,3,{config.image_size},{config.image_size}":
                raise PoseEngineUnavailable("OpenVINO export size does not match the configured YOLO input.")
        except (OSError, ElementTree.ParseError, StopIteration):
            raise PoseEngineUnavailable("Could not read the exported OpenVINO input shape.") from None
    elif path.name != MODEL_NAME or not path.is_file():
        raise PoseEngineUnavailable("Set KINETICEYE_YOLO_MODEL to a local official yolo26n-pose.pt file.")

    return path


def validate_config(config):
    path = validate_model_path(config)
    required = ["torch", "ultralytics"] + (["openvino"] if config.device == "openvino" else [])
    if any(find_spec(package) is None for package in required):
        raise PoseEngineUnavailable("Install the optional YOLO dependencies for the selected device.")
    try:
        if config.device in ("cuda", "mps"):
            import torch
            if config.device == "cuda" and (not torch.cuda.is_available() or torch.cuda.device_count() < 1):
                raise PoseEngineUnavailable("CUDA is unavailable. Select MediaPipe or configure CPU.")
            if config.half and torch.cuda.get_device_capability(0) < (5, 3):
                raise PoseEngineUnavailable("CUDA device 0 does not support the requested FP16 mode.")
            if config.device == "mps" and not torch.backends.mps.is_available():
                raise PoseEngineUnavailable("MPS is unavailable. Select MediaPipe or configure CPU.")
        if config.device == "openvino":
            import openvino
            if "CPU" not in openvino.Core().available_devices:
                raise PoseEngineUnavailable("OpenVINO CPU is unavailable.")
    except PoseEngineUnavailable:
        raise
    except (AttributeError, ImportError, OSError, RuntimeError) as error:
        raise PoseEngineUnavailable("The selected YOLO runtime is unavailable.") from error
    return path


def model_fingerprint(path):
    digest = hashlib.sha256()
    files = (path,) if path.is_file() else tuple(path / name for name in (
        "yolo26n-pose.xml", "yolo26n-pose.bin", "metadata.yaml"))
    for file in files:
        with file.open("rb") as data:
            for chunk in iter(lambda: data.read(1024 * 1024), b""):
                digest.update(chunk)
    return digest.hexdigest()


def _load_model(config):
    path = validate_model_path(config)
    key = (path, config.device, config.half, config.image_size, config.cpu_threads)
    with _models_lock:
        if key in _models:
            return _models[key]
        os.environ.setdefault("YOLO_OFFLINE", "true")
        os.environ.setdefault("YOLO_AUTOINSTALL", "false")
        if config.device == "openvino":
            os.environ.setdefault("OPENVINO_TELEMETRY_OPTOUT", "1")
        try:
            import torch
            from ultralytics import YOLO
            if config.device == "openvino":
                import openvino
        except (ImportError, OSError) as error:
            raise PoseEngineUnavailable("Install the optional YOLO dependencies for the selected device.") from error
        if config.device == "cuda" and (not torch.cuda.is_available() or torch.cuda.device_count() < 1):
            raise PoseEngineUnavailable("CUDA device 0 is unavailable. Check the NVIDIA driver and PyTorch CUDA build.")
        if config.half and torch.cuda.get_device_capability(0) < (5, 3):
            raise PoseEngineUnavailable("CUDA device 0 does not support the requested FP16 mode.")
        if config.device == "mps" and not torch.backends.mps.is_available():
            raise PoseEngineUnavailable("MPS is unavailable. Select CPU or use a supported macOS/PyTorch installation.")
        if config.device == "openvino" and "CPU" not in openvino.Core().available_devices:
            raise PoseEngineUnavailable("OpenVINO could not find its CPU inference device.")
        if config.device in ("cpu", "openvino"):
            torch.set_num_threads(config.cpu_threads)
        try:
            fingerprint = model_fingerprint(path)
            if config.device != "openvino" and fingerprint != WEIGHT_SHA256:
                raise ValueError("Unexpected checkpoint hash")
            model = YOLO(str(path), task="pose" if config.device == "openvino" else None)
            if model.task != "pose":
                raise ValueError("Unexpected model task")
        except Exception as error:
            raise PoseEngineUnavailable("The local YOLO26n-Pose model could not be loaded. Verify the file and package versions.") from error
        model.kineticeye_checkpoint = fingerprint
        _models[key] = (model, Lock())
        return _models[key]


def _iou(first, second):
    left, top = max(first[0], second[0]), max(first[1], second[1])
    right, bottom = min(first[2], second[2]), min(first[3], second[3])
    overlap = max(right - left, 0) * max(bottom - top, 0)
    return overlap / (_area(first) + _area(second) - overlap)


def _area(box):
    return (box[2] - box[0]) * (box[3] - box[1])


class YoloPoseEngine:
    name = "yolo"

    def __init__(self, config):
        self.config = config
        self._model, self._lock = _load_model(config)
        self.checkpoint = getattr(self._model, "kineticeye_checkpoint", None)
        self._prediction_device = {"cuda": "0", "openvino": "cpu"}.get(config.device, config.device)
        self.device = {"cuda": "cuda:0", "openvino": "openvino:cpu"}.get(config.device, config.device)
        self._subject_id = 0
        self.reset()

    def reset(self):
        self._box = None
        self._last_seen = None

    def close(self):
        # The model is process-owned. Release only this session's subject state.
        self.reset()

    def process(self, frame, *, frame_id=None, timestamp=None):
        height, width = frame.shape[:2]
        config = self.config
        try:
            with self._lock:
                result, = self._model.predict(
                    source=frame, device=self._prediction_device, imgsz=config.image_size, rect=False,
                    conf=config.person_confidence, quantize=16 if config.half else None, max_det=8, classes=[0],
                    verbose=False, save=False,
                )
        except Exception as error:
            logger.exception("YOLO inference failed on %s", self.device)
            raise PoseEngineUnavailable("YOLO26n-Pose inference failed on the selected device.") from error
        if tuple(result.orig_shape) != (height, width):
            raise PoseEngineUnavailable("YOLO returned landmarks for an unexpected source size.")

        started = perf_counter()
        boxes = result.boxes
        scores, bounds = (boxes.conf.cpu().tolist(), boxes.xyxy.cpu().tolist()) if boxes is not None else ([], [])
        chosen = self._select_person(bounds, scores, timestamp)
        landmarks = {}
        if chosen is not None and result.keypoints is not None:
            keypoints = result.keypoints
            coordinates = keypoints.xy[chosen].cpu().tolist()
            confidence = keypoints.conf
            confidence = [None] * len(coordinates) if confidence is None else confidence[chosen].cpu().tolist()
            # Ultralytics restores xy from the letterbox to original image pixels.
            for name, (x, y), score in zip(COCO_LANDMARKS, coordinates, confidence):
                if (isfinite(x) and isfinite(y) and 0 <= x < width and 0 <= y < height
                        and score is not None and isfinite(score) and 0 <= score <= 1
                        and (x != 0 or y != 0)):
                    landmarks[name] = PoseLandmark(x, y, score)
        timings = {key: value for key, value in (result.speed or {}).items() if value is not None}
        timings["mapping"] = (perf_counter() - started) * 1000
        return PoseFrame(
            width, height, landmarks, COCO_LANDMARKS, "yolo", self.device, "keypoint_score",
            chosen is not None, person_confidence=None if chosen is None else scores[chosen],
            keypoint_threshold=config.keypoint_confidence, frame_id=frame_id, timestamp=timestamp,
            subject_id=None if chosen is None else self._subject_id, timings_ms=timings,
        )

    def _select_person(self, bounds, scores, timestamp):
        if timestamp is not None and self._last_seen is not None and timestamp - self._last_seen > 1.5:
            self.reset()
        candidates = [index for index, (box, score) in enumerate(zip(bounds, scores))
                      if isfinite(score) and score >= self.config.person_confidence
                      and all(isfinite(value) for value in box)
                      and box[2] > box[0] and box[3] > box[1]]
        if not candidates:
            return None
        selected = None
        if self._box is not None:
            match = max(candidates, key=lambda index: _iou(self._box, bounds[index]))
            if _iou(self._box, bounds[match]) >= .25:
                selected = match
        if selected is None:
            selected = max(candidates, key=lambda index: _area(bounds[index]) * scores[index])
            self._subject_id += 1
        self._box, self._last_seen = bounds[selected], timestamp
        return selected
