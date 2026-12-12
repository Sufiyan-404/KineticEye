# Exhibition rehearsal · Windows

**Use A for the demonstration.** Run MediaPipe CPU and rule-based coaching on the Dell, on loopback, with one tab and one backend worker. Have a consented recording and the loaded cached demo ready. Keep B optional for a single free Gemini test. Keep C for private experiments pending licensing and physical checks.

## 1. Get the approved branch in Warp PowerShell

Stop both servers with Ctrl+C first. This fetches the private competition branch and refuses divergence, local edits and the wrong branch. No patch or reinstall is required. The published 17C checkpoint is `05f0d5c3fa0300a879bac87652f53c8c04aee001`. Until 17D is reviewed and published, Git will not supply its orientation fix, visible selector or start notices. On 17C expand **Advanced pose settings**. After a future approval rerun this block and compare the printed SHA with that publication report before testing the new changes.

```powershell
Set-Location -LiteralPath 'D:\Desktop\KineticEye-Competition' -ErrorAction Stop
$branch = 'feat/competition-ai-integration'
$actual = git branch --show-current
if ($LASTEXITCODE -or $actual -ne $branch) { throw 'Stop. Check the competition branch.' }
$dirty = git status --porcelain
if ($LASTEXITCODE -or $dirty) { throw 'Stop. Preserve local work first.' }
git fetch origin "refs/heads/$branch"
if ($LASTEXITCODE) { throw 'Fetch failed' }
$head = git rev-parse FETCH_HEAD
git merge-base --is-ancestor 05f0d5c3fa0300a879bac87652f53c8c04aee001 $head
if ($LASTEXITCODE) { throw 'Unexpected remote history' }
git merge --ff-only $head
if ($LASTEXITCODE -or (git rev-parse HEAD) -ne $head) { throw 'Stop. Local and remote tips differ.' }
git log -1 --format='%H %s'
```

## 2. A · Stable backend in VS Code PowerShell

Open a fresh terminal. Keep it running. Use the same browser and exact address throughout. A new origin or private window has separate history.

```powershell
Set-Location -LiteralPath 'D:\Desktop\KineticEye-Competition' -ErrorAction Stop
$mp = 'D:\Desktop\KineticEye-Phase-2\.venv\Scripts\python.exe'
& $mp -m pip check
if ($LASTEXITCODE) { throw 'Check the stable environment' }
Remove-Item Env:GEMINI_API_KEY,Env:GROQ_API_KEY -ErrorAction SilentlyContinue
$env:KINETICEYE_AI_ENABLED = 'false'
$env:KINETICEYE_EYE_PROVIDER = 'off'
$env:KINETICEYE_COACH_PROVIDER = 'off'
$env:KINETICEYE_POSE_ENGINE = 'mediapipe'
$env:KINETICEYE_POSE_FALLBACK = 'none'
$env:KINETICEYE_ALLOWED_ORIGINS = 'http://127.0.0.1:5173,http://localhost:5173'
$env:KINETICEYE_VIDEO_MAX_EDGE = '0'
$env:KINETICEYE_VIDEO_TARGET_FPS = '0'
$env:KINETICEYE_PUSHUP_RULES = '{}'
$env:KINETICEYE_SQUAT_RULES = '{}'
$env:KINETICEYE_SCORE_RULES = '{}'
& $mp -m uvicorn --app-dir person2/src api_server:app --host 127.0.0.1 --port 8000 --ws-max-size 2097152 --ws-max-queue 4
```

## 3. Frontend in a second VS Code terminal

Use the installed Vite executable. If health fails, read the backend terminal first.

```powershell
Set-Location -LiteralPath 'D:\Desktop\KineticEye-Competition\frontend' -ErrorAction Stop
$env:VITE_API_BASE_URL = 'http://127.0.0.1:8000'
$env:VITE_OFFLINE_DEMO = 'true'
Invoke-RestMethod "$env:VITE_API_BASE_URL/health"
Invoke-RestMethod "$env:VITE_API_BASE_URL/pose-engines" | ConvertTo-Json -Depth 4
Invoke-RestMethod "$env:VITE_API_BASE_URL/eye/status"
& .\node_modules\.bin\vite.cmd --host 127.0.0.1 --port 5173 --strictPort
```

Open [the app](http://127.0.0.1:5173) in Chrome. Choose **Start your journey → Continue as guest**. Use a disposable browser profile for deletion tests. Local profiles are visible to others using the browser. Save only consented sessions. If the wrong engine appears, stop and refresh after restarting the right backend.

## 4. B · Optional Gemini smoke

Use only a verified free-only project without billing. If unsure, stay in A. The previous Windows smoke succeeded. No repeat is needed to run the exhibition. Use a fresh guest session, with no personal workouts. Make the blank MP4 in a third terminal and upload it under **Analyze video → Push-up → MediaPipe** while A is running.

```powershell
$mp = 'D:\Desktop\KineticEye-Phase-2\.venv\Scripts\python.exe'
$blank = Join-Path $env:TEMP ('ke-blank-' + [guid]::NewGuid().ToString('N') + '.mp4')
& $mp -c "import cv2,numpy as np,sys; w=cv2.VideoWriter(sys.argv[1],cv2.VideoWriter_fourcc(*'mp4v'),15,(320,240)); assert w.isOpened(); f=np.zeros((240,320,3),np.uint8); [w.write(f) for _ in range(30)]; w.release()" $blank
if ($LASTEXITCODE) { throw 'Could not make the synthetic clip' }
Write-Output $blank
```

Stop A using Ctrl+C. In that **same backend terminal**, paste the whole block while the clipboard holds the commands. Once the prompt appears, copy only the key and press Enter. Disable clipboard sync/history and screen sharing first. The script clears the current clipboard, which cannot erase prior clipboard history.

```powershell
Remove-Item Env:GEMINI_API_KEY -ErrorAction SilentlyContinue
try {
    $null = Read-Host 'Copy only your free project key now, then press Enter'
    $secret = ([string](Get-Clipboard -Raw)).Trim()
    Set-Clipboard -Value ' '
    if (!$secret -or $secret -match '\s') { throw 'Invalid clipboard content' }
    $env:GEMINI_API_KEY = $secret
    $secret = $null
    $env:KINETICEYE_AI_ENABLED = 'true'
    $env:KINETICEYE_EYE_PROVIDER = 'gemini'
    $env:KINETICEYE_GEMINI_MODEL = 'gemini-3.5-flash-lite'
    $env:KINETICEYE_GEMINI_FREE_TIER_CONFIRMED = 'true'
    $env:KINETICEYE_AI_DAILY_REQUESTS = '1'
    $env:KINETICEYE_AI_REQUESTS_PER_MINUTE = '10'
    $env:KINETICEYE_AI_TOKENS_PER_MINUTE = '30000'
    $env:KINETICEYE_AI_OUTPUT_TOKENS = '1024'
    $env:KINETICEYE_COACH_PROVIDER = 'off'
    $env:KINETICEYE_POSE_ENGINE = 'mediapipe'
    & $mp -m uvicorn --app-dir person2/src api_server:app --host 127.0.0.1 --port 8000 --ws-max-size 2097152 --ws-max-queue 4
} finally {
    $secret = $null
    Remove-Item Env:GEMINI_API_KEY,Env:KINETICEYE_GEMINI_FREE_TIER_CONFIRMED -ErrorAction SilentlyContinue
    $env:KINETICEYE_AI_ENABLED = 'false'
    $env:KINETICEYE_EYE_PROVIDER = 'off'
}
```

Reopen **The Eye**, select the blank workout and generate a report without consent. Expect rule-based guidance, zero reps, about 1.933 s and no score. Read the disclosure. If you consent, check the Gemini box and generate once. Check for Gemini-assisted guidance and identical measured facts. Revoke and confirm rule-based guidance. A fallback is safe but does not pass the assisted check. Check [sanitized outcomes](THE_EYE.md) and return to A. Never share keys, full logs or personal exports. One hosted attempt applies per backend process until the UTC day resets. A restart resets in-memory budgets. Avoid retries and parallel workers.

## 5. C · Optional private CPU profiles

Stop the backend. Use a fresh terminal. Keep `openvino` for OpenVINO CPU 320 or change only `$device` to `'cpu'` for PyTorch CPU 320. Reuse existing weights. Never export over the validated model.

```powershell
Set-Location -LiteralPath 'D:\Desktop\KineticEye-Competition' -ErrorAction Stop
$yp = '.\.venv-yolo\Scripts\python.exe'
& $yp -m pip check
if ($LASTEXITCODE) { throw 'Use A until the experimental environment is repaired' }
$device = 'openvino'
$path = if ($device -eq 'openvino') { 'weights\yolo26n-pose_openvino_model' } else { 'weights\yolo26n-pose.pt' }
$env:KINETICEYE_YOLO_MODEL = (Resolve-Path -LiteralPath $path -ErrorAction Stop).Path
$env:KINETICEYE_YOLO_DEVICE = $device
$env:KINETICEYE_YOLO_IMGSZ = '320'
$env:KINETICEYE_YOLO_HALF = '0'
$env:KINETICEYE_POSE_ENGINE = 'yolo'
$env:KINETICEYE_POSE_FALLBACK = 'none'
$env:YOLO_OFFLINE = 'true'
$env:YOLO_AUTOINSTALL = 'false'
$env:OPENVINO_TELEMETRY_OPTOUT = '1'
Remove-Item Env:GEMINI_API_KEY,Env:GROQ_API_KEY -ErrorAction SilentlyContinue
$env:KINETICEYE_AI_ENABLED = 'false'
$env:KINETICEYE_EYE_PROVIDER = 'off'
$env:KINETICEYE_COACH_PROVIDER = 'off'
& $yp -c "import openvino as ov; print(ov.Core().available_devices)"
& $yp -m uvicorn --app-dir person2/src api_server:app --host 127.0.0.1 --port 8000 --ws-max-size 2097152 --ws-max-queue 4
```

The enumeration is optional for PyTorch. A GPU entry alone does not establish Iris Xe inference. This OpenVINO adapter selects CPU. Refresh the app. Select the exercise first, then **Pose engine → YOLO26n-Pose** in each panel. Confirm the completed result says `openvino:cpu` or `cpu` as appropriate. The default selection and the competition demo still use MediaPipe. A missing profile, initialization failure or mid-session error calls for a fresh attempt in A.

## 6. Physical checks and fallback

1. **Recordings.** Keep files local. Under Analyze video, select Push-up and run VIDEO 1 through 6 individually in A, then C if available. Use **Analyze another video** each time. Log detected frames, tracking coverage, reps, duration, depth observations and score. For private timing detail use [offline calibration](POSE_CALIBRATION.md). After 17D the Cloud reference is 2, 7, 10, 0, 0, 10 for both profiles. Only VIDEO 3 has a confirmed count, eleven visible returns including the clipped opening. Do not grade the other five against model outputs.
2. **New controlled sets.** From a steady side view include wrists, shoulders, hips, knees, ankles and feet. Record before movement, hold the supported top or standing for about a second and finish the last return before stopping. Record five controlled push-ups and five comfortable bodyweight squats separately. Repeat in Live workout after **Ready to begin**. Have an observer mark each starting hold, low point, return and interruption independently. Stop for discomfort. Log any discrepancy, including fast, slow and paused cycles. Recheck both portrait and landscape exports of a single set. Confirm upright playback and preserved timing.
3. **Controls.** Try stationary plank, standing elbow bends, stepping in and out, one shallow motion that stays above the phase gate, then an unfinished descent. A missing return or invalid start must not add a count. A completed push-up cycle may miss the separate 90° rule. Briefly obscure required joints during a descent, then return and hold the start again. Check that the gap did not create a count and earlier counts remain. Deny camera access once, allow it again in site settings, then try reset, stop, restart and a camera disconnection. No stale overlay or automatic save of a failed session.
4. **Alignment and feedback.** Test the selected camera, both mirror settings, window resizing and browser zoom. Check wrist, elbow, knee and ankle placement at rest and through slow movements. Look for lag or drift, particularly after occlusion. In Chrome DevTools Console on the Vite dev server, inspect local frame timing and capture-to-overlay age. Record the first ready delay, typical analyzed FPS and stalls over two minutes. Do not equate camera FPS with inference throughput. Enable a local voice, then disable, reset and switch exercises. Check for obsolete or repeated cues. Verify the dashed illustrative Ghost follows phase and hides on uncertain tracking. YOLO squat Ghost must remain unavailable. Test corrective practice with four or more qualifying reps. Check first-two and last-two means and save only by choice.
5. **History and privacy.** Check My performance totals against your log, engine labels, missing scores, waveform gaps and no duplicate after reload. Switch between two disposable profiles, edit preferences, export JSON privately, then clear and delete only test data. Never clear personal history for rehearsal.
6. **Offline.** Start A, open Competition demo and load cached results for both exercises. Turn off Wi-Fi while keeping loopback and both servers running. Analyze a local recording and generate rule-based coaching. Stop only the backend. In the loaded frontend choose **Cached demo results**, verify the cached label and describe it as a previous result. A cold offline browser reload without the frontend server is unverified. Restart A and run a fresh clip.
7. **Restore.** Stop experiments with Ctrl+C, close their terminals and repeat sections 2–3. Keep A running for the exhibition. If the candidate code itself fails after a future publication, stop both servers and use the following local rollback in Warp. Restart both from sections 2–3. The old checkpoint may decode tagged clips sideways. Use a known upright untagged recording.

```powershell
Set-Location -LiteralPath 'D:\Desktop\KineticEye-Competition' -ErrorAction Stop
$dirty = git status --porcelain
if ($LASTEXITCODE -or $dirty) { throw 'Preserve local edits before switching' }
git switch --detach 05f0d5c3fa0300a879bac87652f53c8c04aee001
git rev-parse HEAD
```

To return to the branch later, run `git switch feat/competition-ai-integration` from this clean checkout and repeat section 1.

| Test / SHA | Actual engine | Manual / app reps | Coverage / depth / seconds | Lag or error | Pass / action |
| --- | --- | --- | --- | --- | --- |
| VIDEO 1–6, one row each | | | | | |
| Five push-ups, recorded / live | | | | | |
| Five squats, recorded / live | | | | | |
| Controls / rotation / loss | | | | | |
| Ghost / voice / practice | | | | | |
| History / consent / fallback | | | | | |
| Offline / cached / recovery | | | | | |

## 7. Other machines · only after A works

**RTX 3050 Windows.** Use the private checkout root, the verified `weights\yolo26n-pose.pt` and a separate environment. Record actual driver and memory. If the driver cannot support CUDA 12.6, stop before installation and use A. Check [PyTorch's version table](https://pytorch.org/get-started/previous-versions/) for platform compatibility. No GPU has been tested here.

```powershell
nvidia-smi
nvidia-smi --query-gpu=name,driver_version,memory.total,memory.free --format=csv
```

If compatible, in the checkout root on Windows x64 run the following. Skip creation and installation if the isolated environment already passes the same version and device checks.

```powershell
if ((Get-FileHash 'weights\yolo26n-pose.pt' -Algorithm SHA256 -ErrorAction Stop).Hash -ne 'eb3bb8268828aeaf515cec23a4bfafd793944a86fe9af94ba7823609c14522a9') { throw 'Check model' }
py -3.12 -m venv .venv-yolo-cuda
$gpu = '.\.venv-yolo-cuda\Scripts\python.exe'
& $gpu -m pip install --index-url https://download.pytorch.org/whl/cu126 torch==2.9.1 torchvision==0.24.1
if ($LASTEXITCODE) { throw 'CUDA wheel installation failed' }
& $gpu -m pip install -r requirements-yolo.txt
if ($LASTEXITCODE) { throw 'Check experimental packages' }
& $gpu -m pip check
if ($LASTEXITCODE) { throw 'Dependency failure' }
& $gpu -c "import torch; print(torch.__version__,torch.version.cuda,torch.cuda.is_available()); assert torch.cuda.is_available(); print(torch.cuda.get_device_properties(0),torch.cuda.get_device_capability(0),torch.cuda.mem_get_info(0))"
if ($LASTEXITCODE) { throw 'CUDA unavailable' }
$env:YOLO_OFFLINE = 'true'
$env:YOLO_AUTOINSTALL = 'false'
$source = 'frontend\public\images\pushup-form-reference.webp'
foreach ($size in 320,640) {
    & $gpu tools/benchmark_pose.py --source $source --engine yolo --device cuda --imgsz $size --max-edge 640 --frames 60 --warmup 8
    if ($LASTEXITCODE) { throw 'Use MediaPipe' }
}
```

In a second terminal during both runs use `nvidia-smi --query-gpu=timestamp,memory.used,memory.free,utilization.gpu --format=csv -l 1`. Stop with Ctrl+C. These are sampled device totals, so record the idle baseline too. The benchmark's process MiB measures host memory. After FP32 success and device support confirmation, optionally compare `& $gpu tools/benchmark_pose.py --source $source --engine yolo --device cuda --imgsz 320 --half --max-edge 640 --frames 60 --warmup 8`. Check counts and reliability on consented motion as well. Use [CUDA startup](YOLO_POSE.md#rtx-3050-cuda) only after rehearsal. Fall back to the Dell for any uncertainty.

**MacBook.** Run in Terminal at the private checkout root.

```sh
uname -m
sysctl -n hw.memsize
sysctl -n hw.optional.arm64 2>/dev/null
python3.12 -c 'import platform; print(platform.machine())'
```

Use native arm64 Python on Apple Silicon. If the chip supports arm64 but Python reports x86_64, use a native shell and interpreter. The pinned MediaPipe 0.10.21 has macOS universal2 and Intel wheels, but [jaxlib 0.7.1](https://pypi.org/project/jaxlib/0.7.1/#files) and [torch 2.9.1](https://pypi.org/project/torch/2.9.1/#files) lack Intel macOS CPython 3.12 wheels. On Intel, try only an existing verified stable environment. Do not force a fresh pinned installation. Use the Dell if unavailable.

On Apple Silicon only, if no environment exists, first run `python3.12 -m venv .venv && .venv/bin/python -m pip install -r requirements.txt`. With a working stable environment at `.venv` run the following.

```sh
.venv/bin/python -m pip check &&
.venv/bin/python -c 'import mediapipe as mp; print(mp.solutions.pose.Pose)' &&
KINETICEYE_AI_ENABLED=false KINETICEYE_EYE_PROVIDER=off KINETICEYE_COACH_PROVIDER=off KINETICEYE_POSE_ENGINE=mediapipe .venv/bin/python -m uvicorn --app-dir person2/src api_server:app --host 127.0.0.1 --port 8000 --ws-max-size 2097152 --ws-max-queue 4
```

In a second terminal from the repo root, with pnpm installed, run `cd frontend` and, only if dependencies are missing, `pnpm install --frozen-lockfile`. Start with `VITE_OFFLINE_DEMO=true VITE_API_BASE_URL=http://127.0.0.1:8000 pnpm dev --host 127.0.0.1 --port 5173 --strictPort`. Check macOS and browser camera permissions. For native arm64 only, use the [optional isolated CPU and MPS checks](YOLO_POSE.md#macos-terminal) if the packages install and the device reports availability. Verify the returned device. Restore A after testing.
