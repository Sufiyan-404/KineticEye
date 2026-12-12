# Offline push-up calibration

Use this diagnostic to inspect a count or compare two projected measurements from the **same local file**. It runs the recorded analysis loop with a private observer, one model per process, every decoded frame, native decoded size and presentation timestamps. It uses the application's fallback clock if needed. It does not start a server or invoke coaching. Use Python 3.12 and the existing stable and optional YOLO environments. Normal workouts have no trace consumer.

The outputs include private time series, selected joint coordinates, confidence values and a source digest. Requested overlays also contain source pixels. Choose a private folder outside Git and cloud sync, limit access and delete the outputs when finished. Never add them to a commit, an issue, a benchmark upload or a coaching request. The tool refuses output inside a checkout and refuses to replace existing result files. Compare only your own traces.

## Windows PowerShell

For local review of the unpublished changes, save the private source-only `KineticEye-Pose-17C.zip` to Downloads. This copy runs outside your competition checkout. From a checkout that already contains the calibration changes you can instead set `$tool` to its `tools\pose_calibration.py` and skip extraction. Use a fresh terminal. Supply the folder containing the six original files when prompted.

```powershell
$ErrorActionPreference = 'Stop'
$repo = 'D:\Desktop\KineticEye-Competition'
$mp = 'D:\Desktop\KineticEye-Phase-2.venv\Scripts\python.exe'
if (!(Test-Path -LiteralPath $mp)) { $mp = 'D:\Desktop\KineticEye-Phase-2\.venv\Scripts\python.exe' }
$yp = Join-Path $repo '.venv-yolo\Scripts\python.exe'
$pt = Join-Path $repo 'weights\yolo26n-pose.pt'
$ov = Join-Path $repo 'weights\yolo26n-pose_openvino_model'
$run = Join-Path $env:LOCALAPPDATA ("KineticEye\Private-" + [guid]::NewGuid().ToString('N'))
$src = Join-Path $run 'source'
$out = Join-Path $run 'results'
$zip = Join-Path $HOME 'Downloads\KineticEye-Pose-17C.zip'
Expand-Archive -LiteralPath $zip -DestinationPath $src
$tool = Join-Path $src 'tools\pose_calibration.py'
$clips = (Read-Host 'Local folder containing VIDEO 1.mp4 through VIDEO 6.mp4').Trim('"')
$videos = @(1..6 | ForEach-Object { Join-Path $clips "VIDEO $_.mp4" })
foreach ($file in (@($mp,$yp,$pt,$ov,$tool) + $videos)) {
    if (!(Test-Path -LiteralPath $file)) { throw "Missing file or folder $file" }
}
$env:YOLO_OFFLINE = 'true'
$env:YOLO_AUTOINSTALL = 'false'
$env:OPENVINO_TELEMETRY_OPTOUT = '1'
$env:KINETICEYE_AI_ENABLED = 'false'
$env:KINETICEYE_EYE_PROVIDER = 'off'
$env:KINETICEYE_COACH_PROVIDER = 'off'
$env:KINETICEYE_PUSHUP_RULES = '{}'
$env:KINETICEYE_SCORE_RULES = '{}'
Set-Location -LiteralPath $run
& $mp $tool trace --profile mp --out $out @videos
if ($LASTEXITCODE) { throw 'MediaPipe trace failed' }
& $yp $tool trace --profile pt320 --model $pt --out $out @videos
if ($LASTEXITCODE) { throw 'PyTorch 320 trace failed' }
& $yp $tool trace --profile pt640 --model $pt --out $out @videos
if ($LASTEXITCODE) { throw 'PyTorch 640 trace failed' }
& $yp $tool trace --profile ov320 --model $ov --out $out @videos
if ($LASTEXITCODE) { throw 'OpenVINO 320 trace failed' }
$profiles = @('pt320','pt640','ov320')
Write-Host "Private results in $out"
```

Optional OpenVINO 640 check in the same terminal. The export uses a new copy of the verified checkpoint to leave the 320 directory intact. Skip this block if the existing environment lacks export support.

```powershell
if ((Get-FileHash -Algorithm SHA256 -LiteralPath $pt).Hash -ne 'eb3bb8268828aeaf515cec23a4bfafd793944a86fe9af94ba7823609c14522a9') { throw 'Unexpected checkpoint' }
$export = Join-Path $run 'separate-640'
New-Item -ItemType Directory -Path $export | Out-Null
$copy = Join-Path $export 'yolo26n-pose.pt'
Copy-Item -LiteralPath $pt -Destination $copy
& $yp -c "import sys; from ultralytics import YOLO; YOLO(sys.argv[1]).export(format='openvino', imgsz=640, device='cpu')" $copy
if ($LASTEXITCODE) { throw 'Optional export failed' }
$ov640 = Join-Path $export 'yolo26n-pose_openvino_model'
& $yp $tool trace --profile ov640 --model $ov640 --out $out @videos
if ($LASTEXITCODE) { throw 'OpenVINO 640 trace failed' }
$profiles += 'ov640'
```

Compare all recordings in the same terminal. The extra arguments for VIDEO 3 use the visual return anchors from the review and create eight private JPEGs per comparison. Omit `--video` and `--overlay-frames` with their arguments for numerical results only. If you edited or re-encoded the recording, mark fresh boundaries.

```powershell
foreach ($n in 1..6) {
    foreach ($p in $profiles) {
        $a = Join-Path $out "VIDEO $n.mp.json"
        $b = Join-Path $out "VIDEO $n.$p.json"
        $pair = Join-Path $out "compare-$n-$p"
        if ($n -eq 3) {
            & $mp $tool compare $a $b --out $pair --ends 50 112 174 233 287 343 397 454 510 565 620 --video $videos[2] --overlay-frames 0 21 81 487 589 592 595 648
        } else {
            & $mp $tool compare $a $b --out $pair
        }
        if ($LASTEXITCODE) { throw "Comparison failed for $n and $p" }
    }
}
Get-Content -Raw -LiteralPath (Join-Path $out 'compare-3-ov320\comparison.json')
$t = Get-Content -Raw -LiteralPath (Join-Path $out 'VIDEO 3.mp.json') | ConvertFrom-Json
$t.rows | Where-Object { $_.top -or $_.bottom -or $_.rejected -or $_.dwell_cancelled } |
    Format-Table frame,seconds,side,phase,state,readiness,rep,reset
$t | Select-Object count,eof_state,eof_pending_return,estimated_tension,provisional_score
```

## Reading the output

- Frame numbers are zero-based. `seconds` measures time from the first frame. `trusted_pts=false` flags a fallback time. The telemetry duration ends at the last sample. Container duration can include another frame interval.
- `chain_reliable` checks model-specific confidence. `eligible` also requires valid support geometry. MediaPipe visibility and YOLO keypoint scores differ in meaning. `side` identifies the measured chain even on a rejected frame. `side_switch` records a change of the retained tracking side.
- `phase` is an instantaneous elbow label. `top` and `bottom` mark confirmed transitions after posture, displacement, hysteresis and dwell checks. `candidate_start` marks arming at a confirmed top. `unarmed_bottom` flags a low position without a starting top. `dwell_since` and `dwell_cancelled` distinguish sustained positions from brief crossings. `reset` gives the reason for abandoning state, and `rejected` flags loss of an armed candidate. A rejection need not correspond to a human attempt.
- `rep` is populated at confirmed completion. Its `timing` array gives the last starting top, bottom entry, rise and return entry in seconds. Confirmation can be later. Estimated tension sums start-to-return intervals. `eof_pending_return` identifies a confirmed bottom without a confirmed upper return. Earlier partial movements can also end before bottom confirmation.
- `aligned.csv` pairs frames using source digest, dimensions, frame index and time within one microsecond. Signed angle differences are B minus A. Empty deltas indicate a missing measure, ineligible frame or different side. Compare like sides only. `median_step_deg` is consecutive absolute elbow change on uninterrupted eligible frames. It includes real movement and depends on frame rate.
- `comparison.json` reports absolute gaps and peak frames. Each window runs from the previous inclusive endpoint plus one through the specified return frame. The first window starts at zero. The tail stays outside the labeled windows. A window minimum can meet the configured depth goal even if the movement never earned a count. Overlays use yellow for A and magenta for B. Review physical alignment visually without treating either estimate as anatomical truth.
- Keep reviewed clips for development. For independent validation, record new side views with a stable top before and after exercise. Have two reviewers label movement, depth uncertainty, entry and exit independently of model results. Compare by time and count misses and extra detections separately. Recheck standing, incomplete, missing-joint and interrupted controls before changing any gate.
