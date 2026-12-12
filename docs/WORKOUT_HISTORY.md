# Local workout history and analytics

KineticEye uses IndexedDB in the browser. The repository keeps the latest 80 records per local profile, including explicitly saved partial sessions, and up to 40 available rep details per record. The finalized live response includes the available rep details. Older details may be omitted even though total repetitions are preserved. The storage envelope and telemetry schema have separate versions. Version 0 envelopes with compatible telemetry are normalized when read. Invalid records and unknown schema versions are skipped. Validation allowlists telemetry fields and bounds text, joint names and rep lists.

The guest workspace is shared by anyone using the same browser profile and origin. The demo flow uses a normalized email digest to select a separate local partition and remembers that choice in the current tab. The email and password are not sent to a server or saved by the workout repository. This is a prototype profile selector with no verified password, and anyone with the same email or access to browser storage can access that partition. No samples are inserted into genuine history. Prototype scenes elsewhere in the app are labeled as samples.

History belongs to the current browser profile and site origin, including its port. It does not sync to other browsers or computers. Browser data removal, private mode, quota limits and storage settings can remove or block access. A failed save retains its candidate in the analysis panel for retry until you reset, start a new analysis, or leave. No video, image, raw landmarks, coaching tokens, credentials or secrets are persisted. Analytics add no requests to the pose engine and history is never sent to a server.

## Session handling

- Live starts a unique session, waits for the existing ready message, and updates the current snapshot from accepted replies. Stop releases the camera and requests a final telemetry snapshot after any queued frame. The displayed duration ends at the last analyzed frame. Older servers without finalization support time out and can offer the most recent interim snapshot as a partial workout. Reset discards the current unsaved session and starts a new one after backend acknowledgment.
- A connection failure offers explicit partial saving only when a usable measured snapshot exists. Reset, starting another analysis, exercise changes and navigation discard unsaved snapshots. No completed or partial history is created just by receiving frame replies.
- Recorded analysis saves once after a successful, compatible telemetry response. Cancellation, failed uploads and older responses without compatible telemetry remain unsaved.
- Saves are unique by profile and session ID. IndexedDB serializes writes and applies retention within the save transaction. Confirmed deletion and Clear history affect only the active profile.

## Dashboard, filters and charts

Overview and trends use completed workouts only. The history list includes explicitly saved partials and lets you filter by exercise, source and inclusive local dates. The dashboard totals measured duration where available and reports the number of known durations. Streaks count consecutive local dates ending today or yesterday. Form series and averages are grouped by exercise and scoring version, and unavailable scores are omitted.

Charts use saved repetitions, duration, available score, tempo variation, joint-range variation and exercise distribution. Individual history details chart measured rep duration. New finalized sessions can also show measured joint-angle time series, with gaps and captured repetition boundaries. Older records remain readable. [Angle capture and practice](GHOST_TRAINER.md) There is no calorie estimate or physiological fatigue inference. Scores are provisional.

## Next integrations

`buildEyeContext` accepts the current workout, up to five relevant previous workouts from the same exercise, and optional goals or experience supplied by a caller. It includes coverage, limitations and recurring observations. Changes use a previous completed session with a matching source and engine/device, and score deltas also need matching scoring versions and available scores. The context omits identifiers, footage and landmarks and is prepared locally. `buildWorkoutReport` exposes the measured summary and deterministic advice for future export. Neither helper sends requests or generates a PDF.

## Chrome acceptance on Windows and macOS

1. Check that a fresh guest history has zero completed workouts. Analyze a permitted push-up or squat recording and check that Overview and My performance agree with the result, including a missing score when applicable. Reload and verify the record remains.
2. Finish a live workout, then start a new one and reset. Verify the saved record reflects only the finished session. During a separate live attempt, interrupt connectivity after measurements and verify the explicit partial option. A partial can appear in history without changing the completed totals.
3. Cancel a recorded upload and navigate away from an active attempt. Verify these create no new records. Try exercise, source and date filters, and compare per-rep timing against the saved details.
4. Use a separate demo email and check that its history is separate from guest and the first demo profile. Confirm deletion of a single record and clear only the active profile. Repeat using a temporary test profile.
