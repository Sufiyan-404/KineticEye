# KineticEye Phase 2 audit and verification

## Baseline and priorities

The baseline was `KineticEye-main(2).zip`, SHA-256
`f22d2a08ac03e9b1aac28b8d415383a0ba94053c45a6194ec055789c9b47a2ea`.
The ZIP contained no Git metadata. The local backup commit `eb2d42b` represents the extracted files.
The original upload was kept as the rollback copy. On Python 3.12.16, the baseline passed 364 tests.
The Vite production build and TypeScript check also passed with Node 24.22.3.

| Priority | Work | Verification |
|---|---|---|
| 1 | Restore live counts for either visible side and bound incomplete cycles | Reproduced the left/right discrepancy through the baseline WebSocket, then tested the corrected path, isolation, reset and tracking loss. |
| 2 | Profile the upload path, reduce pose work where validated, and show progress | Measured identical inputs before and after. Default retains every frame. Faster settings are explicit and require validation on representative recordings. |
| 3 | Add optional coaching grounded in the verified workout report | Added a rule-based and hosted flow, strict model selection schema, mocked transport and failure tests. |
| 4 | Add account-owned comparison and progress summaries after authentication and data ownership are defined | The current account and history screens are demos. The Phase 2 implementation uses the chosen experience level and one workout. |
| 5 | Run local checks, then verify staging on the user's actual plan and recordings | Local checks are recorded below. The Render instructions lead to a separate staging deployment. |

## Repository map

| Path | Responsibility and audit finding |
|---|---|
| `Dockerfile`, `.dockerignore`, `.gitignore` | Python 3.12.10 Docker runtime, one Uvicorn worker and WebSocket limits. Docker ignores MP4, MOV and AVI files recursively regardless of case. Uploads accept MP4 only. Keep all private media outside the checkout, including renamed files and archives. |
| `requirements.txt` | Runtime pins for FastAPI, Pydantic, Uvicorn, WebSockets, multipart, MediaPipe, OpenCV Contrib, NumPy, protobuf, JAX and JAXlib. Pandas remains bundled from the baseline, though the current feature CSV uses Python's standard `csv` module. HTTPX is explicit for the optional provider. pytest is a verification dependency. |
| `person1/src/pose_detector.py`, `pose_demo.py` | Reusable class-based MediaPipe detector and standalone camera CLI. The detector converts BGR to RGB and scales normalized coordinates to pixels. |
| `person2/src/pose_adapter.py`, `pose_detector.py` | The adapter imports Person 1's detector privately and reshapes its output. Person 2's other detector is the legacy MediaPipe-compatible demo path. |
| `person2/src/angle_calculator.py`, `pushup_angle_demo.py`, `single_frame_demo.py` | Vector angle math, per-joint visibility validation and frame analysis, and a standalone single-frame demo. The angle analyzer uses left-keyed landmarks. |
| `person2/src/form_analyzer.py`, `feature_extractor.py`, `repetition_counter.py` | Deterministic phase and posture rules, frame feature rows, and the top–bottom–top state machine. The current phase boundaries are top ≥155° and bottom ≤110°. |
| `person2/src/video_analysis_demo.py`, `feedback_report.py` | OpenCV video loop, MediaPipe tracking, optional CLI CSV and fitness cues based on aggregated measured frames and rep segments. |
| `person2/src/api_server.py`, `live_ws.py`, `coaching.py` | Upload, progress, and health API, live session handler, and post-workout provider and rule fallback. |
| `frontend/package.json`, `pnpm-lock.yaml`, `tsconfig.json`, `vite.config.ts`, `src/vite-env.d.ts` | React 19, TypeScript, Vite, Tailwind, Node types and locked dependencies. The Figma configuration contributes generated build metadata. |
| `frontend/index.html`, `src/main.tsx`, `src/App.tsx`, `src/motion.ts`, `src/index.css` | Entry, application screen selection, brand and motion styling. Auth submits only advance the UI. Profile screens, sample sessions, dashboard metrics, performance charts and simulated workout/summary remain demonstration content. Push-up is the supported measured exercise. |
| `frontend/src/components/LiveWorkoutPanel.tsx`, `VideoAnalysisPanel.tsx`, `CoachingPanel.tsx`, `src/lib/analysisApi.ts` | Browser capture and pose telemetry, recorded upload and structured report, coaching request and display, and API client. |
| `frontend/public/`, `frontend/.figma/make/site.json` | Existing icons, exercise and form reference images, and Figma export configuration. |
| `person2/src/test_*.py` | Geometry, visibility, coordinate scaling, form and feature rules, repetition sequences, pose adapter, video pipeline and HTTP regressions, plus the Phase 2 WebSocket and coaching tests. |
| `tools/benchmark_recorded.py`, `tools/check_frontend.py` | Reproducible local performance and browser smoke checks. |

Browser uploads go over HTTP to FastAPI. Live mode sends JPEGs over a WebSocket, receives pixel landmarks and angles, and renders the latest count. Both modes use pretrained MediaPipe pose estimation followed by deterministic visibility, geometry, form and counting rules. Recorded analysis creates a per-request report. The [API contract](API.md) describes the request and response fields.

## Live counter root cause

The baseline response drew both sides of the skeleton, while the phase depended on the left shoulder, elbow and wrist. Replaying the same pixel geometry through OpenCV JPEG decoding, the WebSocket endpoint, the pose adapter, and the actual angle math reproduced the problem. The detector was stubbed only to supply known landmarks. With the left arm the replies were `TOP/0 → BOTTOM/0 → TOP/1`. With the right arm they were `UNKNOWN/0 → UNKNOWN/0 → UNKNOWN/0`.

The counter was already instantiated once per WebSocket. The coordinates were converted to pixels once in Person 1's detector, and the frontend rendered the received repetition count. The observed failure was earlier, where visibility and angle calculation only checked the left chain. The fix uses the right chain when the current chain cannot supply a valid elbow measurement. It keeps the current chain while usable. Changing sides or losing continuity for more than 1.5 seconds resets the in-progress cycle without removing completed reps. The phase angles and visibility cutoff of 0.5 remain as before. Live now shares the recorded API URL, waits for the server's ready message and keeps one frame in flight. A 67 ms capture interval sets the upper bound at about 15 frames/s. Actual throughput still depends on round-trip latency, JPEG encoding, scheduling and inference. A new connection starts a fresh count.

## Recorded-video benchmark

Same Linux x86-64 Work executor, AMD EPYC 9V45, Python 3.12.16, OpenCV 4.11.0.86, MediaPipe 0.10.21, and identical input bytes in all runs. TestClient submits the same 862,415-byte, six-second 1280×720 MP4 at 30 fps. The clip repeats the repository's existing push-up reference image. It tests the real decoder and pose model with a detected body, but is a stationary fixture. Each row uses the median of three warm runs following one warm-up.

| Local benchmark | Median POST | Frames analyzed / pose detected | Reps | Peak process RSS after four requests |
|---|---:|---:|---:|---:|
| Archive baseline | 2.75 s | 180 / 180 | 0 | 561 MiB |
| Phase 2 default | 2.36 s | 180 / 180 | 0 | 533 MiB |
| Phase 2 optional 15 fps, 640 px long edge | 1.38 s | 90 / 90 | 0 | 617 MiB |

The measured differences were about 14% and 50% less time respectively. Full-frame timing ranges overlapped. The API removes a CSV write and read that cost roughly 1–2 ms combined on this short clip, so most of the full-frame timing difference cannot be attributed to that change. Baseline warm MediaPipe inference alone was about 2.49 s per run. Decode took about 102 ms, detector setup 4 ms, BGR conversion 34 ms, landmarks reshaping 5 ms, angle/phase work 38 ms and feature extraction 2 ms. The temporary upload copy was below 1 ms warm and response-model serialization below 1 ms. Resize averaged about 15 ms per sampled run. Stage timings can include sub-stages. Local in-memory multipart submission does not measure the user's internet upload, Render cold starts, shared CPU throttling or proxy response time. The high-water RSS readings reflect the whole process, and the sampled mode did not establish a memory reduction.

The API builds the report directly from feature rows and uses the same state machine to segment counted reps. The MP4 is streamed to a temporary file and released in `finally`. Frame-cadence reduction uses the source FPS as reported by OpenCV and processes every frame up to the configured target rate, then samples at evenly spaced source indexes. The decoded frame counter includes skipped frames. Scale reduction keeps the aspect ratio. The current MediaPipe model complexity remains 1. A fresh graph per upload prevents tracked landmarks from a previous workout from influencing a new one. The measured warm initialization cost did not justify pooling these stateful graphs. A controlled positive fixture preserves one counted rep with the optional sampling and resize settings using deterministic landmarks/phase inputs. Verify actual motion before enabling these settings publicly. A short bottom phase between sampled frames can be missed, and small or distant people may be harder to track after resizing.

The request gets one recorded analysis slot per process, 90 seconds of cooperative processing by default, up to 3,600 decoded frames, and up to 8,294,400 pixels per frame. These native operations can overrun the deadline while a single call is blocked. Multipart parsing occurs before the analysis slot and headerless bodies can be spooled before the exact copy limit applies. Public scale would benefit from ingress request limits and real authentication. The live cap is two sessions per process. Process RSS should be measured on the intended Render plan with repeated work and simultaneous camera sessions.

If normal clips routinely exceed the cooperative ceiling after staging measurement, Render can run a dedicated [Background Worker](https://render.com/docs/background-workers) with a durable queue such as Render Key Value and object storage for uploads and result artifacts. That design needs shared progress, authenticated access, job expiration, idempotent retry and media cleanup. The shipped progress polling is scoped to the active POST and single web-service process. It provides no durable job queue.

### Reproduce the benchmark

From the Phase 2 root in **VS Code PowerShell**, use the original ZIP extracted into a different directory for the baseline. Reuse the same clip path for all three commands. The script generates one static MP4 when passed `--generate-static`, or accepts a recording you already have.

```powershell
$baseline = Read-Host "Enter the path to the original KineticEye checkout"
$clip = Join-Path $PWD "kineticeye-benchmark.mp4"
.\.venv\Scripts\python.exe tools/benchmark_recorded.py --repo $baseline --clip $clip --generate-static
.\.venv\Scripts\python.exe tools/benchmark_recorded.py --clip $clip
$env:KINETICEYE_VIDEO_TARGET_FPS = "15"
$env:KINETICEYE_VIDEO_MAX_EDGE = "640"
try { .\.venv\Scripts\python.exe tools/benchmark_recorded.py --clip $clip }
finally { Remove-Item Env:KINETICEYE_VIDEO_TARGET_FPS, Env:KINETICEYE_VIDEO_MAX_EDGE }
```

Raw runs are in [benchmarks](benchmarks). Use separate loops for a warmed short clip and a longer annotated workout, and compare repetition count, missed phases and measured feedback on both.

## Coaching and workout history

The report supplies only deterministic aggregates, including count, measured/detected-frame totals, recurring body/shoulder flags and the number of reps above the configured depth target. The server derives eligible cue IDs from those facts. A user selects their experience and asks for coaching. The hosted provider can choose the order of two eligible cue IDs under a strict schema. KineticEye verifies the returned IDs and renders server-authored wording and the measured summary. Its fallback picks cues deterministically and changes the wording with the experience level. Existing rep-by-rep observations continue to come from the vision report. The model request contains no video, images, filenames, login details, raw coordinates or account identifiers.

| Option | Structured output, deployment and cost |
|---|---|
| OpenAI `gpt-6-luna` | Selected for a small cue-ranking task. Strict JSON Schema via Responses API. Standard text pricing listed at $0.10 per million input tokens and $0.50 per million output tokens. Uses one HTTPS request from the backend on the happy path. |
| Gemini `gemini-3.1-flash-lite` | Supports structured output. Standard paid text pricing listed at $0.25 input and $1.50 output per million tokens. Another hosted option with similar deployment shape and a distinct data policy. |
| Local Ollama with a small compatible model | Local JSON Schema support. Inference latency, memory and output reliability depend on the model and hardware. Runs alongside a Windows development setup or a separately sized private service. Adds no hosted per-token charge, but consumes compute and memory separately from pose inference. |

Sources checked on 3 December 2026. Provider latency and account access require a live smoke check. See [OpenAI Luna](https://developers.openai.com/api/docs/models/gpt-6-luna), [OpenAI structured output](https://developers.openai.com/api/docs/guides/structured-outputs), [OpenAI data controls](https://developers.openai.com/api/docs/guides/your-data), [Gemini pricing](https://ai.google.dev/gemini-api/docs/pricing), [Gemini schemas](https://ai.google.dev/gemini-api/docs/structured-output), and [Ollama schemas](https://docs.ollama.com/capabilities/structured-outputs).

Hosting is off by default. The app stores up to 64 short-lived workout summaries in process memory and allows one provider selection per workout, one in flight per server process, and 20 per rolling hour by default. The provider config enforces an eight-second timeout, one bounded retry for HTTP 429 or connection failure, and a 100-token output limit. With 600 input and 100 billable output tokens, the example Luna request is approximately $0.00011 at the listed rates, before any retry or service overhead. The cap is per running process and resets on restart. Use API project-level usage controls when enabling hosting. Responses use `store: false`. Provider-side retention depends on the API account policy.

Profile and sign-in screens are frontend prototypes. There is no account-backed identity, workout storage, or genuine past-session data to compare. A later authenticated release can store owner ID, timestamp, exercise, phase threshold/settings version, summary counts, coverage and recurring flags as structured rows. Keep raw media out of this table, support retention and deletion, and compare sessions with compatible settings. Pass only aggregates from explicitly owned sessions into the coaching provider. This is history-based personalization. MediaPipe is pretrained pose estimation, the exercise rules are deterministic and the LLM performs inference over supplied facts. Training or fine-tuning model weights would require a separate, consented dataset and an evaluation protocol.

## Apply and verify on Windows

Open the reviewed KineticEye checkout in VS Code. Start a PowerShell backend terminal at the repository root. These commands create an isolated environment, verify the Python dependencies, and run the test suite.

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt pytest
.\.venv\Scripts\python.exe -m pip check
.\.venv\Scripts\python.exe -m pytest -q person2/src
```

**Same backend terminal**. Keep hosted coaching off and start Uvicorn on port 8000.

```powershell
$env:KINETICEYE_AI_ENABLED = "false"
$env:KINETICEYE_EYE_PROVIDER = "off"
$env:KINETICEYE_COACH_PROVIDER = "off"
.\.venv\Scripts\python.exe -m uvicorn --app-dir person2/src api_server:app --host 127.0.0.1 --port 8000
```

**Second VS Code PowerShell terminal, from the project root**. Install the lockfile dependencies, verify TypeScript, build and start the site. Use Node 22.12+ or a current LTS.

```powershell
Set-Location frontend
$env:VITE_API_BASE_URL = "http://127.0.0.1:8000"
pnpm install --frozen-lockfile
pnpm exec tsc --noEmit
pnpm build
pnpm dev --port 5173
```

## Verify on macOS

Start both Terminal windows at the repository root. Run the backend in the first window.

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt pytest
.venv/bin/python -m pytest -q
KINETICEYE_AI_ENABLED=false KINETICEYE_EYE_PROVIDER=off KINETICEYE_COACH_PROVIDER=off .venv/bin/python -m uvicorn --app-dir person2/src api_server:app --host 127.0.0.1 --port 8000
```

Run the frontend in the second window.

```sh
cd frontend
export VITE_API_BASE_URL=http://127.0.0.1:8000
pnpm install --frozen-lockfile
pnpm dev --port 5173
```

For Codex Cloud, start Uvicorn on port `8010` and set `VITE_API_BASE_URL=http://127.0.0.1:8010` in the frontend terminal. Keep Vite on port `5173`.

## Browser checks

### Push-up posture and overlay acceptance

- On Windows and macOS Chrome, position the camera side-on, showing shoulder, elbow, wrist, hip and ankle. Hold the top briefly and count a slow set on each side. Repeat with a mild form deviation. Check that guidance appears and the rep can still count.
- Perform upright elbow bends, curls and overhead presses, then hold a stationary plank. Expect zero new reps. Start a rep, stand up or hide a required joint, then return to the top. Check that the incomplete rep is discarded and that Reset clears completed reps.
- Upload clips of standing elbow bends and several manually counted push-ups. Compare the count, per-rep feedback, and original frame indexes. Verify at normal playback and with the optional analysis FPS cap.
- Test fast and slow arm movement with landscape and portrait cameras and resize the browser. The canvas and video share the same contain-fit. A mirrored presentation must transform both together. The shipped preview is unmirrored. It keeps MediaPipe’s built-in smoothing and clears visual results older than 250 ms without altering measured angles or counts.

Live and uploaded-video analysis share a detector-independent posture gate using aspect-correct pixel landmarks. The estimated support line runs between the wrist and ankle. The gate checks its slope, projected body alignment, hip and arm geometry, and shoulder clearance above that line. Wrist and ankle drift, side switches, abrupt location or scale changes, and missing required joints invalidate partial reps. The comparison uses projected body-length ratios to allow moderate camera roll and imperfect form. Single-camera projection cannot determine true depth, reliably identify an athlete, or reliably distinguish every near-horizontal exercise. Occlusion, steep angles, extreme foreshortening, elevated feet or hands, knees-down variations, and unusually fast or shallow reps can reduce recall. The standalone legacy CSV command and reports built from legacy CSVs retain phase-only behavior.

Provisional defaults live in `PushupRules`. `KINETICEYE_PUSHUP_RULES` accepts a JSON object of numeric overrides, such as `{"ready_seconds":0.12,"min_descent":0.09}`, and applies to new live sessions and uploads. Defaults include 0.5 required visibility, roughly 33° maximum support-line tilt, 0.10 s top acquisition, 0.055 s phase dwell, 5° hold hysteresis, 0.25 s minimum cycle time and 1.5 s maximum gap. The default minimum shoulder descent is 8% of the image-plane shoulder-to-ankle length. Upload timing uses original source frame indexes and reported FPS, with a 30 FPS fallback for missing metadata. Calibrate on labeled sets before changing the defaults.

The development console reports time to camera playback, readiness, first overlay, encoding, round trip, overlay age and analyzed FPS. Use the same Windows and macOS camera placement, speed, lighting and build when comparing jitter and fast-motion displacement. The capture cap remains one frame every 67 ms with one in flight. Replies drive capture scheduling to avoid waiting for the next polling tick, and the client skips duplicate decoded frames.

Open `http://localhost:5173`. Choose **Continue as guest** on the local profiles screen. To replay the browser smoke test with mock network responses, run these commands from the project root in **VS Code PowerShell** after the frontend build.

```powershell
.\.venv\Scripts\python.exe -m pip install playwright
.\.venv\Scripts\python.exe -m playwright install chromium
.\.venv\Scripts\python.exe tools/check_frontend.py
```

If the production build used a different API URL, pass that same address with `--api-base` to the smoke script. On either team laptop, check permission denial, permission recovery, Start, Reset, Stop, and leaving the live screen. In development, enable Verbose output in Chrome’s console to see startup, first analysis, first visible pose, frame round trip, capture-to-overlay drawing time, and analyzed FPS. Round trip includes backend work. Enable DEBUG for the backend Python logger `kineticeye.live` to measure the detector call and per-session initialization separately.

### GitHub Desktop review and rollback

Use **Changes** to inspect the pending files in a local checkout, or **Files changed** on GitHub once an authorized draft pull request exists. To back out a published integration, use GitHub Desktop’s **History → Revert Changes in Commit** on a review branch. For uncommitted work, use **Discard Changes** only on the Phase 2 files after saving any edits you want to keep. Open the baseline revision in a separate checkout when you just need to compare behavior.

### Render staging after approval

1. Review a separate branch in GitHub Desktop or GitHub. Use the authorized deployment branch and confirm the service’s auto-deploy setting before publishing.
2. Configure the backend as a Docker Web Service with the repo root as context and `/health` as the health path. Keep the Dockerfile's one-worker setting for its local progress and budgeting state. Set `KINETICEYE_ALLOWED_ORIGINS` to the exact HTTPS staging frontend origin and `KINETICEYE_MAX_UPLOAD_MB=25`. Start with both video speed settings at `0` with `KINETICEYE_AI_ENABLED=false`, `KINETICEYE_EYE_PROVIDER=off` and `KINETICEYE_COACH_PROVIDER=off`.
3. Configure the frontend as a Static Site using root `frontend`, build command `pnpm install --frozen-lockfile && pnpm build`, publish directory `dist`, and `VITE_API_BASE_URL` pointing to the HTTPS staging backend. Rebuild after changing this URL. Live tracking uses WSS automatically for an HTTPS API origin.
4. Leave hosted coaching off for the zero-budget competition setup. After an authorized deployment, check the health endpoint, upload, live WSS, and rule-based coaching.

### Manual acceptance on a real camera and Render

- Record short side-view sets from both sides. Count three full push-ups, then do a shallow partial, hold the top and hold the bottom. Check that the partial and holds add no reps. Briefly move the arm out of frame, then try a longer loss of visibility and a side change. Verify reset and start a new connection after closing the first one.
- Upload a saved left-side recording with an independently counted result. Verify upload percent, frame progress on a sufficiently long clip, returned rep count and per-rep form feedback. Repeat with full-frame settings and optional faster settings and review any differences, including short bottom phases and far-away subjects.
- Use Cancel upload and verify the controls return to idle. The backend stops processing at the next frame boundary after it sees the disconnect. If an immediate retry receives a busy message while the current frame finishes, retry shortly.
- In staging, compare a cold first upload and warm submissions. Run two browser camera sessions with a video request and check latency, memory and overload messages. Test a malformed MP4, an oversized upload and an over-limit duration. Backend logs report local stage timing and contain no raw frames or provider payload.
- Check that coaching runs after clicking the button and that it uses the selected experience level. Try a missing or rejected staging provider key and compare the deterministic fallback. Confirm visible values match the workout report. Conduct a real hosted request only if your API project and billing allow it.

### Verification boundaries

The source archive’s verification recorded 378 backend tests and a browser smoke test with a fake webcam and intercepted API responses. Cloud integration passed 379 backend tests, dependency validation, TypeScript, and the production build. A real-model smoke test on port 8010 verified a stationary WebSocket pose, reset, video upload, and coaching with hosting turned off. Managed Chrome rendered the site and opened the local sign-in screen. The headless Chromium sandbox rejected the scripted browser run. The inherited Vite config-loader warning and Starlette TestClient deprecation warning remain. Physical cameras, varied human motion, Docker build, and Render deployment remain to be checked.

## Verify recording exclusions

Run this Docker BuildKit check from the repository root in Bash. Only the ignore file and synthetic empty fixtures enter the temporary build context. The scratch export must contain the source marker and zero recordings.

```bash
(
  set -eu
  tmp=$(mktemp -d)
  mkdir -p "$tmp/in/person1/clips" "$tmp/in/person2/src"
  cp .dockerignore "$tmp/in/"
  cd "$tmp/in"
  printf 'FROM scratch\nCOPY . /\n' > Dockerfile
  for dir in . person1/clips person2/src; do
    for ext in mp4 MP4 avi Avi mov MOV mOv; do touch "$dir/fixture.$ext"; done
  done
  touch person2/src/keep.py
  docker build -q --output "type=local,dest=$tmp/out" .
  test -f "$tmp/out/person2/src/keep.py"
  test -z "$(find "$tmp/out" -name 'fixture.*')"
  echo "PASS recording exclusions"
)
```
