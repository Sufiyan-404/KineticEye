"""WebSocket live JPEG pose analysis; with an independent detector and counter per connection."""
import asyncio
import json
import logging
from time import monotonic, perf_counter
from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from fastapi.concurrency import run_in_threadpool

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

class Session:
    def __init__(self, exercise="pushup"):
        from pose_adapter import create_person1_detector
        self.tracker = WorkoutAnalysis(exercise)
        self.last_snapshot_at = None
        self.frame_index = 0
        self.frame_size = None
        self.debug_timing = False
        self.detector = create_person1_detector(static_image_mode=False, model_complexity=1,
            smooth_landmarks=True, min_detection_confidence=0.5, min_tracking_confidence=0.5)

    def process(self, data):
        import cv2
        import numpy as np
        from pose_adapter import pose_data_to_landmarks
        received_at = monotonic()
        processing_started = perf_counter() if self.debug_timing else None
        dimensions = jpeg_size(data)
        if dimensions is None:
            raise ValueError('Could not decode camera frame')
        if dimensions[0] > 1280 or dimensions[1] > 720:
            raise ValueError('Frame resolution too large')
        frame = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_COLOR)
        if frame is None:
            raise ValueError('Could not decode camera frame')
        h, w = frame.shape[:2]
        if w > 1280 or h > 720:
            raise ValueError('Frame resolution too large')
        if self.frame_size is not None and self.frame_size != (w, h):
            self.tracker.interrupt()
        self.frame_size = (w, h)
        inference_started = perf_counter()
        _, pose_data = self.detector.detect_pose(frame, draw=False)
        inference_ended = perf_counter()
        logger.debug("Live MediaPipe detector call %.1f ms", (inference_ended - inference_started) * 1000)
        landmarks = pose_data_to_landmarks(pose_data)
        started = perf_counter()
        angles, analysis, posture, readiness, segment = self.tracker.update(
            landmarks, received_at, self.frame_index, (w, h))
        self.frame_index += 1
        logger.debug("Live %s validation and angles %.3f ms", self.tracker.exercise, (perf_counter() - started) * 1000)
        phase = analysis["movement_phase"]
        points = {}
        for name, xy in pose_data.get('landmarks', {}).items():
            visibility = pose_data.get('visibility', {}).get(name)
            if xy is not None and visibility is not None and visibility >= 0.5:
                points[name] = {'x': int(xy[0]), 'y': int(xy[1])}
        reply = {'type': 'analysis', 'width': w, 'height': h, 'detected': bool(pose_data.get('pose_detected')),
                'exercise': self.tracker.exercise,
                'repetitions': self.tracker.counter.count, 'phase': str(phase),
                'posture_status': posture, 'readiness': readiness,
                'measurement_confidence': frame_confidence(self.tracker.exercise, self.tracker.tracker.side,
                                                           landmarks, posture, readiness, phase),
                'visual_feedback': visual_feedback(self.tracker, angles, analysis, posture, readiness),
                'reference_phase': reference_phase(self.tracker, landmarks, phase, posture, readiness),
                'form_observations': analysis['feedback'] if posture == 'valid_with_observations' else [],
                'angles': {k: round(float(v), 1) if v is not None else None for k,v in angles.items()},
                'landmarks': points}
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
        self.frame_size = None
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
        session = await run_in_threadpool(Session, exercise)
        session.debug_timing = websocket.query_params.get("timing") == "1"
        logger.debug("Live session initialization %.1f ms", (perf_counter() - initialization_started) * 1000)
        await websocket.send_json({'type': 'ready', 'repetitions': 0})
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
                    session.tracker.series.interrupt()
                    await websocket.send_json({'type':'error','message':'Frame too large', **metadata})
                    continue
                try:
                    result = await run_in_threadpool(session.process, data)
                    await websocket.send_json({**result, **metadata})
                except WebSocketDisconnect:
                    raise
                except ValueError as exc:
                    session.tracker.series.interrupt()
                    await websocket.send_json({'type':'error','message':str(exc), **metadata})
                except Exception:
                    session.tracker.series.interrupt()
                    logger.exception('Live frame processing error')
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
