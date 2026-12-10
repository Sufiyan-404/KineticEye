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

Framing feedback uses visible required joints close to the image edge, missing required joints, and backend posture or readiness states. A new warning needs 220 ms of consistent evidence and recovery to ready or active needs 380 ms. The live readout updates at most every 250 ms outside repetition and guidance transitions. Rep timing, joint range, tracking coverage, estimated time under tension, and the provisional form score come from workout telemetry v1. An unavailable score remains unavailable.

Voice coaching is off by default. It uses a system voice marked local by the browser through the Web Speech API. A missing local voice leaves text guidance available. Optionally choose a voice and rate. No microphone is requested. The queue holds one pending cue and prioritizes tracking over corrections, milestones, and readiness. Stop cancels old speech and can announce the final measured rep count. Reset, navigation, and changing exercises cancel old speech. A form cue needs 850 ms of consistent evidence, milestones occur every five reps, and queued cues expire after 3.5 s. The global gap is 1.6 s, duplicate cooldown is 12 s, and ready, tracking, and form cooldowns are 10 s each. These settings live in `VOICE_POLICY`.

The websocket still keeps one JPEG in flight, rejects mismatched frame IDs, and expires the skeleton at 250 ms. The canvas draws against the same frame and does not submit more inference requests. Development timing now includes `overlayDrawMs`, the synchronous canvas draw time. Browser paint, presentation latency, and speech timing still require laptop measurements.

## Windows and macOS Chrome acceptance

1. Start the usual MediaPipe backend and frontend. Try push-up and squat on both sides at normal and narrow window sizes. Check that arcs stay centered and their labels remain readable with Mirror preview enabled.
2. Cover a required joint, move it near the edge, and turn away or use a front view. Check that unmeasured joints do not receive a form grade, stale overlays disappear, and guidance settles without flicker.
3. Select a local voice and rate, test readiness and five completed reps, then hold a repeatable form deviation. Check cue timing and verify Stop, Reset, navigation, and exercise switching clear speech. Test with voice disabled or a missing local voice.
4. Compare counts and joint angles with a labeled clip. Record `overlayDrawMs`, capture-to-overlay delay, and audio usability before judging live performance.
