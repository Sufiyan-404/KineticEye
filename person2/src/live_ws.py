"""WebSocket live JPEG pose analysis; with an independent detector and counter per connection."""
import asyncio
import json
import logging
from time import monotonic, perf_counter
from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from fastapi.concurrency import run_in_threadpool

logger = logging.getLogger('kineticeye.live')
router = APIRouter()
MAX_BYTES = 2 * 1024 * 1024
TRACKING_GAP_SECONDS = 1.5
IDLE_SECONDS = 30

class Session:
    def __init__(self):
        from pose_adapter import create_person1_detector
        from repetition_counter import RepetitionCounter
        self.detector = create_person1_detector(static_image_mode=False, model_complexity=1,
            smooth_landmarks=True, min_detection_confidence=0.5, min_tracking_confidence=0.5)
        self.counter = RepetitionCounter()
        self.side = "left"
        self.last_valid_frame = None

    def process(self, data):
        import cv2
        import numpy as np
        from pose_adapter import pose_data_to_landmarks
        from pushup_angle_demo import analyze_landmarks
        frame = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_COLOR)
        if frame is None:
            raise ValueError('Could not decode camera frame')
        h, w = frame.shape[:2]
        if w > 1280 or h > 720:
            raise ValueError('Frame resolution too large')
        inference_started = perf_counter()
        _, pose_data = self.detector.detect_pose(frame, draw=False)
        logger.debug("Live MediaPipe detector call %.1f ms", (perf_counter() - inference_started) * 1000)
        landmarks = pose_data_to_landmarks(pose_data)
        now = monotonic()
        if self.last_valid_frame is not None and now - self.last_valid_frame > TRACKING_GAP_SECONDS:
            self.counter.abandon_cycle()
            self.last_valid_frame = None
        angles, analysis, _ = analyze_landmarks(self.angle_input(landmarks, self.side))
        if angles["elbow_angle"] is None:
            other = "right" if self.side == "left" else "left"
            alternate, alternate_analysis, _ = analyze_landmarks(self.angle_input(landmarks, other))
            if alternate["elbow_angle"] is not None:
                self.counter.abandon_cycle()
                self.side = other
                angles, analysis = alternate, alternate_analysis
        if angles["elbow_angle"] is not None:
            self.last_valid_frame = now
        phase = analysis["movement_phase"]
        self.counter.update(phase)
        points = {}
        for name, xy in pose_data.get('landmarks', {}).items():
            visibility = pose_data.get('visibility', {}).get(name)
            if xy is not None and visibility is not None and visibility >= 0.5:
                points[name] = {'x': int(xy[0]), 'y': int(xy[1])}
        return {'type': 'analysis', 'width': w, 'height': h, 'detected': bool(pose_data.get('pose_detected')),
                'repetitions': self.counter.count, 'phase': str(phase),
                'angles': {k: round(float(v), 1) if v is not None else None for k,v in angles.items()},
                'landmarks': points}

    @staticmethod
    def angle_input(landmarks, side):
        # Reuse the existing side-specific angle math with the selected chain.
        if side == "left":
            return landmarks
        return {"left_" + name[6:]: point for name, point in landmarks.items()
                if name.startswith("right_")}

    def reset(self):
        self.counter.reset()
        self.side = "left"
        self.last_valid_frame = None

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
    if state.active_live_sessions >= state.max_live_sessions:
        await websocket.accept()
        await websocket.close(code=1013, reason="Live tracking is busy. Try again shortly.")
        return
    state.active_live_sessions += 1
    session = None
    try:
        await websocket.accept()
        initialization_started = perf_counter()
        session = await run_in_threadpool(Session)
        logger.debug("Live session initialization %.1f ms", (perf_counter() - initialization_started) * 1000)
        await websocket.send_json({'type': 'ready', 'repetitions': 0})
        while True:
            message = await asyncio.wait_for(websocket.receive(), timeout=IDLE_SECONDS)
            if message['type'] == 'websocket.disconnect':
                break
            data = message.get('bytes')
            if data is not None:
                if len(data) > MAX_BYTES:
                    await websocket.send_json({'type':'error','message':'Frame too large'})
                    continue
                try:
                    result = await run_in_threadpool(session.process, data)
                    await websocket.send_json(result)
                except ValueError as exc:
                    await websocket.send_json({'type':'error','message':str(exc)})
                except Exception:
                    logger.exception('Live frame processing error')
                    await websocket.send_json({'type':'error','message':'Frame processing failed'})
            elif message.get('text'):
                try:
                    command = json.loads(message['text'])
                except (ValueError, TypeError):
                    continue
                if isinstance(command, dict) and command.get('type') == 'reset':
                    session.reset()
                    await websocket.send_json({'type':'reset','repetitions':0})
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
