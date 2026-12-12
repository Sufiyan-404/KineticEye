# KineticEye pre-freeze engineering audit

## Decision and environment

Prompt 11 baseline `777642c` on `feat/phase-2-integration`, Linux x86-64 Cloud, Python 3.12.14, Node 24.22.3, CPU MediaPipe, Cloud Chrome, and localhost FastAPI/Vite. The Cloud container CPU quota was four cores, with a 16 GiB memory ceiling. The prior version was published to the existing PR. The audit candidate stays uncommitted. No Render deployment, experimental branch update or hosted model request occurred.

The competition fallback is ready to rehearse offline. Release sign-off remains conditional on manually counted moving footage, two-platform camera checks, and review of the pinned protobuf advisory. The stationary fixture is a negative control.

## Defects and fixes

| Severity | Reproduce and before | Expected and root cause | Fix and verification |
| --- | --- | --- | --- |
| P0 · fixed | A streamed upload exceeds the configured body allowance without a declared size. Previously the route rejected the oversized file only after the multipart parser had read the body. | A fixed byte budget applies before spooling. The explicit preflight guarded declared size only. | The upload receive wrapper bounds aggregate bytes, preserves the existing per-file cap and CORS, and returns a safe 413. The streamed regression stops reading early and the next ordinary request proceeds. `api_server.py`, `test_release_audit.py` |
| P1 · fixed | An ordinary JPEG exceeds live resolution limits. It was rejected after decode. | Dimension validation precedes decoding. The original check used the dimensions of an already allocated frame. | The WebSocket checks JPEG frame headers first. A modestly over-limit image reaches no decoder call and a valid JPEG works immediately afterward. `live_ws.py`, `test_release_audit.py` |
| P1 · fixed | A tagged live frame is repeated or arrives after a higher ID. The backend previously inferred it again. | A tagged attempt accepts increasing IDs. The old implementation echoed IDs without enforcing ordering. | Reject duplicate/out-of-order IDs before inference. The regression observes exactly two analyzed frames from two accepted IDs and preserves legacy untagged clients. `live_ws.py`, `test_release_audit.py` |
| P1 · fixed | The camera track ends or the image stops advancing between server requests. The interface previously kept waiting for another local frame. | Release the session and show a recovery message. The watchdog covered outstanding server requests only. | Track-end listeners are scoped to their attempt. A five-second source stall uses the existing cleanup path and preserves the normal explicit-partial policy. Mocked old-track and source-vs-server watchdog checks passed. Physical unplug is pending. `LiveWorkoutPanel.tsx`, `liveFrame.ts`, `liveFrame.test.mjs` |
| P1 · fixed | Open form-score or consistency analytics with live and recorded workouts or different pose provenance. The trends used shared groups. | Form and consistency comparisons use the same exercise, source, engine/device and scoring version. The old grouping omitted provenance. | Separate labeled groups, keep unknown provenance separate and suppress unknown-engine comparisons. The grouped-record regression passed. `workoutAnalytics.ts`, `WorkoutHistory.tsx`, `workoutHistory.test.mjs` |
| P1 · fixed | On the landing page, choose **Preview a workout**. A solid green shape covers most of the push-up image, and the preparation panel shows a hardcoded camera and successful checklist. Reproduced in Cloud Chrome. | Reference images stay visible. Camera status comes from the browser, and placement, lighting and full-body visibility are setup instructions. The single filled clip-path joined four separate outlines and painted above the image at z-index 3. The shape had no animation. | Independent corner marks leave the image visible. Prepared views for both exercises show side-view cues and an opt-in, browser-only preview with device discovery, denial, loss and cleanup. Cloud viewport and remount checks plus six mocked camera tests passed. `App.tsx`, `index.css`, `preparationCamera.ts`, `preparationCamera.test.mjs`, `LiveWorkoutPanel.tsx` |
| P1 · open dependency advisory | `pip-audit` reported `PYSEC-2026-1805` for installed protobuf 4.25.9. Repeated inventory entries refer to one advisory. | The listed fixes are 5.29.6 and 6.33.5. MediaPipe 0.10.21 requires protobuf below 5. | No app route was found that calls the affected protobuf JSON conversion on user payloads. Runtime reachability remains unverified. Evaluate a compatible dependency update separately and rerun pose acceptance. |
| P2 · deferred | Vite builds with notices about the future native config loader. | This pre-existing tooling notice does not block the current build. | Defer config migration to post-freeze maintenance. |

Totals are one P0 fixed, six P1 findings with five fixed, and one P2 deferred. Counting thresholds and the default smoothing remain intact.

## Evidence and gaps

- **State boundaries.** React owns one current capture attempt and one frame in flight. FastAPI owns the per-socket detector and a single recorded analysis slot. Recorded cancellation uses client disconnect and cooperative worker cleanup. IndexedDB owns profile-scoped workout persistence. Demo results are kept separate from normal history. The Eye accepts bounded, validated telemetry and the deterministic path was tested with providers off.
- **Exercise counting.** Existing synthetic fixtures cover accepted complete cycles, unsupported starts, standing elbow movements, shallow/incomplete cycles, occlusion, gaps, changed sides, and reset. Actual MediaPipe accepted 30-frame recordings for each requested exercise on the same stationary negative fixture and counted zero. No consented moving or multi-person ground-truth clip was available. Positive real-world counts, rapid strokes, chair transitions and ambiguous multi-person cases need team recordings.
- **Transport and visual guidance.** Tests cover matching the in-flight frame, stale overlay expiry, scaling across aspect ratios, mirroring, confidence gating, Ghost Trainer, cue cooldown, tracked-session limits, idle cleanup, finalization during an in-flight frame, and disconnect cleanup. Live overlays on a real moving subject, physical audio and webcam permission/loss remain pending. Resizing a physical live camera feed remains pending.
- **Browser workflow.** Chrome loaded the normal landing page, opened recorded push-up analysis, uploaded the authorized stationary MP4, saved to guest IndexedDB, and reopened history after reload. The history chart rendered zero reps and an elbow waveform with 10 of 10 measured samples across 0.00–1.80 seconds. The Eye produced a rule-based report, then a follow-up, with the score unavailable. A separate test demo profile had no guest workout. Switching back restored the guest record. Fresh competition demo analysis and report ran, and the cached demo and cached report rendered with the audit backend stopped. The JSON export button was observed. Browser export/import, history deletion, a two-minute session, and physical webcam or speakers were not exercised.
- **Preparation workflow.** Cloud Chrome rendered the push-up reference at 1440×900, 1366×768, 768×1024 and 390×844 with the image contained and controls within the viewport width. Content remained reachable by vertical scrolling. On mobile, changing exercise showed the squat reference and opening live analysis preserved the squat selection without activating a camera. Opening squat preparation again through the library reset the preview to off. Chrome DevTools emulated reduced motion and the complete heading and reference remained visible. Enabling preview on camera-less Cloud Chrome produced the real missing-device response. Connected streams, denial, switching, track loss and late permission cleanup were exercised with mocks. Preparation preview sends no frames or inference requests. Live and recorded privacy text describes local and hosted processing and the exclusion of raw footage from browser history.
- **Privacy and security.** Explicit HTTP CORS and WebSocket origin checks remain in place. They are distinct from authentication. Local demo profiles provide no verified user identity. Audit calls used Cloud loopback only. The app uses escaped React content for form notes, validates cached data, and keeps keys backend-only. A browser confirmation protects normal history deletion, and automated tests cover malformed records and bounded retention. `pnpm audit` listed zero advisories for 92 dependencies. The protobuf advisory above is a dependency finding, not a demonstrated application exploit.

## Cloud resource measurements

A local WebSocket client sent 60 stationary JPEGs sequentially across four exercise sessions with no capture throttling. Times include the first frame of each session.

| Measurement | Observed |
| --- | --- |
| Inference, median / p95 | 24.07 / 122.77 ms |
| Total backend frame processing, median / p95 | 25.39 / 124.04 ms |
| Loopback WebSocket round trip, median / p95 | 28.42 / 126.93 ms |
| Sequential analysis throughput | 19.52–28.35 frames/s |
| Recorded 30-frame upload, push-up / squat | 856.42 / 785.97 ms |
| Cancel after progress to cleared state | 25.38 ms, followed by a successful retry |
| Backend high-water memory / RSS after retry | 513,068 / 439,572 KiB |

The warmed worker started this run at 297,164 KiB RSS and four sessions measured 411,028–460,832 KiB after closing. The sample is too short to distinguish allocator retention from a leak. This is Cloud loopback with synthetic frames. It does not establish browser paint, webcam exposure, Render latency, or hardware performance. Use the current development timing logs and OS memory monitoring during the physical rehearsal.

## Verification

Baseline passed 495 backend and 39 frontend tests. The candidate passed 500 backend tests, including 69 in a separate focused transport and recorded-video run, and 47 frontend tests, including six mocked preparation-camera tests. TypeScript, production build, pip check, and git diff --check passed. Production assets were 430.91 kB JavaScript and 93.69 kB CSS, or 130.58 kB and 20.39 kB gzip.

Next task is release-candidate acceptance using [the physical checklist](PHYSICAL_ACCEPTANCE.md), including consented positive-count clips, repetition labels, repeated-session memory, and an offline rehearsal.
