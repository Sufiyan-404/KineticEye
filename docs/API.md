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

Values are illustrative. `frames_processed` counts analyzed frames, while progress reports decoded frames. Full-frame mode analyzes every decoded frame. When the FPS cap is enabled, source frame indexes in feedback still refer to the original video. A counted rep crosses the provisional 155° top and 110° bottom thresholds. The 90° depth feedback rule measures a separate form target. Optional fields are omitted if form feedback is unavailable.

Progress and coaching tokens are scoped to the serving process. Use a fresh analysis ID for each POST. While that ID is active, a matching duplicate returns 409 and a competing video analysis returns 503. The snapshot disappears on completion or failure, so the POST response is authoritative. A coaching token expires after 15 minutes and can be evicted earlier by the 64-entry cache or a server restart. In a hosted configuration, one provider selection per workout is attempted, with one bounded retry on a pre-response connection error or HTTP 429. Other experience selections can still receive built-in cues.

Error body format is `{"error":{"code":"...","message":"..."}}`. Common responses are 400 for an empty upload, 413 for an oversized upload, 415 for an unsupported extension, 422 for unreadable video, invalid input or frame limits, 503 for a busy or unavailable analysis engine, and 504 for a cooperative analysis deadline. A lost client connection does not guarantee immediate cancellation of server work.

## Live messages

- Server `ready` includes `repetitions: 0`. The client sends JPEGs under 2 MiB and at most 1280×720.
- Server `analysis` includes `repetitions`, `phase`, three nullable angles, `width`, `height`, `detected` and visible pixel `landmarks`.
- Client `{"type":"reset"}` clears the counter and the server replies with `{"type":"reset","repetitions":0}`.
- Errors arrive as `{"type":"error","message":"..."}`. A busy server can close with code 1013. Each connection has a fresh counter.
- For a new rep, the same usable arm chain must supply top, bottom and top. Switching the measured side or a tracking gap over 1.5 seconds clears the incomplete cycle. Connection idle timeout is 30 seconds.
