# Competition integration and hardware acceptance

The `feat/competition-ai-integration` candidate combines Gemini checkpoint `e58f861b33b0511c1c3db5e8ea3abd5af4cb3e77` and YOLO checkpoint `03a874a75c310396bf8cd6bf0e35273deb6d7631` above development handover `e5406833a192bd66a1c9b42791f88b942f48ddf1`. The 15 Gemini and 28 YOLO paths match both the old workspace manifests and the published handover. The optional historical YOLO ref `0622aeca1f08a36dbeaa7688686d859badda0ba4` requires the private recovery bundle. [Checkpoint recovery](CODEX_HANDOVER.md)

**Start here** · [Exhibition rehearsal, hardware commands and rollback](EXHIBITION_ACCEPTANCE.md). The latest approved calibration baseline is `05f0d5c3fa0300a879bac87652f53c8c04aee001`. The 17D changes below require separate review.

## Competition configurations

| Configuration | Pose and coaching | Use |
| --- | --- | --- |
| A. Stable offline | MediaPipe CPU and rule-based coaching | Recommended after physical rehearsal. Cache the demo in advance and verify it with the network disabled. |
| B. Online AI-enhanced | MediaPipe CPU and explicitly consented Gemini | Use after the free-only project and one-call smoke are verified. The app falls back to rule-based coaching on provider failure. |
| C. Experimental accelerated | YOLO26n-Pose and rule-based coaching initially | Local benchmark and rehearsal. Use Gemini independently after B passes. Licensing and physical acceptance are pending. |

The live and recorded **Pose engine** controls choose the pose engine. **The Eye** controls coaching consent independently. YOLO squat Ghost Trainer alignment requires heel and toe landmarks unavailable from the COCO model. Its reliable side-view angles and skeleton remain available. The competition demo continues to request MediaPipe. Engine failure ends the attempt. A recorded error or fatal live engine change cannot save a completed workout with mixed provenance. Historical records retain their original engine and measurement settings. [Engine behavior and limitations](YOLO_POSE.md) · [Gemini consent, masked activation and one-call smoke](THE_EYE.md)

## Dell Windows baseline and rollback

### Stationary reference measured on Windows, December 2026

The operator tested the same `frontend/public/images/pushup-form-reference.webp` on a Dell i5-1135G7, Intel Iris Xe, 8 GB RAM, Windows x64 and Python 3.12.10. Each CPU configuration used eight warm-up frames followed by 60 measured frames. Every run detected a person and covered the required joint chain on 100% of measured frames, with zero repetitions. The OpenVINO CPU 320 export succeeded and measured 11.6 MB.

| Engine | Inference median / p95 (ms) | End-to-end median / p95 (ms) | Effective FPS | Peak process MiB |
| --- | ---: | ---: | ---: | ---: |
| MediaPipe CPU | 23.913 / 28.066 | 28.289 / 33.519 | 34.29 | 203.8 |
| YOLO PyTorch CPU 320 | 42.133 / 51.208 | 58.310 / 68.118 | 17.36 | 342.8 |
| YOLO PyTorch CPU 640 | 103.913 / 119.627 | 123.965 / 143.511 | 8.14 | 379.9 |
| YOLO OpenVINO CPU 320 | 15.543 / 22.579 | 28.272 / 34.297 | 34.12 | 410.4 |

These figures describe a stationary fixture. Live webcam throughput, moving-joint accuracy and Iris Xe acceleration require separate evidence. Keep MediaPipe CPU as the default. OpenVINO CPU 320 is a viable optional rehearsal profile with higher memory use. Keep measurements from different configurations separate.

### Push-up recording protocol

Check that the decoded video shows an upright, level side view with the wrist and ankle inside the image. Start recording before the first descent. Hold a supported top for about a second, then begin. For live capture wait for readiness. Hold the final return before leaving the frame. A clip starting during descent can lose its first movement even with perfect tracking coverage. A final descent without a return is incomplete. Rerecord if a full-set count matters.

The counter requires a stable top, a supported bottom and a return. Reaching the 110° phase gate and meeting the 90° depth criterion are separate measurements. Both use the camera's 2D projection. A near-threshold result warrants a review of viewpoint and landmark placement. Keep form scores provisional and time under tension estimated. [Local calibration and review](POSE_CALIBRATION.md)

### Rollback

Restart configuration A in a fresh terminal. For a code rollback use the clean detached 17C checkpoint in [the rehearsal guide](EXHIBITION_ACCEPTANCE.md#6-physical-checks-and-fallback). Keep the same local frontend origin for access to saved workouts.

## Dell Windows experimental profiles

On the i5-1135G7 with 8 GB RAM, use the candidate and the isolated `.venv-yolo` installation. Follow the exact PowerShell commands for the official release, SHA-256 validation, CPU startup and benchmarks. The first OpenVINO comparison is CPU 320. Iris Xe has its own validation gate. [YOLO setup and CPU 320](YOLO_POSE.md#windows-powershell)

To test independent 320 and 640 static exports, run this from the candidate root after the `.pt` file passes checksum validation. Separate parent directories preserve the filenames the adapter validates. Use the same authorized recording in all runs.

```powershell
$py = '.\.venv-yolo\Scripts\python.exe'
& $py -m pip install 'openvino==2026.5.1'
& $py -m pip check
$env:YOLO_OFFLINE = 'true'
$env:YOLO_AUTOINSTALL = 'false'
$env:OPENVINO_TELEMETRY_OPTOUT = '1'
$clip = (Resolve-Path 'path\to\consented.mp4').Path
$expectedReps = 5 # Replace with the independent manual label for this clip.
foreach ($size in 320, 640) {
    $exportRoot = "weights\openvino-$size"
    New-Item -ItemType Directory -Force $exportRoot | Out-Null
    $checkpoint = Join-Path $exportRoot 'yolo26n-pose.pt'
    Copy-Item 'weights\yolo26n-pose.pt' $checkpoint
    & $py -c "from ultralytics import YOLO; YOLO(r'$checkpoint').export(format='openvino', imgsz=$size, device='cpu')"
    if ($LASTEXITCODE -ne 0) { throw "OpenVINO export failed at $size" }
    $export = Join-Path $exportRoot 'yolo26n-pose_openvino_model'
    & $py tools/benchmark_pose.py --source $clip --exercise pushup --engine yolo --device openvino --imgsz $size --model $export --frames 3600 --warmup 8 --expected-reps $expectedReps
}
```

For an app run, select a size variable of `320` or `640` and use the matching export directory in the startup block. Leave `KINETICEYE_POSE_FALLBACK=none` for comparison. Choose YOLO in the frontend and verify the actual device and engine on the result. Watch peak working set and sustained analysis FPS, and close unrelated apps during measurement. To clean up after testing, stop the candidate processes, clear the experimental environment variables by closing the terminal, and remove only the workspace's optional environments and downloaded/exported weights when they are no longer needed. [OpenVINO startup](YOLO_POSE.md#optional-openvino-cpu)

## RTX 3050 and macOS

- **RTX 3050 Windows.** Record `nvidia-smi` device, driver, reported CUDA support and total/free VRAM. Choose the PyTorch build compatible with the actual driver, then check `torch.version.cuda`, `torch.cuda.is_available()` and device properties. Run independent FP32 checks at 320 and 640. Capture peak process RSS and VRAM under each size. Try FP16 only after both FP32 checks and a device-specific parity run. [Exact CUDA commands](YOLO_POSE.md#rtx-3050-cuda)
- **macOS.** Check `uname -m` and the Python architecture. Begin with the stable MediaPipe Python 3.12 startup and confirm local camera permission and one recorded run. On native Apple Silicon, try YOLO CPU after the isolated install passes `pip check`, then MPS only if PyTorch reports it available and a benchmark confirms it actually ran. Intel lacks a matching pinned jaxlib wheel. [Stable macOS checks](EXHIBITION_ACCEPTANCE.md#7-other-machines--only-after-a-works) · [Optional CPU and MPS commands](YOLO_POSE.md#macos-terminal)

## Physical accuracy and performance comparison

Keep exactly the same hashed, consented MP4 files and capture settings across engines. Complete the existing physical checklist first. Use both exercises, both camera sides, five intended full reps per positive clip at slow and faster cadences, standing elbow movements, incomplete push-ups and squats, and interruptions with visible loss/re-entry. Two reviewers independently mark full-cycle completion times before viewing model output. Reconcile disagreements and report unresolved clips. Record live tests separately from file uploads.

Report counts, absolute error, and unmatched app rep markers as false positives. When markers are missing, report false positives directly for zero-rep clips and leave event-level false positives unavailable for mixed clips. Record tracking coverage, median and p95 inference duration, end-to-end latency where instrumented, actual analysis FPS, peak process memory, overlay alignment and which form cues stayed reliable. For browser live runs, use capture-to-result and result-to-render timing when exposed. Re-run one warm pass after a separate cold pass. Compare engine, device, input size and pose fingerprint only within equivalent conditions. Use this header for the evaluation sheet.

```text
revision,device,driver,clip_id,sha256,analysis_mode,exercise,side,cadence,engine,pose_config,model_size,run,expected_reps,actual_reps,absolute_error,false_positives,tracking_coverage,inference_p50_ms,inference_p95_ms,e2e_p50_ms,e2e_p95_ms,analysis_fps,peak_rss_mib,peak_vram_mib,overlay_notes,form_feedback_notes
```

Verify posture gates, angle arcs and waveforms, corrective practice, voice, profile settings, saved history, The Eye, and fresh and cached demo flows on the target laptop. The Cloud smoke uses stationary stock reference fixtures and establishes transport and zero-rep behavior. Moving-clip accuracy and laptop performance remain pending. [Physical acceptance checklist](PHYSICAL_ACCEPTANCE.md)

## Historical integration verification and resource findings

The YOLO checkpoint applied cleanly. The merged API documentation describes both features. The Eye accepts the optional workout pose fingerprint and matches source, engine, device, configuration and scoring version for comparisons. Gemini's adapter, consent gate, bounded data envelope, deterministic fallback and profile handling remained in place. The optional pose environment and model artifacts stayed outside the default dependency set and Git.

The combined suites passed 533 backend and 53 frontend tests. The focused backend run passed 82 tests. TypeScript, the production build, both Python environment dependency checks and `git diff --check` passed. The build emitted the existing Vite native-config warning. Backend tests emitted dependency deprecation warnings. Chromium 156 exercised real MediaPipe and YOLO CPU recorded analysis, a synthetic-camera MediaPipe WebSocket session, readback of persisted guest workouts after reload, The Eye with Gemini mocked through its REST adapter, consent revocation, a fresh MediaPipe demo and the cached report with the browser offline after load.

Real MediaPipe, PyTorch CPU 320 and OpenVINO CPU 320 each exercised recorded uploads and live JPEG frames for push-ups and squats. Each resulting telemetry record went through The Eye in rule-based and mocked Gemini modes. Both stationary sources stayed at zero reps with recorded and live tracking coverage of 100%. The mock verified the Gemini model URL, structured cue selection, provider label and unchanged facts. These API smokes ran in separate processes. No authenticated hosted request or physical camera was involved.

| In-process API smoke | Peak process RSS |
| --- | ---: |
| MediaPipe CPU | 507.6 MiB |
| YOLO PyTorch CPU 320 | 498.1 MiB |
| YOLO OpenVINO CPU 320 | 594.5 MiB |

The earlier 536.5 MiB MediaPipe number was peak worker RSS across recorded and live work for both exercises. The new MediaPipe run used 640×360, 30-frame fixtures. RSS was about 68 MiB after app/client imports and 86 MiB after one isolated decode. High-water RSS reached about 282 MiB after the first upload and 508 MiB by the end of the second exercise's live session. The measurements overlap OpenCV decoder buffers, MediaPipe/TFLite graph and native arena allocations, request and test-client overhead, and retained allocator memory. RSS sampling cannot assign exact bytes to each component.

A separate MediaPipe concurrency check measured peak RSS around 76 MiB at idle, 149 MiB with one live model initialized, 184 MiB with two and 502 MiB after an upload and live frame processing overlapped. The third live connection was rejected, a second upload returned `analysis_busy`, and a subsequent upload succeeded. The upload route guards one analysis after multipart parsing. Larger simultaneous request bodies can still use parser buffers or spooled temporary disk before that guard. The route copies the upload in 1 MiB chunks. The loopback startup example caps WebSocket messages at 2 MiB and the server queue at four, and the frontend normally waits for one frame's response before submitting the next. In-process tests omit real socket buffering and browser memory.

Each session runs a single selected engine on its frames. The default smoke loaded no torch, Ultralytics or OpenVINO runtime. YOLO smoke processes loaded no MediaPipe runtime. YOLO holds its active model in a lazy process cache, so distinct simultaneously active sessions or engine switches in one worker can retain more memory than a fresh single-engine run. Restart the backend when switching competition profiles. Avoid extrapolating these worker RSS samples to a hosting service or upgrading dependencies to address the memory reading alone.

The candidate's standalone benchmark used fresh processes, a four-core Cloud quota, eight warm-up frames and 30 frames per stationary 640×360 fixture. These runs all detected a usable side chain in 30/30 frames and counted zero. End-to-end here is resize, pose and exercise analysis. It excludes decoding, network and browser time. Both the isolated benchmark and the in-process API measures are process-local RSS.

| Fixture | Engine | Inference median / p95 ms | Analysis median / p95 ms | Analysis FPS | Peak MiB |
| --- | --- | ---: | ---: | ---: | ---: |
| Push-up | MediaPipe | 18.92 / 21.23 | 19.55 / 21.81 | 50.52 | 242.4 |
| Push-up | PyTorch CPU 320 | 35.08 / 45.68 | 37.67 / 49.34 | 27.25 | 456.8 |
| Push-up | PyTorch CPU 640 | 50.18 / 76.20 | 53.04 / 78.47 | 17.72 | 487.1 |
| Push-up | OpenVINO CPU 320 | 19.45 / 23.10 | 21.85 / 26.03 | 42.82 | 555.5 |
| Push-up | OpenVINO CPU 640 | 42.23 / 49.55 | 45.11 / 52.55 | 21.69 | 584.5 |
| Squat | MediaPipe | 18.66 / 20.93 | 19.31 / 21.63 | 50.88 | 241.8 |
| Squat | PyTorch CPU 320 | 33.03 / 62.04 | 35.54 / 65.17 | 24.67 | 456.5 |
| Squat | PyTorch CPU 640 | 54.99 / 77.30 | 57.73 / 80.15 | 16.00 | 486.2 |
| Squat | OpenVINO CPU 320 | 10.97 / 16.04 | 12.60 / 17.89 | 74.73 | 554.3 |
| Squat | OpenVINO CPU 640 | 41.09 / 43.74 | 44.12 / 51.01 | 22.39 | 587.7 |

OpenVINO 320 throughput varied by fixture and was faster than MediaPipe for this squat clip only. The earlier standalone values use a separate environment and fixture. Keep the actual laptop, clip, dependency versions and process scope alongside benchmark results.

## Release gates

- Resolve `CVE-2026-0994` / `PYSEC-2026-1805` exposure before public rollout. The stable MediaPipe 0.10.21 wheel pins protobuf below 5 and the detector uses its legacy API. The patched protobuf releases fall outside that range. The prior source review found no route into the affected parser from request data. [Dependency and release review](RELEASE_CANDIDATE.md)
- Review Ultralytics AGPL, model-use terms and distribution or network-service obligations before wider use. Keep weights, exports and the optional environment outside Git. [Licensing](YOLO_POSE.md)
- Verify provider free-only entitlement and the terms for unpaid Gemini data before the synthetic smoke. Keep keys backend-only, use consent, and keep one process when relying on the modeled budgets. Browser-local profiles do not provide authenticated user isolation. Uploads use temporary disk storage with normal, error and cancellation cleanup. An abrupt termination can leave temporary files. [Provider privacy and budgets](THE_EYE.md) · [Local data](LOCAL_PROFILES.md)
- Confirm the actual Render service allocation and measure the complete app under comparable limits before considering hosting. Rehearse and operate locally in the meantime.

## 17D review · 12 December 2026

**Implemented.** React sends an MP4 to FastAPI or one sampled JPEG at a time over WebSocket. The chosen pose adapter maps back to image coordinates. A deterministic per-exercise tracker checks anatomical side, support, timing, displacement and phase before advancing. Telemetry supplies counts, time estimates, sampled angles and provisional scores. Browser-local history keeps engine, device, source, configuration and scoring provenance. The Eye ranks vetted guidance. Hosted selection requires consent and cannot change measurements.

**Operator-tested on Windows.** The `gemini-3.5-flash-lite` diagnostic succeeded in 1,469 ms with HTTP 200, STOP, one text part including a signature and two distinct accepted cues. The website retained zero reps and a 1.933 s analyzed interval for the synthetic blank clip. The project limits reported were 15 RPM, 250,000 TPM and 500 RPD. The default process caps are 10 RPM, 30,000 estimated TPM, 400 RPD, one concurrent request and 1,024 output tokens. The rehearsal limits this further to a single attempt. Quotas and unpaid service terms may change. No real Cloud call was used.

**Cloud-tested.** The private 17C evaluation used five CPU profiles on six development clips. VIDEO 3 had eleven operator-confirmed returns. Recording began below the 155° arming gate. The first stable tops at frames 41 and 43 enabled ten later counts. The final descent had no return. At frame 592 the two estimates were 61.61° and 98.09°. Smoothing and coordinate rounding could not explain the gap. Different projected landmarks remain the leading explanation. PyTorch and OpenVINO at matching sizes agreed closely, but both 640 profiles missed a movement in VIDEO 6. No model is a reference standard.

In 17D the OpenCV decoder enables its display transform when a right-angle tag is exposed and auto-orientation is off. No second pixel rotation occurs. The Chromium display and corrected input for VIDEO 1 are 576×1024. Of 466 frames, eligible posture changed from zero to 384 with MediaPipe and 461 with OpenVINO 320. Both counts changed from zero to two, with different depth estimates. Only VIDEO 3 has a verified manual label. Clips 2–6 retained 7, 10, 0, 0 and 10 counts with each primary profile. The five shallow excursions and the clipped movement remain uncounted. Missing, erroneous or unavailable metadata can still leave a sideways input. Export an upright MP4 in that case.

Live guidance distinguishes an initial hold from confirmed readiness. Discarded camera frames due to processing errors now interrupt open cycles. Delayed results cannot refresh expired pose guidance. The UI distinguishes unavailable depth from a measured target pass. Angle displays are rounded estimates. Form scores, camera confidence and coverage cannot establish anatomical accuracy.

The local review passed **584 backend and 56 frontend tests**, TypeScript, the production build and both environment dependency checks. Chromium exercised the two primary engines, a synthetic camera, mock Gemini consent and revocation, local storage, narrow layouts and a loaded offline cached report. Stationary CPU smokes passed on MediaPipe, PyTorch 320 and OpenVINO 320. No measurements establish a general speedup. The Dell results above support configuration A. The prior API peak of 536.5 MiB for MediaPipe and the historical API peaks above preclude inferring free-host capacity from inference alone.

### Public release remains blocked

- [PyPA PYSEC-2026-1805](https://github.com/pypa/advisory-database/blob/main/vulns/protobuf/PYSEC-2026-1805.yaml) and [GitHub GHSA-7gcm-g887-7qv7](https://github.com/advisories/GHSA-7gcm-g887-7qv7) describe a Python `ParseDict` recursion depth bypass with nested protobuf Any messages. The affected ranges are below 5.29.6 and 6.30.0rc1 through 6.33.4. Both stacks pin 4.25.9. [MediaPipe 0.10.21](https://pypi.org/pypi/mediapipe/0.10.21/json) requires ≥4.25.3 and <5. The [1.4.0 wheel](https://pypi.org/project/mediapipe/1.4.0/#files) inspected on Linux lacks `mp.solutions.pose`. No compatible patched drop-in was established. Never override the pin in the working environment. Validate a detector migration separately after freeze.
- No direct application use of `ParseDict` or entry point for arbitrary protobuf JSON was found. Transitive reachability is unverified. Restrict to trusted local files and loopback. Keep origin checks, request caps, temporary storage cleanup and a single operator. Dependency consistency cannot establish security. Independently assess public request isolation, native decode memory, concurrency, uploaded-data handling and crash cleanup before hosting.
- The [Ultralytics licensing overview](https://github.com/ultralytics/ultralytics#-license), [vendor FAQ](https://github.com/ultralytics/ultralytics/blob/main/docs/en/help/FAQ.md) and [AGPL text](https://github.com/ultralytics/ultralytics/blob/main/LICENSE) warrant a separate review of model rights, exports, covered combined works, distribution and corresponding source for remote users of modified versions. The vendor distinguishes open-source and Enterprise use. A private repository or college venue does not establish permission. Keep YOLO private, exclude weights and binaries, and obtain a license assessment before any broader demonstration, distribution or service. No legal clearance is claimed.

### Freeze by 15 December · exhibition 17 December

- [ ] Approve and verify the exact candidate, then record a known-good rollback SHA. Close unrelated applications and rehearse a cold start.
- [ ] Independently label full recorded and live sets of five for both exercises. Log incomplete, shallow and interrupted attempts separately. Check selected side, alignment, camera latency and speech on the Dell.
- [ ] Rehearse A without internet and open both cached cases with the backend stopped. Keep synthetic data for any optional consent demonstration. Clear only disposable profile data.
- [ ] Keep C, CUDA, MPS and Iris Xe experimental. Defer angle offsets, threshold changes, partial-count metrics, hardware tuning, public deployment and dependency migration. Do not describe coaching as clinical assessment.
