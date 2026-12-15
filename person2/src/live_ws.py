"""WebSocket live JPEG pose analysis; with an independent detector and counter per connection."""
import asyncio
import json
import logging
from time import monotonic, perf_counter
from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from fastapi.concurrency import run_in_threadpool

from pose_engine import PoseEngineUnavailable, create_pose_engine, measurement_config, selected_pose_config
from measurement_quality import frame_confidence
from live_visual_feedback import reference_phase, visual_feedback
from workout_telemetry import EXERCISES, WorkoutAnalysis

logger = logging.getLogger('kineticeye.live')
router = APIRouter()
MAX_BYTES = 2 * 1024 * 1024
IDLE_SECONDS = 30


def jpeg_size(data):
    """Read the encoded dimensions before allocating a decoded image."""
    if not data.startswith(b"\xff\xd8"):
        return None
    offset = 2
    while offset < len(data) and data[offset] == 255:
        while offset < len(data) and data[offset] == 255:
            offset += 1
        if offset + 3 > len(data):
            return None
        marker = data[offset]
        if marker in (0xDA, 0xD9):  # Scan or end before a frame header.
            return None
        length = int.from_bytes(data[offset + 1:offset + 3], "big")
        if length < 2 or offset + 1 + length > len(data):
            return None
        if marker in (0xC0, 0xC1, 0xC2):  # Baseline, extended and progressive.
            if length < 8:
                return None
            height = int.from_bytes(data[offset + 4:offset + 6], "big")
            width = int.from_bytes(data[offset + 6:offset + 8], "big")
            return (width, height) if width and height else None
        offset += length + 1
    return None


class CameraFrameError(ValueError):
    """Only these fixed validation messages may be returned to the client."""


class Session:
    def __init__(self, exercise="pushup", engine=None):
        from pose_adapter import create_person1_detector
        config = selected_pose_config(engine)
        self.detector = create_pose_engine(create_person1_detector, config)
        try:
            self.tracker = WorkoutAnalysis(exercise, self.detector.name, self.detector.device,
                                           measurement_config(self.detector, "live-v1"))
        except Exception:
            try:
                self.detector.close()
            except Exception:
                logger.warning("Detector cleanup failed during live initialization")
            raise
        self.last_snapshot_at = None
        self.frame_index = 0
        self.continuity_key = None
        self.debug_timing = False

    def process(self, data):
        import cv2
        import numpy as np
        received_at = monotonic()
        processing_started = perf_counter() if self.debug_timing else None
        dimensions = jpeg_size(data)
        if dimensions is None:
            raise CameraFrameError('Could not decode camera frame')
        if dimensions[0] > 1280 or dimensions[1] > 720:
            raise CameraFrameError('Frame resolution too large')
        frame = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_COLOR)
        if frame is None:
            raise CameraFrameError('Could not decode camera frame')
        h, w = frame.shape[:2]
        if w > 1280 or h > 720:
            raise CameraFrameError('Frame resolution too large')
        inference_started = perf_counter()
        pose = self.detector.process(frame, frame_id=self.frame_index, timestamp=received_at)
        inference_ended = perf_counter()
        if (pose.engine, pose.device) != (self.tracker.pose_engine, self.tracker.pose_device):
            raise PoseEngineUnavailable("Pose engine changed. Start a new workout.")
        if self.continuity_key is not None and self.continuity_key != pose.continuity_key:
            self.tracker.interrupt()
        self.continuity_key = pose.continuity_key
        logger.debug("Live %s detector call %.1f ms", pose.engine, (inference_ended - inference_started) * 1000)
        landmarks = pose.exercise_landmarks()
        presentation = pose.exercise_landmarks(presentation=True)
        started = perf_counter()
        angles, analysis, posture, readiness, segment = self.tracker.update(
            landmarks, received_at, self.frame_index, (w, h), presentation_landmarks=presentation)
        self.frame_index += 1
        logger.debug("Live %s validation and angles %.3f ms", self.tracker.exercise, (perf_counter() - started) * 1000)
        phase = analysis["movement_phase"]
        reply = {'type': 'analysis', 'width': w, 'height': h, 'detected': pose.person_detected,
                'exercise': self.tracker.exercise, 'pose_engine': pose.engine, 'pose_device': pose.device,
                'pose_confidence_kind': pose.confidence_kind,
                'repetitions': self.tracker.counter.count, 'phase': str(phase),
                'posture_status': posture, 'readiness': readiness,
                'measurement_confidence': frame_confidence(self.tracker.exercise, self.tracker.tracker.side,
                                                           presentation, posture, readiness, phase),
                'visual_feedback': visual_feedback(self.tracker, angles, analysis, posture, readiness),
                'reference_phase': reference_phase(self.tracker, presentation, phase, posture, readiness),
                'form_observations': analysis['feedback'] if posture == 'valid_with_observations' else [],
                'angles': {k: round(float(v), 1) if v is not None else None for k,v in angles.items()},
                'landmarks': pose.overlay_landmarks(feet=self.tracker.exercise == 'squat' and pose.engine == 'mediapipe')}
        if segment is not None or self.last_snapshot_at is None or received_at - self.last_snapshot_at >= 1:
            self.last_snapshot_at = received_at
            reply["workout"] = self.tracker.snapshot(recent=5, include_angles=False)
        if processing_started is not None:
            reply["server_timing_ms"] = {
                "inference": round((inference_ended - inference_started) * 1000, 2),
                "processing": round((perf_counter() - processing_started) * 1000, 2),
            }
        return reply

    def reset(self):
        self.tracker.reset()
        self.frame_index = 0
        self.continuity_key = None
        self.detector.reset()
        self.last_snapshot_at = None

    def close(self):
        self.detector.close()

@router.websocket('/ws/live')
async def live(websocket: WebSocket):
    origin = websocket.headers.get('origin', '')
    allowed = getattr(websocket.app.state, 'live_allowed_origins', ())
    if origin not in allowed:
        await websocket.close(code=1008, reason='Origin not permitted')
        return
    state = websocket.app.state
    exercise = websocket.query_params.get("exercise", "pushup")
    engine = websocket.query_params.get("engine")
    if engine not in (None, "mediapipe", "yolo"):
        await websocket.accept()
        await websocket.send_json({"type": "error", "message": "Select an available pose engine."})
        await websocket.close(code=1008)
        return
    if exercise not in EXERCISES:
        await websocket.accept()
        await websocket.send_json({"type": "error", "message": "Select pushup or squat."})
        await websocket.close(code=1008)
        return
    if state.active_live_sessions >= state.max_live_sessions:
        await websocket.accept()
        await websocket.close(code=1013, reason="Live tracking is busy. Try again shortly.")
        return
    state.active_live_sessions += 1
    session = None
    try:
        await websocket.accept()
        initialization_started = perf_counter()
        session = await run_in_threadpool(Session, exercise, engine)
        session.debug_timing = websocket.query_params.get("timing") == "1"
        logger.debug("Live session initialization %.1f ms", (perf_counter() - initialization_started) * 1000)
        await websocket.send_json({'type': 'ready', 'repetitions': 0, 'supports_finish': True,
                                   'pose_engine': session.tracker.pose_engine, 'pose_device': session.tracker.pose_device})
        frame_id = None
        last_tagged_id = 0
        while True:
            message = await asyncio.wait_for(websocket.receive(), timeout=IDLE_SECONDS)
            if message['type'] == 'websocket.disconnect':
                break
            data = message.get('bytes')
            if data is not None:
                metadata = {} if frame_id is None else {"frame_id": frame_id}
                identifier, frame_id = frame_id, None
                if identifier is not None:
                    if identifier <= last_tagged_id:
                        await websocket.send_json({'type':'error', 'message':'Frame ID must increase', **metadata})
                        continue
                    last_tagged_id = identifier
                if len(data) > MAX_BYTES:
                    session.tracker.interrupt()
                    await websocket.send_json({'type':'error','message':'Frame too large', **metadata})
                    continue
                try:
                    result = await run_in_threadpool(session.process, data)
                    await websocket.send_json({**result, **metadata})
                except WebSocketDisconnect:
                    raise
                except PoseEngineUnavailable as exc:
                    await websocket.send_json({'type': 'error', 'message': str(exc), 'fatal': True, **metadata})
                    break
                except CameraFrameError as exc:
                    session.tracker.interrupt()
                    await websocket.send_json({'type':'error','message':str(exc), **metadata})
                except Exception:
                    session.tracker.interrupt()
                    logger.warning('Live frame processing error')
                    await websocket.send_json({'type':'error','message':'Frame processing failed', **metadata})
            elif message.get('text'):
                try:
                    command = json.loads(message['text'])
                except (ValueError, TypeError):
                    continue
                if not isinstance(command, dict):
                    continue
                if command.get('type') == 'frame':
                    identifier = command.get('id')
                    if type(identifier) is int and 0 < identifier <= 2**53 - 1:
                        frame_id = identifier
                elif command.get('type') == 'reset':
                    frame_id = None
                    last_tagged_id = 0
                    session.reset()
                    await websocket.send_json({'type':'reset','repetitions':0})
                elif command.get('type') == 'finish':
                    await websocket.send_json({'type': 'finished', 'workout': session.tracker.snapshot()})
                    break
    except PoseEngineUnavailable as exc:
        await websocket.send_json({'type': 'error', 'message': str(exc), 'fatal': True})
    except (WebSocketDisconnect, TimeoutError):
        pass
    except Exception:
        logger.exception('Live websocket session failed')
        try:
            await websocket.send_json({'type':'error','message':'Could not start tracking engine'})
        except Exception:
            pass
    finally:
        try:
            if session is not None:
                await run_in_threadpool(session.close)
        except Exception:
            logger.exception("Live detector cleanup failed")
        finally:
            state.active_live_sessions -= 1
        try:
            await websocket.close()
        except Exception:
            pass
