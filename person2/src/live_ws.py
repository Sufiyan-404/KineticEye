"""WebSocket live JPEG pose analysis; prototype for trusted localhost only."""
import json
import logging
from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from fastapi.concurrency import run_in_threadpool

logger = logging.getLogger('kineticeye.live')
router = APIRouter()
MAX_BYTES = 2 * 1024 * 1024

class Session:
    def __init__(self):
        from pose_adapter import create_person1_detector
        from repetition_counter import RepetitionCounter
        self.detector = create_person1_detector(static_image_mode=False, model_complexity=1,
            smooth_landmarks=True, min_detection_confidence=0.5, min_tracking_confidence=0.5)
        self.counter = RepetitionCounter()
        self.frame_number = 0

    def process(self, data):
        import cv2
        import numpy as np
        from pose_adapter import pose_data_to_landmarks
        from pushup_angle_demo import analyze_landmarks
        from feature_extractor import extract_features
        frame = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_COLOR)
        if frame is None:
            raise ValueError('Could not decode camera frame')
        h, w = frame.shape[:2]
        if w > 1280 or h > 720:
            raise ValueError('Frame resolution too large')
        _, pose_data = self.detector.detect_pose(frame, draw=False)
        landmarks = pose_data_to_landmarks(pose_data)
        angles, analysis, _ = analyze_landmarks(landmarks)  # input coordinates are already pixels
        row = extract_features(elbow_angle=angles['elbow_angle'], shoulder_angle=angles['shoulder_angle'],
            hip_angle=angles['hip_angle'], analysis=analysis, frame_number=self.frame_number)
        phase = row.get('rule_movement_phase') or 'UNKNOWN'
        self.counter.update(phase)
        self.frame_number += 1
        points = {}
        for name, xy in pose_data.get('landmarks', {}).items():
            visibility = pose_data.get('visibility', {}).get(name)
            if xy is not None and visibility is not None and visibility >= 0.5:
                points[name] = {'x': int(xy[0]), 'y': int(xy[1])}
        return {'type': 'analysis', 'width': w, 'height': h, 'detected': bool(pose_data.get('pose_detected')),
                'repetitions': self.counter.count, 'phase': str(phase),
                'angles': {k: round(float(v), 1) if v is not None else None for k,v in angles.items()},
                'landmarks': points}

    def close(self):
        self.detector.close()

@router.websocket('/ws/live')
async def live(websocket: WebSocket):
    origin = websocket.headers.get('origin', '')
    allowed = getattr(websocket.app.state, 'live_allowed_origins', ())
    if origin not in allowed:
        await websocket.close(code=1008, reason='Origin not permitted')
        return
    await websocket.accept()
    session = None
    try:
        session = await run_in_threadpool(Session)
        await websocket.send_json({'type': 'ready', 'repetitions': 0})
        while True:
            message = await websocket.receive()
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
                    session.counter.reset()
                    await websocket.send_json({'type':'reset','repetitions':0})
    except WebSocketDisconnect:
        pass
    except Exception:
        logger.exception('Live websocket session failed')
        try:
            await websocket.send_json({'type':'error','message':'Could not start tracking engine'})
        except Exception:
            pass
    finally:
        if session is not None:
            await run_in_threadpool(session.close)
        try:
            await websocket.close()
        except Exception:
            pass
