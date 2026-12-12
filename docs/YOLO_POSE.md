# Experimental YOLO26n-Pose

MediaPipe CPU remains the competition and Render default. The recovered experiment is `0622aeca1f08a36dbeaa7688686d859badda0ba4` on `exp/yolo-pose`. Its adapter was integrated into a separate worktree based on `187c537e03ad970ca3c4972228b7141581bd5a38`. The local experiment uses the official Ultralytics **YOLO26n-Pose** COCO checkpoint, `yolo26n-pose.pt` from assets release `v8.4.0`. The tested stack is Python 3.12.14, Ultralytics 8.4.231, PyTorch 2.9.1+cpu, Torchvision 0.24.1+cpu, OpenCV 4.11.0.86 and MediaPipe 0.10.21. OpenVINO 2026.5.1 is optional. The default requirements and Dockerfile do not install this stack. The optional environment has two OpenCV wheels pinned to the same 4.11.0.86 build version because MediaPipe requires the contrib distribution and Ultralytics requires the standard distribution. Both use the `cv2` namespace. Keep the experimental environment separate and recreate it if either wheel is removed. [Official YOLO26 documentation](https://github.com/ultralytics/ultralytics/blob/main/docs/en/models/yolo26.md) · [Official pose models](https://github.com/ultralytics/ultralytics/blob/main/docs/en/tasks/pose.md) · [Checkpoint release](https://github.com/ultralytics/assets/releases/tag/v8.4.0)

Ultralytics publishes its software under AGPL-3.0 and offers Enterprise terms for software and models. Review the official model terms and the AGPL corresponding-source and network-user requirements before distributing a combined application, sharing weights, or exposing a service that uses the optional engine. The integration remains local pending a project licensing decision. Check whether the combined work and its source can be offered on compliant terms, including source access for users of a covered modified network service, or obtain suitable Enterprise terms before distribution or deployment. Keep the model file and exported weights out of Git. [AGPL-3.0 license](https://github.com/ultralytics/ultralytics/blob/main/LICENSE) · [Ultralytics licensing](https://www.ultralytics.com/license)

## Shared behavior

Both engines produce a `PoseFrame` with anatomical names, dimensions, pixel coordinates (x right, y down), raw confidence and its kind, landmark capabilities, detection state, engine and device, timestamp, and frame ID. MediaPipe provides 33 landmark slots and visibility. The COCO model provides 17 slots with keypoint scores plus a detection score. No depth or unsupported landmarks are created. A YOLO score is checked against its own threshold before entering the existing validator as a binary eligibility flag. Equal numeric thresholds do not imply equally calibrated confidence. Ultralytics restores coordinates from its square model input to the supplied frame, which can already have been resized by the upload or webcam path. Mirroring remains a frontend display transform.

The same Phase 2 posture gate, repetition counter, and landmark overlay are used by both engines. The YOLO model is loaded lazily per process and shared behind a lock. Each upload or live session keeps separate subject state. Subject selection starts with confidence-weighted box area, then prefers overlap with the previous box. This is proximity tracking. Overlapping people and fast re-entry can still cause identity switches. Missing landmarks and subject discontinuities interrupt an incomplete rep. An engine/device change is rejected before its frame reaches the counter and ends the attempt. MediaPipe and YOLO share counters and workout rendering without running both on frames from one session. The legacy standalone MediaPipe CSV command retains its existing behavior.

### Website and saved workouts

The live and recorded panels start on MediaPipe and show the **Pose engine** selector. `GET /pose-engines` advertises MediaPipe and, when enabled, one YOLO profile whose dependency, device and local path checks pass. Real inference initialization can still fail. Choose an engine before each workout. The WebSocket readiness reply or recorded result reports what actually ran. A failed startup can be retried with MediaPipe. Set the fallback environment variable only if an operator explicitly wants pre-analysis fallback. Engine failure during inference never swaps engines mid-session. The competition demo explicitly requests MediaPipe.

Workout snapshots include actual engine and device and a fingerprint of measurement settings, including model export, size, configured confidence gates, exercise and scoring rules, and recorded resize/sample settings. Trends and The Eye comparisons use matching exercise, capture source, engine, device, settings and scoring version. Older records remain readable. They lack this fingerprint, and cannot be compared with newly identified configurations. YOLO tracks eligibility separately from MediaPipe visibility and leaves mean visibility, heel movement and bilateral symmetry unavailable. YOLO uses a separate provisional 0.65 minimum score for reliable presentation. The squat Ghost Trainer reference requires heel and toe orientation and is unavailable with YOLO. The measured squat skeleton and reliable side-view angles remain available. All angle and posture measurements remain side-view 2D estimates.

## Local settings

| Environment variable | Default | Meaning |
|---|---|---|
| `KINETICEYE_POSE_ENGINE` | `mediapipe` | Set `yolo` for the experiment |
| `KINETICEYE_YOLO_MODEL` | `weights/yolo26n-pose.pt` | Local checkpoint or OpenVINO export directory. For nonstandard paths use an absolute path |
| `KINETICEYE_YOLO_DEVICE` | `cpu` | `cpu`, `cuda` (device 0), `mps`, or `openvino` (CPU) |
| `KINETICEYE_YOLO_IMGSZ` | `320` | Square inference input, `320` or `640`. Match the size of a static OpenVINO export |
| `KINETICEYE_YOLO_PERSON_CONF` / `KINETICEYE_YOLO_KEYPOINT_CONF` | `0.35` / `0.50` | Provisional detection and keypoint score cutoffs |
| `KINETICEYE_YOLO_CPU_THREADS` | `4` | PyTorch CPU threads. OpenVINO manages its own inference threads |
| `KINETICEYE_YOLO_HALF` | `0` | Set `1` for optional CUDA FP16 after checking GPU support |
| `KINETICEYE_POSE_FALLBACK` | `none` | `mediapipe` enables MediaPipe on initialization failure. `cpu` retries YOLO on CPU after CUDA or MPS initialization fails |

The lazy loader defaults to offline mode and disables Ultralytics dependency auto-installation. Download the official checkpoint explicitly and use only verified files. PyTorch checkpoints are trusted executable inputs. An inference failure after initialization surfaces as an error with the engine identity preserved. Reset or start a new session after changing the engine. The measured Cloud CPU comparison supports **MediaPipe as the default** and **YOLO CPU 320, FP32** as the first local test.

## Windows PowerShell

Run the commands from the experimental checkout's root in VS Code PowerShell once the experimental files are available locally. Open the experimental checkout root in VS Code PowerShell before pasting the block. The existing MediaPipe virtual environment stays separate.

```powershell
if (-not (Test-Path 'requirements-yolo.txt')) { throw 'Open the experimental KineticEye checkout root.' }
py -3.12 -m venv .venv-yolo
$py = ".\.venv-yolo\Scripts\python.exe"
& $py -m pip install --index-url https://download.pytorch.org/whl/cpu "torch==2.9.1" "torchvision==0.24.1"
& $py -m pip install -r requirements-yolo.txt
& $py -m pip check
New-Item -ItemType Directory -Force weights | Out-Null
Invoke-WebRequest 'https://github.com/ultralytics/assets/releases/download/v8.4.0/yolo26n-pose.pt' -OutFile 'weights\yolo26n-pose.pt'
if ((Get-FileHash 'weights\yolo26n-pose.pt' -Algorithm SHA256).Hash.ToLowerInvariant() -ne 'eb3bb8268828aeaf515cec23a4bfafd793944a86fe9af94ba7823609c14522a9') { throw 'Checkpoint hash mismatch.' }
```

Benchmark the same clip in three fresh processes. Change `$clip` to an authorized local MP4 for an exercise comparison. For a labeled video, set `--frames` high enough to cover the full clip and add `--expected-reps` with the independent count.

```powershell
$clip = 'frontend\public\images\pushup-form-reference.webp' # Or a consented local MP4
& $py tools/benchmark_pose.py --source $clip --engine mediapipe --max-edge 640 --frames 60 --warmup 8
& $py tools/benchmark_pose.py --source $clip --engine yolo --device cpu --imgsz 320 --max-edge 640 --frames 60 --warmup 8
& $py tools/benchmark_pose.py --source $clip --engine yolo --device cpu --imgsz 640 --max-edge 640 --frames 60 --warmup 8
```

For VS Code live and uploaded-video testing, start the backend in a root terminal and keep the usual frontend startup on port 5173 in another terminal.

```powershell
$env:KINETICEYE_COACH_PROVIDER = 'off'
$env:KINETICEYE_AI_ENABLED = 'false'
$env:KINETICEYE_POSE_ENGINE = 'yolo'
$env:KINETICEYE_YOLO_DEVICE = 'cpu'
$env:KINETICEYE_YOLO_IMGSZ = '320'
.\.venv-yolo\Scripts\python.exe -m uvicorn --app-dir person2/src api_server:app --host 127.0.0.1 --port 8000
```

Use `KINETICEYE_POSE_ENGINE=mediapipe` or your existing unmodified MediaPipe startup to return to the stable default.

### RTX 3050 CUDA

Check the installed driver and reported memory first. If the driver supports the PyTorch CUDA 12.6 wheels, create a **different** environment from the project root. Use the PyTorch installation selector for another CUDA wheel build if required by that laptop. The pinned CUDA 12.6 Python 3.12 Windows x64 wheels were verified to exist. The driver, actual runtime, GPU memory, and FP16 behavior still require laptop testing.

```powershell
nvidia-smi
nvidia-smi --query-gpu=name,driver_version,memory.total --format=csv
py -3.12 -m venv .venv-yolo-cuda
$gpuPy = ".\.venv-yolo-cuda\Scripts\python.exe"
$clip = 'frontend\public\images\pushup-form-reference.webp' # Or a consented local MP4
& $gpuPy -m pip install --index-url https://download.pytorch.org/whl/cu126 "torch==2.9.1" "torchvision==0.24.1"
& $gpuPy -m pip install -r requirements-yolo.txt
& $gpuPy -c "import torch; print(torch.__version__, torch.version.cuda); assert torch.cuda.is_available(), 'CUDA unavailable'; print(torch.cuda.get_device_properties(0), torch.cuda.get_device_capability(0))"
if ($LASTEXITCODE -ne 0) { throw 'Verify the CUDA runtime before benchmarking.' }
foreach ($size in 320, 640) {
    & $gpuPy tools/benchmark_pose.py --source $clip --engine yolo --device cuda --imgsz $size --max-edge 640 --frames 60 --warmup 8
}
```

To run the site with CUDA after the device check, use the same local frontend and start the backend from the checkout root.

```powershell
$env:KINETICEYE_AI_ENABLED = 'false'
$env:KINETICEYE_COACH_PROVIDER = 'off'
$env:KINETICEYE_POSE_ENGINE = 'yolo'
$env:KINETICEYE_YOLO_DEVICE = 'cuda'
$env:KINETICEYE_YOLO_IMGSZ = '320'
& $gpuPy -m uvicorn --app-dir person2/src api_server:app --host 127.0.0.1 --port 8000
```

Run the benchmark with `--half` only after confirming FP32 and device support. Note the measured device memory and keep the FP32 comparison.

## macOS Terminal

Run from the experimental checkout's root. Check the architecture first. The pinned PyTorch wheel is available for native Apple Silicon Python 3.12. The pinned stack has no Intel macOS wheel. For an Intel Mac, stay on the existing MediaPipe setup if it runs on that machine. KineticEye's experimental YOLO stack on Intel macOS remains unverified.

```sh
uname -m
python3.12 -c 'import platform; print(platform.machine())'
# Continue with these commands on native arm64 Python.
python3.12 -m venv .venv-yolo
.venv-yolo/bin/python -m pip install -r requirements-yolo.txt
.venv-yolo/bin/python -m pip check
mkdir -p weights
test -f weights/yolo26n-pose.pt || curl -fL https://github.com/ultralytics/assets/releases/download/v8.4.0/yolo26n-pose.pt -o weights/yolo26n-pose.pt
printf '%s  %s\n' eb3bb8268828aeaf515cec23a4bfafd793944a86fe9af94ba7823609c14522a9 weights/yolo26n-pose.pt | shasum -a 256 -c
.venv-yolo/bin/python -c 'import torch; print(torch.__version__, torch.backends.mps.is_built(), torch.backends.mps.is_available())'
```

```sh
clip=frontend/public/images/pushup-form-reference.webp
.venv-yolo/bin/python tools/benchmark_pose.py --source "$clip" --engine mediapipe --max-edge 640 --frames 60 --warmup 8
for size in 320 640; do
  .venv-yolo/bin/python tools/benchmark_pose.py --source "$clip" --engine yolo --device cpu --imgsz "$size" --max-edge 640 --frames 60 --warmup 8
done
# Run only if the MPS check above reports availability.
.venv-yolo/bin/python tools/benchmark_pose.py --source "$clip" --engine yolo --device mps --imgsz 320 --max-edge 640 --frames 60 --warmup 8
KINETICEYE_AI_ENABLED=false KINETICEYE_COACH_PROVIDER=off KINETICEYE_POSE_ENGINE=yolo KINETICEYE_YOLO_DEVICE=cpu .venv-yolo/bin/python -m uvicorn --app-dir person2/src api_server:app --host 127.0.0.1 --port 8000
```

## Optional OpenVINO CPU

From the project root in the optional Windows environment, export and measure 320. Use the matching virtual-environment executable on other platforms. Repeat a separate export at 640 if needed and keep its artifacts in a different weights subdirectory. The official Cloud test found only the OpenVINO **CPU** device. Iris Xe remains unverified.

```powershell
$py = ".\.venv-yolo\Scripts\python.exe"
$clip = 'frontend\public\images\pushup-form-reference.webp' # Or a consented local MP4
& $py -m pip install "openvino==2026.5.1"
$env:YOLO_OFFLINE = 'true'
$env:YOLO_AUTOINSTALL = 'false'
$env:OPENVINO_TELEMETRY_OPTOUT = '1'
& $py -c "from ultralytics import YOLO; YOLO('weights/yolo26n-pose.pt').export(format='openvino', imgsz=320, device='cpu')"
& $py tools/benchmark_pose.py --source $clip --engine yolo --device openvino --imgsz 320 --model weights/yolo26n-pose_openvino_model --max-edge 640 --frames 60 --warmup 8
```

To serve the Windows OpenVINO CPU configuration, from the checkout root use the same frontend and start this backend.

```powershell
$env:KINETICEYE_AI_ENABLED = 'false'
$env:KINETICEYE_COACH_PROVIDER = 'off'
$env:KINETICEYE_POSE_ENGINE = 'yolo'
$env:KINETICEYE_YOLO_DEVICE = 'openvino'
$env:KINETICEYE_YOLO_IMGSZ = '320'
$env:KINETICEYE_YOLO_MODEL = (Resolve-Path 'weights\yolo26n-pose_openvino_model').Path
& $py -m uvicorn --app-dir person2/src api_server:app --host 127.0.0.1 --port 8000
```

After verifying the backend, start the frontend in a separate terminal from the checkout root. On Windows run `cd frontend`, set `$env:VITE_API_BASE_URL = 'http://127.0.0.1:8000'` and run `pnpm dev --host 127.0.0.1 --port 5173 --strictPort`. On macOS run `cd frontend` and `VITE_API_BASE_URL=http://127.0.0.1:8000 pnpm dev --host 127.0.0.1 --port 5173 --strictPort`. Open localhost and choose the experimental engine in the live or recorded panel. [Official OpenVINO instructions](https://docs.ultralytics.com/integrations/openvino/)

## Cloud CPU measurements

Each row used a fresh Linux x86-64 process within a four-core Cloud quota, eight warm-up frames and the same authorized 30-frame stationary MP4 at 640×360. Inference is the provider's inference timing. End-to-end includes resize, pose and exercise analysis and excludes decode, WebSocket transport and browser display. Jitter is p95 pixel displacement between consecutive reliable points for the same tracked subject. It measures stability on this still fixture, not accuracy. Init excludes the warm-up model/backend setup. Peak RSS is whole-process memory.

| Exercise | Engine/device and input | Inference median/p95 ms | End-to-end median/p95 ms | FPS | Init / warm-up ms | Peak RSS MiB | Jitter p95 px |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| pushup | MediaPipe CPU | 21.51 / 31.02 | 22.06 / 31.93 | 42.26 | 1578 / 435 | 270.9 | 0.000 |
| pushup | YOLO PyTorch CPU 320 | 20.40 / 24.88 | 23.55 / 26.69 | 43.70 | 1250 / 1158 | 385.8 | 0.426 |
| pushup | YOLO PyTorch CPU 640 | 58.08 / 75.22 | 60.18 / 79.31 | 16.86 | 953 / 1194 | 418.6 | 5.310 |
| pushup | YOLO OpenVINO CPU 320 | 6.40 / 8.87 | 7.79 / 10.66 | 119.55 | 1284 / 1069 | 463.8 | 1.118 |
| pushup | YOLO OpenVINO CPU 640 | 29.04 / 42.28 | 31.42 / 44.63 | 31.71 | 1061 / 1587 | 492.5 | 10.725 |
| squat | MediaPipe CPU | 20.94 / 34.78 | 21.27 / 35.13 | 43.11 | 451 / 279 | 271.0 | 0.000 |
| squat | YOLO PyTorch CPU 320 | 22.70 / 31.18 | 24.39 / 33.39 | 38.45 | 1102 / 956 | 386.5 | 0.426 |
| squat | YOLO PyTorch CPU 640 | 63.65 / 77.24 | 67.21 / 82.91 | 14.85 | 1112 / 1687 | 419.1 | 5.310 |
| squat | YOLO OpenVINO CPU 320 | 6.25 / 9.18 | 7.70 / 10.96 | 120.14 | 1125 / 1261 | 464.3 | 1.118 |
| squat | YOLO OpenVINO CPU 640 | 20.34 / 31.98 | 25.58 / 34.85 | 37.48 | 1027 / 1190 | 490.7 | 10.725 |

All cases had one reliable exercise-side chain in 30/30 frames and counted zero, matching the stationary label. There were no moving recordings with manual labels, so positive-rep error and rapid-motion error are unmeasured. The optional Cloud virtual environment occupied approximately 2.4 GiB on disk. The official checkpoint is 7,878,574 bytes, and each OpenVINO export occupied about 12 MiB. GitHub's official asset SHA-256 matches the local file. OpenVINO 640 was exported locally from the verified checkpoint. [Ultralytics asset release](https://github.com/ultralytics/assets/releases/tag/v8.4.0)

Real in-process FastAPI upload and WebSocket checks processed the same fixture in both exercises with MediaPipe CPU, YOLO PyTorch CPU 320 and YOLO OpenVINO CPU 320. All returned 100% tracking coverage, zero completed reps and the actual engine. Each WebSocket run analyzed all 30 frames. Peak process RSS across both exercises was 536.5 MiB for MediaPipe, 416.5 MiB for PyTorch 320 and 493.9 MiB for OpenVINO 320 in separate processes. Recorded push-up/squat requests took 1,407.7/923.1 ms, 3,345.8/718.5 ms and 2,285.8/255.4 ms respectively. Push-ups ran first and include first-use initialization. These are short in-process measurements without a browser or network, and do not establish hosted capacity. The MediaPipe test exceeded a 512 MiB reference ceiling. Keep Render's dependency set MediaPipe-only and review capacity before any release.

## Hardware recommendations and acceptance

- **Dell i5 / Iris Xe:** Keep MediaPipe CPU for competition. Try OpenVINO CPU 320 first for local comparison, then compare PyTorch CPU 320/640 and OpenVINO CPU 640 using the same moving clips. Iris Xe acceleration remains unverified.
- **RTX 3050:** Keep MediaPipe as the rehearsal fallback. Test CUDA FP32 at 320 and 640 on the actual driver and measure VRAM, RAM and sustained FPS before considering FP16 or competing on YOLO.
- **MacBook:** Keep MediaPipe. Confirm the chip and Python architecture first. On native Apple Silicon test YOLO CPU and consider MPS only when PyTorch reports it available. Intel macOS is outside the pinned YOLO wheel set.

Run the [physical acceptance checklist](PHYSICAL_ACCEPTANCE.md) first on MediaPipe. Then use the same consented clips for both engines and compare full counts, false positives, coverage and fast motion. Verify live overlay alignment, angle arcs, Ghost Trainer, voice, corrective practice, history and waveform provenance, The Eye and the MediaPipe demo. The Cloud data establishes stationary smoke behavior only. No laptop, CUDA, MPS or Iris Xe acceptance is claimed. No public rollout is recommended before physical, resource and licensing review.

## Review manifest

- `.dockerignore`
- `.gitignore`
- `docs/API.md`
- `docs/YOLO_POSE.md`
- `frontend/src/components/LiveWorkoutPanel.tsx`
- `frontend/src/components/PoseEngineSelector.tsx`
- `frontend/src/components/VideoAnalysisPanel.tsx`
- `frontend/src/components/WorkoutHistory.tsx`
- `frontend/src/lib/analysisApi.ts`
- `frontend/src/lib/eyeContext.ts`
- `frontend/src/lib/workoutAnalytics.ts`
- `frontend/src/lib/workoutHistory.test.mjs`
- `frontend/src/lib/workoutHistory.ts`
- `person1/src/pose_detector.py`
- `person2/src/api_server.py`
- `person2/src/eye_context.py`
- `person2/src/eye_data/evaluations.json`
- `person2/src/live_ws.py`
- `person2/src/pose_engine.py`
- `person2/src/test_api_server.py`
- `person2/src/test_pose_engines.py`
- `person2/src/test_squat_workout.py`
- `person2/src/the_eye.py`
- `person2/src/video_analysis_demo.py`
- `person2/src/workout_telemetry.py`
- `person2/src/yolo_pose.py`
- `requirements-yolo.txt`
- `tools/benchmark_pose.py`
