# Ghost Trainer, corrective practice, and measured angles

## Live reference

Enable **Ghost Trainer reference** in the live coaching controls. The dashed blue reference is illustrative. The ordinary measured skeleton retains its existing visibility, colors and angle labels. The reference uses the existing rule-based phase and selected anatomical side, with a 0.65 required-landmark visibility gate. The client checks valid source geometry and the existing 250 ms overlay expiry. It clears immediately on loss, stale frames or resizing, and shares the video's contain-fit scaling and mirror transform.

Both exercises show starting/standing, lowering/descent, bottom, and rising/ascent poses. The push-up reference fits measured limb lengths to a side-view construction anchored to the visible wrist and ankle. A phase-specific arm-reach ratio bends the reference elbow by a conservative illustrative amount. The squat reference uses measured shin, thigh and torso lengths, an ankle anchor and a clear heel-to-toe orientation. Conservative pitches describe an illustrative standing, halfway, or bottom pose. Incompatible distances, low confidence, unsupported side views and off-frame geometry suppress the reference. The defaults live in `referenceSettings` and do not change detection, phase, counting or score thresholds. This is 2D coaching guidance. It cannot assess symmetry, define an ideal pose, or infer injury risk.

**Targeted correction guidance** adds a stable selected measured cue. Existing colors highlight the affected region. When a push-up hip deviation is measurable and the shoulder-to-ankle line has a clear direction, a small arrow points toward that line. The arrow is suppressed for a small, uncertain or missing displacement. Other corrections use the measured region and text. A cue requires 260 ms of consistent evidence and clears on tracking loss.

## Corrective practice

Select a drill under **Session focus** before starting the camera. Choose alignment or controlled lowering for push-ups, or comfortable depth or trunk control for squats. A matching observed form note from a finalized normal workout can also suggest a drill. The normal camera readiness checks and rule-based feedback apply. Enable the reference when useful. Stop if you feel significant pain.

The summary uses completed measured repetitions. A comparison requires at least four retained reps with the selected metric and at least 75% per-rep tracking coverage. It compares the first two and last two qualifying values and reports the measurement change without inferring overall improvement. Interrupted attempts remain unsaved. A finalized drill enters workout history only through **Save practice as a workout**.

## Angle capture and analytics

The same MediaPipe measurements feed a bounded series at up to 5 Hz by default. Configure `KINETICEYE_ANGLE_SAMPLE_HZ` (1–10) and `KINETICEYE_ANGLE_MAX_SAMPLES` (20–900, default 600) on the backend. The storage window retains the most recent samples. The actual rate can be lower than the requested rate and time intervals can vary. Live uses the monotonic time at server frame receipt. Recorded analysis uses accepted video presentation timestamps. If its decoder provides non-increasing or unavailable timestamps, the series skips those values and marks a gap. Existing counting timestamp fallback stays independent.

Push-ups capture elbow and hip angles. Squats capture knee, hip and trunk inclination. Optional `angle_series` v1 records elapsed timestamp, joint values, validity and per-joint break flags for tracking changes, stale gaps or discontinuities. Start and end markers use the counter's actual completed rep timings where trusted and retained. Finalized live and recorded sessions return the series. Interim live snapshots and disconnected partials omit it to keep frame replies small. The browser stores numerical values and markers only. No raw landmarks, video, or time series are sent to hosted AI. Older workout and demo packages remain compatible. A large demo export can omit the optional series to stay within its 128 KiB package limit. Personal history keeps its own bounded series.

Open **My performance**, expand a workout, and choose a joint. The graph shows actual sampled angles against elapsed time. Solid lines connect only consecutive valid samples of that joint. Gaps are left blank, and the text alternative lists recent values and captured markers. The view cannot recover unsupported or missing measurements.

## Physical acceptance before the competition

On Windows and macOS Chrome, compare both supported sides at each phase, then mirror the preview and resize the window. Check that measurement and reference stay distinct and that the reference and arrows disappear with occlusion or a stale frame. Check that no arrow is shown for an unclear direction. Complete and interrupt both exercise drills, verify none save automatically, and explicitly save one. Check waveforms against a labeled consented clip, including timing gaps and repetition boundaries. Confirm normal webcam, voice, recorded analysis and cached demo behavior with Ghost Trainer disabled.
