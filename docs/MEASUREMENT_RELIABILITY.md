# Tracking and measurement reliability

## Production decision

Live and recorded analysis retain the existing MediaPipe video-mode landmark smoothing. Adaptive EMA and One Euro are reproducible experiments in `tools/benchmark_tracking.py` and are never used by the workout pipeline. The diagnostic fixture run compares MediaPipe smoothing on and off, then applies each candidate to the unsmoothed detector stream separately. There is no filter stacking or predicted landmark position. The counting rules, default pose model, and measured angle inputs are unchanged.

Existing landmarks can jitter from low visibility, movement blur, side selection, and coordinate rounding after JPEG resize. Temporal filtering can add phase delay even if inference itself is fast. One-frame-in-flight scheduling means inference and connection round trips can reduce capture cadence. A resized video source invalidates the pending overlay transform, and frame-ID checks, duplicate suppression and the 250 ms expiry keep old poses from painting. Tracking-loss recovery also depends on the detector and the readiness gates.

In a Vite development session the live log separates capture/encoding, backend inference, total backend processing, round trip, and synchronous overlay drawing. The round trip outside server processing includes transport, queueing, serialization, and client event scheduling. Browser paint and camera exposure are outside these measurements. Production frames omit server timing metadata unless a client requests it.

## Reproduce the comparison

From the repository root with the existing environment, run:

```sh
python tools/benchmark_tracking.py
python tools/benchmark_tracking.py --fixture /workspace/shared/kineticeye-stationary-fixture.mp4
```

Use a stationary, consented local MP4 for the optional fixture argument. The synthetic benchmark uses elapsed intervals varying from 16 to 61 ms, deterministic noise, slow and fast motion, a step and an occlusion. RMS is scaled to a 640-pixel view. Step time is measured to the first reading at 90% of the target.

| Synthetic method | Stationary RMS px | Slow tracking RMS px | Fast tracking RMS px | Step to 90% ms | Median update µs, one landmark |
| --- | ---: | ---: | ---: | ---: | ---: |
| Unfiltered input | 5.28 | 4.54 | 5.05 | 1 | 0.09 |
| Adaptive EMA | 4.03 | 3.98 | 5.46 | 104 | 1.85 |
| One Euro | 2.31 | 7.87 | 22.99 | 104 | 2.27 |

Both candidates resumed from the first valid observation after the gap with zero residual offset from that observation. They clear state after a long interval, low-confidence point, or a supplied source, side, subject or session change. KineticEye does not identify subjects.

| Actual MediaPipe fixture method | Stationary 2D RMS px |
| --- | ---: |
| Existing MediaPipe smoothing | 0.903 |
| MediaPipe smoothing off, diagnostic only | 0.942 |
| Adaptive EMA on the unsmoothed stream | 0.917 |
| One Euro on the unsmoothed stream | 0.951 |

The fixture comparison used 30 frames and eight landmarks visible throughout all runs. Candidate processing took 31.11 µs median for EMA and 25.89 µs for One Euro over all visible landmarks. Both MediaPipe diagnostic configurations counted zero reps, with ten valid push-up angle samples and no valid squat angle samples. This stationary fixture cannot establish positive-rep accuracy, motion delay or physical webcam latency. Candidate outputs never enter the tracker or waveform.

## Measurement confidence and advanced details

The live interface distinguishes reliable side-view measurements, provisional frames, missing joints, low visibility, unsupported geometry and recognized incomplete cycles. Provisional or invalid frames retain a neutral measured skeleton where points exist. Rated colors, corrective arrows, Ghost Trainer and measured angle labels require reliable tracking. The counting thresholds and score formula stay as before. The UI distinguishes frames with visible supporting joints from frames with eligible exercise geometry.

New completed-rep summaries show mean duration, lowering and rising times, depth variability, and a trunk/hip alignment statistic. The metrics require at least 75% measured rep coverage. Duration and phase summaries additionally require trusted timestamps. Depth variability needs at least two eligible measurements and uses standard deviation. Push-up depth uses minimum elbow angle. Squat depth uses projected hip height relative to the knee. Estimated time under tension is a sum of completed cycle times and remains a timing proxy. Session-wide angle range includes eligible frames outside completed reps, and the individual rep ranges use each completed cycle.

The provisional within-session trend compares the first three and last three completed reps, requires at least six, and uses matching measured score components, the same tracked side, trusted timing and coverage within ten percentage points between windows. Incomparable results are shown as unavailable. A change in measured movement does not establish physiological fatigue. The deterministic Eye uses these limitations and continues to handle older records.

Bilateral differences, timing and symmetry remain unavailable. A visible far-side landmark in the supported side view does not establish comparable projection or reliable bilateral angles. Future evaluation needs a validated view that resolves both sides, sufficient visibility and synchronized, repeatable geometry. Counting remains in the supported side view.

## Retention and acceptance

At the default upper sampling rate, 600 samples cover roughly two minutes. The recorder keeps the latest window, including gaps, and reports the number of evicted samples. The waveform uses accepted exercise geometry and a 0.65 required-landmark visibility floor. The chart shows the actual retained time range and the selected joint's valid sample count. It also signals when the 50-marker limit removes boundaries within the visible range. No gaps are filled. Older history and cached demo packages remain readable.

On Windows and macOS Chrome, compare stationary, slow and fast consented push-ups and squats on both sides. Record capture-to-overlay delay, visible jitter, and count against a manual reference. Occlude one joint, change framing, mirror and resize, then check the neutral overlay and Ghost Trainer recovery. Run a session beyond two minutes and verify the retained range, gaps, boundaries and saved history after reload. Check partial and completed attempts, voice, cached demo, and no-key Eye reports. Cloud Chrome displayed the cached zero-rep report and the live practice, Ghost Trainer, correction and mirror controls. Camera motion, audio, and the long-session browser walkthrough remain pending.
