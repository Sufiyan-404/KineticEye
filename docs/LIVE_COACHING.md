# Live visual and voice coaching

Live webcam analysis uses the existing MediaPipe measurements. The server sends the tracked anatomical side and phase-appropriate grades in `visual_feedback`. This metadata is presentation only. The posture validator, repetition counter and workout score still determine the measured results independently.

| Exercise | Joint or segment | Evaluation |
|---|---|---|
| Push-up | Elbow and forearm | At the measured bottom only, the existing 90° depth target with a 15° moderate margin |
| Push-up | Shoulder and upper arm | Existing 20–100° range with a 15° moderate margin |
| Push-up | Hip and torso | Existing 160° alignment target with a 15° moderate margin |
| Squat | Shoulder-to-hip trunk segment | Configured trunk inclination threshold, default 48°, with a 12° moderate margin |
| Squat | Knee and hip | Configured joint targets at the bottom or confirmed standing, with a 12° moderate margin |
| Squat | Hip and thigh at the bottom | Projected depth compared with the configured scoring goal and provisional depth tolerance |

Green indicates a measured value within range, yellow a moderate deviation, red a significant deviation, and gray an unrated measurement. The unmeasured side and unsupported joints stay gray. Color does not establish confidence or correctness of the whole rep. Shortest-sweep arcs show the measured push-up elbow and hip, or squat knee and hip. The video and canvas share contain-fit and mirroring, with counter-mirrored labels. Arcs require the reported angle and all three visible points. The system cannot reliably infer heel movement, bilateral symmetry, lighting, true camera distance, or 3D angles.

Framing feedback uses visible required joints close to the image edge, missing required joints, and backend posture or readiness states. Readiness follows the current fresh server report. The targeted visual correction requires a stable signal for 260 ms. Numeric readouts normally update every 250 ms with immediate updates for count, guidance, confidence, detection or targeted cue changes. Rep timing, joint range, tracking coverage, estimated time under tension, and the provisional form score come from workout telemetry v1. An unavailable score remains unavailable.

Voice is off by default. Use **Test voice** before starting. The browser must report an English system voice as local. No microphone is requested. Text and measurements remain available without speech. Enable counting, posture feedback or encouragement separately. The profile voice default enables counting and feedback. Current choices are remembered per profile in this tab when session storage is available. **Mute all** stops current speech and disables automatic cues.

Counting follows increases in the backend's confirmed total. It never estimates missing reps. At most three numbers wait up to 2.2 seconds behind active speech. One guidance cue can wait up to 3.5 seconds. A waiting correction or tracking cue gets priority after 1.2 seconds at the next eligible break. Guidance has a 1.6 second gap, a 12 second duplicate cooldown and a 10 second form, readiness or tracking cooldown. Form cues require 850 ms of consistent evidence. Encouragement occurs every five confirmed reps. Slow or stalled speech can skip expired announcements. Use the displayed count as the reference.

Reset, navigation, changing exercises and Stop cancel old speech. With audio enabled, a successfully finalized workout announces the measured total.

## Live frame timing

The preview plays independently of the analysis loop. The client samples a new camera frame only after the previous reply, including JPEG encoding in the outstanding work. The image fits within 640 × 480 at its original aspect ratio with JPEG quality 0.68. A matching frame ID, unchanged source dimensions and an age below 250 ms are required for tagged replies to paint. The overlay can lag the moving preview. No frames are interpolated or queued for later analysis.

The initial interval is 67 ms. Over 12 intervals with fresh person detections the client measures the camera frame counter excluding drops and the time from capture through handling the reply. At ≥20 camera FPS and mean cost ≤38 ms it requests a 44 ms interval (about 23 analyses/s). Staying there allows a mean of 44 ms. A slower window drops back to 67 ms. A single cost ≥67 ms, lost detection, stale reply, missing frame counter, recoverable frame error or reset restores the initial pace. A busy backend can always run slower. These budgets control client pacing only. An extra sample still costs another inference and JPEG transfer.

In the Vite development console enable verbose messages and filter for `[KineticEye live] frame timing`. `captureIntervalMs` is the target interval for the next sample. `analyzedFps` averages received analyses since the first response. The timing fields describe individual samples. `serverInferenceMs` is part of `serverProcessingMs`, which is part of `roundTripMs`. The remaining round trip includes scheduling, serialization and transport. `captureToOverlayDrawMs` includes capture, encoding, round trip and synchronous overlay work. It excludes camera sensor delay and display presentation. `overlayDrawMs` measures synchronous canvas drawing and related work. Compare runs on the same device, engine, camera and connection.

### Cloud comparison, 15 December 2026

Chromium, local MediaPipe CPU, Vite development mode, stationary synthetic 640 × 360 camera, 12 replies discarded then 9.5 seconds per condition. The test harness sampled existing timing counters on every reply. Baseline `7efe375` versus adaptive sampling. Times below are median / p95 in milliseconds for the 30 FPS input.

| Measure | Baseline | Adaptive |
| --- | ---: | ---: |
| Preview frames/s | 29.99 | 29.99 |
| Analyzed frames/s | 14.94 | 22.62 |
| Capture and JPEG | 2.5 / 4.9 | 5.0 / 7.3 |
| Backend inference | 20.55 / 28.82 | 19.29 / 24.56 |
| Backend processing | 21.68 / 30.12 | 20.39 / 25.48 |
| WebSocket round trip | 24.3 / 33.1 | 22.7 / 27.8 |
| Overlay draw | 0.2 / 0.3 | 0.2 / 0.3 |
| Capture through draw | 27.3 / 37.0 | 28.1 / 34.0 |

The 15 FPS source averaged 14.94 analyses/s in both runs. The 30 FPS source yielded 142 and 215 ordered draws with zero stationary counts. Numeric readout updates averaged 3.79/s in both runs. These short runs support more frequent sampling on capable devices. They do not establish lower latency, sustained thermal performance or physical tracking accuracy. The dominant measured processing cost was inference. Reducing image detail could affect confidence and eligibility, so image quality and resolution remain unchanged.

## Local offline rehearsal

1. Use [configuration A and the local frontend](EXHIBITION_ACCEPTANCE.md#2-a--stable-backend-in-vs-code-powershell) with installed dependencies, local MediaPipe assets, `KINETICEYE_AI_ENABLED=false`, both coaching providers off and `VITE_OFFLINE_DEMO=true` before Vite starts. The frontend flag skips optional Google Fonts. Keep the same browser origin for stored workouts. Keep the laptop on loopback.
2. Disconnect external internet while keeping localhost accessible. Reload the local page, open a guest session and test preview, live tracking, an authorized MP4, history, export and The Eye. The backend handles measurements and rule-based reports locally. Available local system voices can speak without a remote service. Ghost and practice still require eligible tracking. Gemini and external reference links need internet. With no provider or a failed provider call expect rule-based guidance and unchanged measurements.
3. Stop the backend and use **Competition demo → Cached demo results** in the loaded page. Explain that these are bundled earlier results. Local history and camera preparation can remain available, but new analysis and reports require the backend. Restart A and verify a fresh result. The frontend server is required for dependable reloads. A disconnected hosted page cannot perform new pose analysis on its own.

## Physical phone checks

A phone's loopback address points to the phone. A physical mobile test needs an approved secure origin with a reachable HTTPS API, WSS live endpoint and the exact permitted frontend origin. Do not expose the rehearsal backend publicly or bypass certificate checks. If secure access is unavailable, use the laptop and leave phone acceptance pending.

- On Android Chrome and iOS Safari test 320–430 px portrait and rotate to landscape. Tap every destination, including Settings and the demo. Confirm the result cards, upload picker and camera controls stay reachable.
- Deny camera access, allow it again, switch front/rear when offered, then start live. Check only one camera is active and that stopping releases it. Verify mirror, joint placement, readable angles and no stale skeleton after rotation or tracking loss.
- Count five controlled push-ups and five squats independently. Verify no extra count on standing elbow bends, an unfinished return or a tracking gap. Compare a recorded clip, saved history and a rule-based report. Log device, camera, actual count, stalls and heat after at least two minutes. Prefer a responsive preview and correct counts over any FPS target.

## Windows and macOS Chrome acceptance

1. Start the usual MediaPipe backend and frontend. Try push-up and squat on both sides at normal and narrow window sizes. Check that arcs stay centered and their labels remain readable with Mirror preview enabled.
2. Cover a required joint, move it near the edge, and turn away or use a front view. Check that unmeasured joints do not receive a form grade, stale overlays disappear, and guidance settles without flicker.
3. Select a local voice and rate, test readiness and five completed reps, then hold a repeatable form deviation. Check cue timing and verify Stop, Reset, navigation, and exercise switching clear speech. Test with voice disabled or a missing local voice.
4. Compare counts and joint angles with a labeled clip. Record `overlayDrawMs`, capture-to-overlay delay, and audio usability before judging live performance.
