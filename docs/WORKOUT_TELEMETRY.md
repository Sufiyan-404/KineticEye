# Squats and workout telemetry

Choose **Push-up** or **Bodyweight squat** in either measured workout panel. The exercise library opens the selected exercise in live or recorded mode. Both use the stable MediaPipe detector and the existing anatomical pixel-space landmarks. Push-up posture thresholds and legacy CSV columns are unchanged. Extended telemetry applies to live and API video analysis.

## Side-view squat rules

The tracker requires a usable shoulder, hip, knee and ankle on one side. It checks landmark visibility, frame boundaries, plausible projected limb proportions and an upright starting stance. If both sides are available and both projected shoulder and hip spans are broad, it asks for a side view. It measures projected knee flexion, hip flexion, trunk inclination, pelvis lowering relative to the ankle, and hip height relative to the knee. It requires stable standing, measured descent, a brief bottom dwell, measurable ascent and a stable full return. Distances are ratios of the projected leg length, and elapsed time is measured in seconds.

The JSON setting `KINETICEYE_SQUAT_RULES` accepts numeric overrides defined in `SquatRules`. Use calibrated recordings before changing the defaults.

| Gate | Default |
|---|---|
| Required joint visibility | 0.55 |
| Standing knee and hip angles | At least 155° and 145° |
| Descent | Knee at most 145° and measurable hip lowering |
| Bottom | Knee at most 115°, hip at most 145°, hip lowers at least 22% of leg length, hip at most 18% of leg length above the knee |
| Return | Standing angles and hip height within 12% of the starting height |
| Stability and timing | 120 ms standing acquisition, 75 ms phase dwell, 240 ms minimum descent and ascent, 600 ms minimum complete movement |
| Continuity | 13% foot drift, 38% hip jump, 600 ms gap, or a tracked-side or source-size change discards a partial cycle |
| Ambiguous holds | Bottom hold over 1.8 s or a cycle over 9 s discards the partial cycle |
| Trunk observation | Above 48° from vertical in the side-view image |

A shallow or interrupted cycle contributes no completed rep, timing, or estimated time under tension. Completed reps survive a tracking interruption. Moderate trunk lean can count and produce a form observation. Forward knee travel alone is not a fault. A chair-assisted rep with the same observed geometry can still look like a squat. Tracked-side and geometric changes can signal a subject switch; the detector cannot identify people. Foreshortening, camera tilt, loose clothing, occlusion, and very fast or unusually slow movements can reduce recall. The projected view cannot support reliable 3D depth, bilateral symmetry, heel elevation, or injury assessment.

## Workout schema v1

`POST /analyze-video?exercise=squat` returns `form_feedback.workout`. Live analysis at `/ws/live?exercise=squat` adds `exercise` and periodic `workout` snapshots. Omit the query parameter for push-ups. The previous push-up response fields, coaching, reset, frame IDs and overlay transport remain available. Hosted coaching has no squat integration.

The result includes `schema_version`, exercise, actual pose engine/device, completed count, duration, estimated time under tension, angle ranges, recent rep records, observations, continuity and missing-measurement indicators, score and scoring coverage, and limitations. Each rep has source frame indexes, duration, lowering and rising timing, joint range, depth, observations, and provisional score components where reliable. Recorded results include at most 50 rep details and each live snapshot includes the latest five. `repetitions_omitted` shows how many details are outside the payload. Aggregates retain completed reps outside that window. Results contain no media, landmarks, or personal data.

- Session duration runs from first to last analyzed frame. Live uses the server monotonic time on receipt. Video uses advancing decoder presentation timestamps. With unavailable or non-advancing timestamps it uses the source frame index and metadata FPS, with a 30 FPS fallback for missing metadata. Source frames skipped by sampling retain their time gaps.
- Lowering runs from the last stable top to the first confirmed bottom. Rising runs from the observed departure from the bottom to the first confirmed return. A rising interval with too few observations is unavailable. Estimated time under tension is the sum of completed cycle durations, including bottom holds. It measures elapsed movement time.
- Tracking coverage is the fraction of analyzed frames with a required visible joint chain. Eligibility has a separate frame count. Confidence is the mean of the weakest required MediaPipe visibility values across tracked frames. Duration and primary joint range consistency use population standard deviation divided by the mean, available after two samples. The form trend is the last three minus the first three available scores after six scored reps. It cannot establish fatigue.

### Provisional score

The `KINETICEYE_SCORE_RULES` JSON setting can override the documented defaults. Each component is linear between its goal and lower scoring bound, then clipped to 0–100.

| Component | Weight | Push-up | Squat |
|---|---:|---|---|
| Depth | 50% | Minimum elbow angle, 90° goal and 110° lower scoring bound | Projected hip above knee, 0 leg-length ratio goal and 0.18 lower scoring bound |
| Alignment | 30% | Minimum hip angle, 160° goal and 125° lower scoring bound | Maximum trunk inclination, 40° goal and 65° lower scoring bound |
| Tempo | 20% | The shorter measured lowering or rising phase reaches full points at 0.40 s | Same rule |

Missing components are excluded and their weights are redistributed over the available components. Rep scoring needs 65% eligible sample coverage and at least 70% of component weight present. The session averages available rep scores and requires at least 65% tracked frames and 65% scored reps. If data is inadequate the score is null with `score_status: insufficient_data`. The score measures only these provisional rules. Future coaching should consume it as a measured result.

## Physical acceptance

On each team laptop, record manually labeled side-view sets from both sides and compare live and uploaded counts and timing. Include shallow reps, step-away/occlusion, walking, curls, hip hinges, and a chair sit and stand. Check readiness, visual form guidance, session reset, cancel/retry, and score visibility with poor tracking. Repeat the existing push-up checks on the same stable MediaPipe environment. Use labeled movements to calibrate thresholds before using a score or narrated form cue in a demo.
