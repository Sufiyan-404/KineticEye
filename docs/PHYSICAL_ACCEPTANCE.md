# KineticEye physical acceptance

Test the published competition candidate. Copy its full SHA from the latest approved publication report and record it with the device, browser and results. The developer runs Windows Chrome and triages failures. Teammate 1 records and labels push-ups and squats. Teammate 2 checks the labels independently and runs macOS Chrome. Start with P0 rows on both laptops, then complete P1 before competition use on December 17. Record unrun rows as **Pending**. The release-risk assessment is separate from this checklist.

| Test | Steps | Expected result | Actual | Pass/fail | Severity if failed |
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
| 11 | Save a normal recorded workout, reload Chrome, switch to a separate local profile, then return. Test history deletion and clear-history confirmation only in a disposable profile. | One saved workout after reload. Separate profiles have separate results. Cancellation preserves records and confirmed deletion affects the chosen profile only. | ___ | ___ | P1 |
| 12 | Record over two minutes with varied cadence, a long occlusion and manual rep boundaries. Inspect the waveform after reload. | At most 600 samples by default. The displayed time range signals truncation, gaps are blank, and shown boundary markers match the retained data. Missing angles stay unavailable. | ___ | ___ | P1 |
| 13 | In disposable profiles set Beginner + Improve form + 10 minutes and Regular practice + Stay consistent + 20 minutes. Ask the same exercise question in each. Open an actual saved workout, ask why its score is unavailable if applicable, then switch profiles. | Rule-based guidance reflects the current preferences and the selected measured record. Unavailable measurements stay unavailable. The prior profile’s chat and workout context do not carry over. | ___ | ___ | P1 |
| 14 | Run a fresh demonstration with a consented positive-count MP4, generate a report, export JSON and reimport it in cached mode. | Fresh measurements match the labeled clip. Cached data is labeled previously analyzed. Neither appears in personal history. | ___ | ___ | P0 |
| 15 | Stop the local backend and open Cached demo. Disconnect Wi-Fi after dependencies are installed, then restart both local services from the commands below. | The cached report opens with no backend. Offline fresh analysis works on loopback after both services restart. | ___ | ___ | P0 |
| 16 | Open two live tabs, attempt a third, close the first two and retry. Cancel a long upload then immediately retry once its slot clears. | Live capacity is bounded and frees up. Cancelled upload has no completed workout, leaves no stuck slot, and a subsequent upload works. | ___ | ___ | P1 |
| 17 | On Windows and macOS Chrome, open push-up and squat preparation. Confirm no camera light or prompt on entry. Enable and allow the preview, try denial and retry, switch to a second device if available, then unplug it. Disable the preview or navigate to recorded or live analysis. | Both references stay readable. Names and status reflect browser access. Active camera tracks stop on switch, disable and navigation. Live waits for its own Start action and opens the selected camera. Placement, lighting and full-body visibility remain instructions. | ___ | ___ | P1 |
| 18 | Create a fictional local profile with optional details and another with empty details. Save and reload. Edit measurements and turn reduced motion, Ghost Trainer and voice on or off. Open Live workout and check defaults before enabling the camera. | Dashboard opens the saved profile, new histories start at zero, optional details can be cleared, and preferences persist. Live starts with the selected Ghost Trainer and supported local voice defaults. Reduced motion takes effect. | ___ | ___ | P1 |
| 19 | Save one workout in each of two disposable profiles. Cancel deletion once, export one profile’s JSON, then confirm deletion of its profile. Reopen and reload the other profile. | Cancel leaves data intact. Export contains only the current profile and structured workouts. Confirmed deletion removes only that profile and its history. The other profile, its preferences and workout survive reload. | ___ | ___ | P1 |
| 20 | In the original browser and origin, check a known old demo history if one is available. Try an unknown fictional identifier in **Recover earlier local workout history**. | Existing workout rows can be recovered under their original profile. Unknown identifiers do not create or merge histories. Mark legacy-positive recovery Pending on hardware with no prior data. | ___ | ___ | P1 |

## Synchronize the candidate without overwriting local work

Run only with an existing KineticEye checkout. Both sequences stop for local edits, a moved remote branch, or divergence. They do not reset local commits. Use the known Windows checkout in Warp PowerShell. On macOS, open Terminal in your KineticEye checkout root before running the block.

### Windows · Warp PowerShell

```powershell
Set-Location 'D:\Desktop\KineticEye-Competition' -ErrorAction Stop
$expected = Read-Host 'Approved competition SHA (40 hex digits)'
if ($expected -notmatch '^[0-9a-f]{40}$') { throw 'Invalid SHA' }
$changes = git status --porcelain
if ($LASTEXITCODE -ne 0 -or $changes) { throw 'Check the checkout or preserve local changes first.' }
git fetch origin refs/heads/feat/competition-ai-integration:refs/remotes/origin/feat/competition-ai-integration
if ($LASTEXITCODE -ne 0) { throw 'Fetch failed.' }
$remote = git rev-parse origin/feat/competition-ai-integration
if ($LASTEXITCODE -ne 0 -or $remote -ne $expected) { throw 'Remote is not the reviewed candidate.' }
git switch feat/competition-ai-integration
if ($LASTEXITCODE -ne 0) { throw 'Switch failed.' }
git merge --ff-only $expected
if ($LASTEXITCODE -ne 0) { throw 'Local branch diverged. Preserve it for review.' }
$head = git rev-parse HEAD
if ($LASTEXITCODE -ne 0 -or $head -ne $expected) { throw 'Local HEAD is not the reviewed candidate.' }
git status --short --branch
```

### macOS · Terminal

Run inside a subshell so an error exits only this command block.

```sh
(
  set -eu
  printf 'Approved competition SHA (40 hex digits) '
  read -r expected
  printf '%s\n' "$expected" | grep -Eq '^[0-9a-f]{40}$' || exit 1
  changes=$(git status --porcelain)
  test -z "$changes" || { echo "Preserve local changes first."; exit 1; }
  git fetch origin refs/heads/feat/competition-ai-integration:refs/remotes/origin/feat/competition-ai-integration
  test "$(git rev-parse origin/feat/competition-ai-integration)" = "$expected" || {
    echo "Remote is not the reviewed candidate."; exit 1;
  }
  git switch feat/competition-ai-integration
  git merge --ff-only "$expected"
  test "$(git rev-parse HEAD)" = "$expected" || {
    echo "Local HEAD is not the reviewed candidate."; exit 1;
  }
  git status --short --branch
)
```

## Start Chrome acceptance

Reuse existing installations. Check [Mac compatibility](EXHIBITION_ACCEPTANCE.md) first. On a compatible new machine, install the existing Python requirements and use `pnpm install --frozen-lockfile` in `frontend` while online. Restart both processes and reload the browser after synchronization so The Eye frontend and backend run the same revision. Use the same literal frontend URL throughout to see the same browser storage.

Use two **VS Code PowerShell** terminals. These commands use the existing Windows environment and leave hosted providers off.

```powershell
Set-Location 'D:\Desktop\KineticEye-Competition\person2\src'
$env:KINETICEYE_AI_ENABLED = 'false'
$env:KINETICEYE_EYE_PROVIDER = 'off'
$env:KINETICEYE_POSE_ENGINE = 'mediapipe'
$env:KINETICEYE_COACH_PROVIDER = 'off'
$env:KINETICEYE_ALLOWED_ORIGINS = 'http://127.0.0.1:5173,http://localhost:5173'
& 'D:\Desktop\KineticEye-Phase-2\.venv\Scripts\python.exe' -m uvicorn api_server:app --host 127.0.0.1 --port 8000 --ws-max-size 2097152 --ws-max-queue 4
```

```powershell
Set-Location 'D:\Desktop\KineticEye-Competition\frontend'
$env:VITE_API_BASE_URL = 'http://127.0.0.1:8000'
$env:VITE_OFFLINE_DEMO = 'true'
pnpm dev --host 127.0.0.1 --port 5173 --strictPort
```

Open [local KineticEye](http://127.0.0.1:5173/) in Chrome. From a third terminal, run `Invoke-RestMethod 'http://127.0.0.1:8000/health'` and `Invoke-RestMethod 'http://127.0.0.1:8000/eye/status'`. Expect `healthy` and `hostedAvailable: False`. Stop services with Ctrl+C in their own terminal.

For macOS, open two Terminal windows in the checkout root. If your existing Python environment lives elsewhere, substitute its Python executable in the first command.

```sh
cd person2/src
KINETICEYE_AI_ENABLED=false KINETICEYE_EYE_PROVIDER=off KINETICEYE_COACH_PROVIDER=off KINETICEYE_POSE_ENGINE=mediapipe \
  KINETICEYE_ALLOWED_ORIGINS=http://127.0.0.1:5173,http://localhost:5173 \
  ../../.venv/bin/python -m uvicorn api_server:app --host 127.0.0.1 --port 8000 --ws-max-size 2097152 --ws-max-queue 4
```

```sh
cd frontend
VITE_API_BASE_URL=http://127.0.0.1:8000 VITE_OFFLINE_DEMO=true \
  pnpm dev --host 127.0.0.1 --port 5173 --strictPort
```

On macOS, verify with `curl -fsS http://127.0.0.1:8000/health` and `curl -fsS http://127.0.0.1:8000/eye/status`. Open [local KineticEye](http://127.0.0.1:5173/) in Chrome and use a disposable local profile. Run one fresh demo and open an exported cached report before disconnecting Wi-Fi to test true offline startup. [Demo controls](COMPETITION_DEMO.md)

## Reproducible counting evaluation

1. Obtain consent before recording. Use H.264 MP4, one subject, a stable side-view camera and full-body framing. Keep raw footage local. Assign each clip a neutral ID and record its SHA-256 so both testers use the same file. Include exercise, visible side, cadence, resolution and frame rate without naming the participant.
2. Record two clips of five intended complete reps for each combination of exercise (push-up and squat), side (left and right) and cadence (slow and controlled faster). This produces 16 positive clips. Label what actually happened, since a planned five-rep set can contain an incomplete cycle. Record separate zero-rep controls for standing elbow bends, walking, a stationary plank, hip hinge, chair transition, shallow movements and interrupted reps. Keep any consented multi-person case as a separately reported challenge clip with a designated subject.
3. Have two testers independently mark times when each full cycle completes before looking at KineticEye output. A push-up starts in a stable top position and returns to it after a full lowering and press. A squat starts upright and returns to standing after a full descent and ascent. Do not count partial attempts. Resolve disagreements by reviewing the clip together. List unresolved clips separately with the reason and retain them for triage.
4. On each laptop, analyze the same files with the correct exercise selected and default settings. Record one cold run and run each file again without changing the configuration. Keep separate results for each OS and pass. Then have a teammate count a short live set of each exercise on each laptop. Record live results separately from video upload results.
5. For each group report exact matches out of eligible clips, total labeled and app counts, and the sum of absolute per-clip count errors. Keep zero-rep controls separate and report both the number of controls with false counts and the total false counts. Report repeat-run disagreements. Compare time markers only when the app actually displays them for that clip and report discrepancies in seconds. A mismatch on a clear positive or negative control blocks acceptance until triaged.

Use one row per run with this header. Keep raw clips and optional screen recordings out of Git. Share a recording only with separate participant permission.

```text
revision,os,chrome,hardware,test_or_clip_id,sha256,live_or_upload,exercise,side,cadence,run,labeled_rep_times,labeled_count,app_count,pass_fail_pending,notes
```

For visual or audio failures, note the step, whether it repeats after reload, and the sanitized timing or screen evidence that shows it. No exercise-accuracy results are claimed until the team completes these runs.
