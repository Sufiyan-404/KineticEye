# KineticEye physical acceptance

Test by December 15 on the exact candidate revision. The developer records the revision, runs the Windows smoke and triages failures. Teammate 1 records and manually counts the consented push-up clips. Teammate 2 runs macOS Chrome, cross-checks labels and owns the offline demonstration rehearsal. Run all P0 and P1 rows before using a build for the December 17 competition.

| Priority | Steps | Expected result | Actual | Pass/fail | Severity if failed |
| --- | --- | --- | --- | --- | --- |
| 1 | Windows Dell, Chrome, local backend. Open Live workout and grant camera access. Stop, start again, then unplug or disable the camera during tracking. | One camera stream. Stop releases it. Lost camera exits live tracking. Retry works and no completed record is silently added. | ___ | ___ | P0 |
| 2 | Repeat webcam start, stop, permission denial and retry on macOS Chrome. | Controls recover, permission failure gives a useful message, and neither camera nor socket survives navigation. | ___ | ___ | P0 |
| 3 | At 1.5–2.5 m or a distance that fits the full body, record five complete side-view push-ups from each supported side. Include slow and controlled faster sets. | Counts match manually labeled completed cycles. A new side starts cleanly. | ___ | ___ | P0 |
| 4 | Repeat the five-rep procedure with squats, including standing start and return. | Counts match the label. Both supported sides work. | ___ | ___ | P0 |
| 5 | Try elbow bends while standing, walking, a stationary plank, a hip hinge, chair sit-to-stand and shallow movements. Add a second consenting person briefly in a separate clip. | Non-exercise movements produce zero exercise reps. Ambiguous two-person footage is flagged for triage if the tracker changes subject or counts. | ___ | ___ | P0 |
| 6 | Interrupt a rep with occlusion and repeat with an incomplete rep. Reset during a movement, then change exercises and start again. | Completed reps survive plain tracking loss. Partial cycles are discarded. Reset and exercise switch do not inherit counters or angles. | ___ | ___ | P0 |
| 7 | Move closer and farther, rotate away from a clear side view, then mirror and resize Chrome during accepted motion. | Framing reacts. The measured skeleton and angles follow video alignment. Old poses expire and uncertain joints stay neutral. | ___ | ___ | P1 |
| 8 | Enable Ghost Trainer and corrections during controlled and fast reps. Occlude a required joint. | The dashed reference stays visibly separate from the measured skeleton and hides on loss. Cues and directional arrows appear only where supported. | ___ | ___ | P1 |
| 9 | Enable a local voice. Repeat a form deviation, pause for loss, then Stop or navigate away during a cue. Disable voice and try again. | Cues respect cooldown and priority. Outdated cues stop and disabled voice is silent. Text remains available without a local voice. | ___ | ___ | P1 |
| 10 | Select a corrective practice drill. Complete fewer than four comparable reps, then rehearse a longer set and end one attempt early. Save exactly one result explicitly. | No comparison with insufficient coverage. Only the explicitly saved attempt appears in normal history. | ___ | ___ | P1 |
| 11 | Save a normal recorded workout, reload Chrome, enter a separate demo profile, then return. Test history deletion and clear-history confirmation only in a disposable profile. | One saved workout after reload. Separate profiles have separate results. Cancellation preserves records and confirmed deletion affects the chosen profile only. | ___ | ___ | P1 |
| 12 | Record over two minutes with varied cadence, a long occlusion and manual rep boundaries. Inspect the waveform after reload. | At most 600 samples by default. The displayed time range signals truncation, gaps are blank, and shown boundary markers match the retained data. Missing angles stay unavailable. | ___ | ___ | P1 |
| 13 | Open The Eye with zero reps and an unavailable score. Ask why, clear chat and switch profiles. Test a pain and diagnosis question. | Rule-based label, actual counts, unavailable score, no medical diagnosis, and no chat leakage between profiles. | ___ | ___ | P1 |
| 14 | Run a fresh demonstration with a consented positive-count MP4, generate a report, export JSON and reimport it in cached mode. | Fresh measurements match the labeled clip. Cached data is labeled previously analyzed. Neither appears in personal history. | ___ | ___ | P0 |
| 15 | Stop the local backend and open Cached demo. Disconnect Wi-Fi after dependencies are installed, then restart both local services from the commands below. | The cached report opens with no backend. Offline fresh analysis works on loopback after both services restart. | ___ | ___ | P0 |
| 16 | Open two live tabs, attempt a third, close the first two and retry. Cancel a long upload then immediately retry once its slot clears. | Live capacity is bounded and frees up. Cancelled upload has no completed workout, leaves no stuck slot, and a subsequent upload works. | ___ | ___ | P1 |
| 17 | On Windows and macOS Chrome, open push-up and squat preparation. Confirm no camera light or prompt on entry. Enable and allow the preview, try denial and retry, switch to a second device if available, then unplug it. Disable the preview or navigate to recorded or live analysis. | Both references stay readable. Names and status reflect browser access. Active camera tracks stop on switch, disable and navigation. Live waits for its own Start action and opens the selected camera. Placement, lighting and full-body visibility remain instructions. | ___ | ___ | P1 |

## Windows synchronization and startup

In **Warp PowerShell** from the verified checkout, check for local work before switching. This fast-forwards only and stops on divergence. The currently published checkpoint is Prompt 11, `777642c`. Prompt 12 must be approved and published before these commands can download it.

```powershell
Set-Location 'D:\Desktop\KineticEye-Cloud-Verified'
if (git status --porcelain) { throw 'Local changes detected. Preserve and review them before switching.' }
git fetch origin feat/phase-2-integration
if ($LASTEXITCODE -ne 0) { throw 'Fetch failed' }
git switch feat/phase-2-integration
if ($LASTEXITCODE -ne 0) { throw 'Switch failed' }
git pull --ff-only origin feat/phase-2-integration
if ($LASTEXITCODE -ne 0) { throw 'Fast-forward failed. Preserve the branch and report the divergence.' }
git log -1 --oneline
git status --short --branch
```

Use two **VS Code PowerShell** terminals. Install dependencies while online before rehearsal. These commands use the existing environment and leave hosted providers off.

```powershell
Set-Location 'D:\Desktop\KineticEye-Cloud-Verified\person2\src'
$env:KINETICEYE_AI_ENABLED = 'false'
$env:KINETICEYE_COACH_PROVIDER = 'off'
$env:KINETICEYE_ALLOWED_ORIGINS = 'http://127.0.0.1:5173,http://localhost:5173'
& 'D:\Desktop\KineticEye-Phase-2\.venv\Scripts\python.exe' -m uvicorn api_server:app --host 127.0.0.1 --port 8000 --ws-max-size 2097152 --ws-max-queue 4
```

```powershell
Set-Location 'D:\Desktop\KineticEye-Cloud-Verified\frontend'
$env:VITE_API_BASE_URL = 'http://127.0.0.1:8000'
$env:VITE_OFFLINE_DEMO = 'true'
pnpm dev --host 127.0.0.1 --port 5173 --strictPort
```

Open [local KineticEye](http://127.0.0.1:5173/) in Chrome. From a third terminal, run `Invoke-RestMethod 'http://127.0.0.1:8000/health'` and `Invoke-RestMethod 'http://127.0.0.1:8000/eye/status'`. Expect `healthy` and `hostedAvailable: False`. Stop services with Ctrl+C in their own terminal. [Equivalent macOS startup](COMPETITION_DEMO.md)

## Record and report

Use H.264 MP4, a stable side view and a full-body frame. Keep consented clips and raw camera footage local. For each run record the test row, revision, OS, Chrome version, device, camera orientation, exercise, manual rep timestamps, actual counts and pass/fail. Report the smallest reproducible steps, a sanitized console timing summary, and whether the same failure occurs after reload. Send the clip only if the participant explicitly approves sharing. Leave credentials and personal identifiers out of reports.
