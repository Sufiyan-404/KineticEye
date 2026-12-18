# Competition demo and recovery

Use the **Competition demo** navigation item or open `/?demo=1`. For a direct cached fallback, open `/?demo=1&view=cached` on the running frontend. The demo is separate from personal workouts and never writes to workout history.

| Mode | What is shown | What it needs |
| --- | --- | --- |
| Live webcam | Current pose inference, repetition tracking, overlay and optional local voice | Camera permission and a reachable backend |
| Personal video upload | Current analysis of a private workout, which may save to history | A reachable backend |
| Prerecorded demonstration | Fresh MediaPipe measurements from a consented side-view MP4, with original clip playback | A reachable backend. The Eye report runs locally on that backend |
| Cached demonstration | Previously measured numbers and a saved rule-based report | A running frontend. Neither inference nor the backend is needed |
| Public Render site | Frontend, analysis and coaching using the hosted services | Internet and a responding backend. Hosted AI is a separate, optional service |

Select **Push-up** or **Squat** before fresh analysis. Choose an authorized MP4, click **Analyze recording**, and wait for the measured result. **Generate The Eye rule-based report** uses the measured telemetry without hosted AI. **Export demo result (JSON)** saves that result and report without the video. Reopen the file through **Cached demo results**. Imported files are checked for schema and consistency. Their provenance is supplied by their author, so rehearse only with trusted packages.

The two bundled fallback packages came from real MediaPipe processing of the same authorized stationary synthetic Cloud fixture. Each analyzed 30 frames and counted **zero** reps, with form score unavailable. The fixture fingerprint is `0754467eaef06c01891f6dffbe54aee5bae8cb8e891a1851b5e57d598254368d` (SHA-256). The fixture itself is kept outside Git. In Cloud it is available at `/workspace/shared/kineticeye-stationary-fixture.mp4`. On a team laptop select a consented recording you already have. Positive-repetition evidence and an export for the competition require the team clips below.

Prerecorded live replay and synchronized pose playback are deferred. The demo shows original source playback beside measured summaries. Scrubbing that playback does not send WebSocket frames or change counts.

## Windows startup

Use **Warp PowerShell** to check the checkout. The demo code must be present in the working tree you start. A checkout of the public branch only gets Prompt 09 after it is approved and published.

```powershell
Set-Location 'D:\Desktop\KineticEye-Cloud-Verified'
git branch --show-current
git rev-parse HEAD
git status --short
```

Use two **VS Code PowerShell** terminals. The backend runs from `person2/src` in the verified checkout and uses your existing Python environment.

```powershell
Set-Location 'D:\Desktop\KineticEye-Cloud-Verified\person2\src'
$env:KINETICEYE_AI_ENABLED = 'false'
$env:KINETICEYE_COACH_PROVIDER = 'off'
$env:KINETICEYE_ALLOWED_ORIGINS = 'http://127.0.0.1:5173,http://localhost:5173'
& 'D:\Desktop\KineticEye-Phase-2\.venv\Scripts\python.exe' -m uvicorn api_server:app --host 127.0.0.1 --port 8000
```

```powershell
Set-Location 'D:\Desktop\KineticEye-Cloud-Verified\frontend'
$env:VITE_API_BASE_URL = 'http://127.0.0.1:8000'
$env:VITE_OFFLINE_DEMO = 'true'
pnpm dev --host 127.0.0.1 --port 5173 --strictPort
```

Open [Competition demo](http://127.0.0.1:5173/?demo=1) in Chrome on the computer running those commands. Run this in a third terminal from any directory.

```powershell
Invoke-RestMethod 'http://127.0.0.1:8000/health'
Invoke-RestMethod 'http://127.0.0.1:8000/eye/status'
```

Expect `status: healthy` and `hostedAvailable: False`. Health confirms HTTP readiness. Analyze a short clip to verify model initialization.

## macOS startup

Open two Terminal windows in your **KineticEye checkout root**. The commands assume the existing Python environment is in `.venv` at that root. If the environment is elsewhere, use that environment’s Python executable.

```sh
cd person2/src
KINETICEYE_AI_ENABLED=false KINETICEYE_COACH_PROVIDER=off \
KINETICEYE_ALLOWED_ORIGINS=http://127.0.0.1:5173,http://localhost:5173 \
../../.venv/bin/python -m uvicorn api_server:app --host 127.0.0.1 --port 8000
```

```sh
cd frontend
VITE_API_BASE_URL=http://127.0.0.1:8000 VITE_OFFLINE_DEMO=true \
pnpm dev --host 127.0.0.1 --port 5173 --strictPort
```

From any directory in a third terminal, run `curl -fsS http://127.0.0.1:8000/health` and `curl -fsS http://127.0.0.1:8000/eye/status`. Open the [local demo](http://127.0.0.1:5173/?demo=1). Run `git rev-parse HEAD` from the checkout root to record the revision you rehearsed.

## Offline rehearsal

Install the existing Python requirements and locked frontend dependencies while online. Run one real analysis with the installed MediaPipe environment to confirm model assets and native libraries are present. Test after disconnecting Wi-Fi. Use the startup commands above without running installation commands. `VITE_OFFLINE_DEMO=true` uses system font fallbacks and prevents the optional Google Fonts request. Exercise images and cached results are local application assets. Knowledge citation links need Internet if opened.

The demo cache works after the frontend starts, even if the backend is stopped. It is bundled with the app, without a service worker. An already-open hosted browser tab is not an offline plan. Keep a local frontend and the rehearsed export ready. Hosted server analysis and Groq require network connectivity.

On Codex Cloud, use `--port 8010` for the backend and `VITE_API_BASE_URL=http://127.0.0.1:8010` for the frontend if that backend instance is running the current code. The same Chrome URLs work inside the Cloud desktop, not on your personal computer. The ports for the Windows and macOS instructions above remain 8000 and 5173.

## Recovery during the demonstration

1. If a webcam prompt is denied, allow Camera in Chrome site settings for localhost. Close any other app using the camera and check the OS camera permissions. If the device is missing or unplugged, move directly to **Prerecorded demonstration**. If local voice is unavailable, use the text coaching. Chrome and the OS need a local system voice.
2. If the WebSocket disconnects, restart live tracking after checking backend readiness. An interrupted session is unsaved unless you explicitly save a partial result in the normal workout flow.
3. If the backend is unreachable or Render is waking, click **Check backend readiness**, wait for the result, then manually retry once after the service recovers. If the presentation cannot wait, open the cached result. There is no polling to keep Render awake.
4. If an upload stalls, click **Cancel** and wait for the backend to release its analysis slot. For a corrupt file, re-export to H.264 MP4 from the original local source or use another consented clip. If tracking is limited, reposition the camera and retake the clip.
5. If a normal history page is unavailable, check browser storage settings or open a cached demonstration. The cached and fresh demo paths are independent of the history database.
6. After the demo, stop the camera and cancel any analysis. Use **Ctrl+C** in each startup terminal to stop the frontend and backend. Restart both from the same working directories when needed.

## Recording assignment for both teammates

Use explicit consent and keep files local. A stable side view with the whole body in frame is more important than resolution. Use consistent lighting and 720p H.264 MP4 if practical. Avoid identifying backgrounds, onlookers and face close-ups. Record a second camera side if time allows. Do not intentionally force painful or unsafe movement.

| Clips | What to record |
| --- | --- |
| Positive | Five normal push-ups and five normal squats from a supported side. Start and finish at a clear top position |
| Form and tempo | A safe moderate alignment or depth variation, a controlled set and a faster controlled set |
| Negative controls | Standing elbow movements, stationary plank, walking, hip hinge, chair sit-to-stand and shallow squats |
| Edge cases | Incomplete reps, a brief tracking interruption, and a second consenting person stepping into the frame |

For each clip, record the filename, exercise, observed number of complete reps, camera side, tempo, deviations and interruption timestamps. Have a second teammate verify the manual count. Mark ambiguous repetitions rather than guessing. Use the same log to compare results across laptops and versions. Keep the original recording out of Git. Export a small JSON result only after reviewing the metrics and obtaining permission to share them.

## Acceptance

On Windows and macOS Chrome, rehearse both selected exercises, cancel one upload, switch exercises and rerun, import an exported package and verify cached labeling. Turn off the backend and confirm the cache still opens, then recover using the readiness check. Verify that neither fresh nor cached demos appear in personal history. Physical camera, voice playback, and positive team recordings need manual acceptance. Cached reports make a stable input for the next PDF-export task.
