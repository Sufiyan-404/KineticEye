# KineticEye API

FastAPI serves the HTTP endpoints and the WebSocket. Use `/docs` for the generated HTTP documentation. The frontend reads `VITE_API_BASE_URL` at build time and derives the live WebSocket URL from the same setting.

| Method | Route | Contract |
|---|---|---|
| GET | `/health` | Returns `{"status":"healthy"}`. Pose initialization occurs separately on first use. |
| POST | `/analyze-video` | Multipart MP4 in the `file` field. An optional `X-Analysis-ID` header accepts a randomly generated lowercase UUID. The POST returns the final result. |
| GET | `/analysis-progress/{analysis_id}` | With the corresponding ID, returns `{"stage":"preparing"}` or `{"stage":"analyzing","frames_decoded":30,"estimated_frames":240}`. Frame totals are approximate and can be null. An inactive ID returns 404. |
| POST | `/coaching` | JSON with the analysis-issued `token` and `experience` set to `beginner` or `regular`. Responds with `source`, `summary` and `cues`. |
| WebSocket | `/ws/live` | Requires a configured browser Origin and accepts one JPEG binary message at a time after `ready`. |

## Recorded result

```json
{
  "frames_processed": 180,
  "frames_with_person": 171,
  "repetitions": 5,
  "analysis_status": "calibration_pending",
  "form_feedback": {
    "summary": ["Example rule observation."],
    "recommendations": [],
    "repetitions": [
      {
        "repetition_number": 1,
        "start_frame": 12,
        "end_frame": 45,
        "minimum_elbow_angle": 97.8,
        "depth_status": "Depth target not reached under the configured 90° rule",
        "observations": []
      }
    ],
    "calibration_note": "Rule-based prototype.",
    "coaching_signals": {
      "session": [],
      "reps": {"hip_angle": 0, "shoulder_angle": 0, "depth": 1}
    }
  },
  "coaching_token": "<32-character opaque token>",
  "hosted_coaching_enabled": false
}
```

Values are illustrative. `frames_processed` counts analyzed frames, while progress reports decoded frames. Full-frame mode analyzes every decoded frame. When the FPS cap is enabled, source frame indexes in feedback still refer to the original video. A counted rep requires side-view push-up posture, wrist-relative shoulder descent and return, and the provisional 155° top and 110° bottom thresholds with dwell. The 90° depth feedback rule measures a separate form target. Optional fields are omitted if form feedback is unavailable.

Progress and coaching tokens are scoped to the serving process. Use a fresh analysis ID for each POST. While that ID is active, a matching duplicate returns 409 and a competing video analysis returns 503. The snapshot disappears on completion or failure, so the POST response is authoritative. A coaching token expires after 15 minutes and can be evicted earlier by the 64-entry cache or a server restart. In a hosted configuration, one provider selection per workout is attempted, with one bounded retry on a pre-response connection error or HTTP 429. Other experience selections can still receive built-in cues.

Error body format is `{"error":{"code":"...","message":"..."}}`. Common responses are 400 for an empty upload, 413 for an oversized upload, 415 for an unsupported extension, 422 for unreadable video, invalid input or frame limits, 503 for a busy or unavailable analysis engine, and 504 for a cooperative analysis deadline. A lost client connection does not guarantee immediate cancellation of server work.

## Live messages

Select a bodyweight squat with `?exercise=squat` on `/ws/live` or `POST /analyze-video`. The default remains push-up. Live responses include exercise-specific phases and periodic `workout` telemetry. Recorded telemetry is nested under `form_feedback.workout`. The recorded panel requires its exercise to match the selection before showing results. [Schema and calibration](WORKOUT_TELEMETRY.md)

Live analysis adds `visual_feedback` with the anatomical `side` and a map of available measurement ratings. Each rating has `level` (`within`, `moderate`, or `significant`) and an explanatory `text`. An omitted rating is unrated. This metadata shares the existing frame ID. [Visual and voice coaching](LIVE_COACHING.md)

- Server `ready` includes `repetitions: 0` and `supports_finish: true`. Without this capability the client stops the camera before sending frames. Restart both services on the same revision and reload the browser. The client sends JPEGs under 2 MiB and at most 1280×720.
- Server `analysis` includes `repetitions`, `phase`, three nullable angles, `width`, `height`, `detected` and visible pixel `landmarks`.
- An optional client `{"type":"frame","id":1}` message immediately before a JPEG associates that positive safe-integer ID with the next frame. Its analysis or frame error echoes `frame_id`. Existing JPEG-only clients can continue to omit metadata.
- `posture_status` is one of `valid`, `valid_with_observations`, `incorrect_posture`, `insufficient_tracking` or `ambiguous`. `readiness` explains whether the counter is `positioning`, `ready`, `active`, `paused` or `tracking_lost`. `form_observations` supplies rule-based guidance for valid posture with a form deviation. `phase` reports the raw elbow-angle phase.
- `reference_phase` is optional coaching metadata on a fresh, confidently tracked side view. Values are `start`, `lowering`, `bottom`, `rising`, or null. This does not change the analyzer's phase or repetition rules.
- Client `{"type":"reset"}` clears the counter and the server replies with `{"type":"reset","repetitions":0}`.
- Client `{"type":"finish"}` requests the final telemetry snapshot. The server completes any earlier queued frame, sends `{"type":"finished","workout":{…}}`, and closes the socket. This does not send another JPEG or run inference. A session without analyzed frames returns a null analyzed duration.
- Final live and recorded workout telemetry can include optional `angle_series` v1. Periodic live snapshots omit it. Samples use actual elapsed timestamps with joint values and gap flags. [Angle capture limits](GHOST_TRAINER.md)
- Errors arrive as `{"type":"error","message":"..."}`. A busy server can close with code 1013. Each connection has a fresh counter.
- Invalid posture, unavailable required joints, a side switch, a discontinuity in tracked geometry, or a gap over 1.5 seconds clears the incomplete cycle and preserves completed reps. Connection idle timeout is 30 seconds.

## The Eye

- `GET /eye/status` returns `hostedAvailable` and, when configured, `provider` (`gemini` or `groq`) without keys or account details.
- `POST /eye/coach` accepts `mode` (`report` or `chat`), an exercise, a bounded optional telemetry v1 context, and optional `hostedConsent` (default false) plus `hostedProvider`. Gemini requires matching provider consent. Chat requires a question and accepts up to two preceding questions. Reports do not accept questions. Unrecognized request fields return 422. Bodies over 24,000 bytes return 413.
- Responses contain a summary, positives, observations, recommendations, optional next focus and comparison, measurement limitations, and vetted references. `source` is `rule_based` or `hosted_ai`. The latter indicates model-selected cues. Configured hosted requests may return `hostedStatus` as `assisted`, `consent_required`, `unavailable`, `quota_exhausted` or `busy`. The app renders measured facts in either case. [Configuration, limits, and validation](THE_EYE.md)

## Tracking diagnostics and confidence

- Live `measurement_confidence` describes whether a frame is reliable, provisional, missing landmarks, low-confidence, unsupported, or an incomplete cycle. The repetition counter continues to use the existing posture and readiness fields.
- Optional WebSocket query `timing=1` returns `server_timing_ms` with inference and total processing time. Standard production requests omit it.
- Finalized telemetry may add `tracking.eligible_coverage`, `movement_quality` and `bilateral_status`. New angle-series metadata counts evicted samples and flags truncated markers. Older stored records remain readable. [Measurement definitions and benchmark](MEASUREMENT_RELIABILITY.md)

## Audit transport guards

Recorded uploads enforce the configured per-file limit and an aggregate body allowance for multipart overhead before parsing finishes, including when Content-Length is unavailable. Live WebSocket JPEG dimensions are checked before decoding. Tagged frame IDs must increase within a session and restart after reset. Legacy untagged frames remain supported.

## Optional local pose engines

`GET /pose-engines` lists MediaPipe and any configured experimental YOLO profile passing local prerequisites. Both `POST /analyze-video` and `/ws/live` accept the optional `engine=mediapipe|yolo` query parameter. The website defaults to MediaPipe. The WebSocket ready and analysis messages report actual `pose_engine` and `pose_device`. Recorded and finalized workout telemetry includes those fields and `pose_config` for comparison provenance. Initialization failure can return a safe 503 or a WebSocket error. On a fatal live engine failure the server ends the session without switching engines mid-workout. [Engine setup and measurements](YOLO_POSE.md)
