# KineticEye Codex handover

Recovery verified on December 12, 2026. The repository is private. Gemini and YOLO are separate checkpoints. The published development history includes this handover above the Gemini commit. Only scoped source, tests and documentation were published. [Private repository](https://github.com/Sufiyan-404/KineticEye) · [Open PR #1](https://github.com/Sufiyan-404/KineticEye/pull/1)

| Ref | Checkpoint | Where to recover |
| --- | --- | --- |
| Development before recovery | `187c537e03ad970ca3c4972228b7141581bd5a38` | Ancestor of both published work branches |
| `feat/phase-2-integration` Gemini implementation | `e58f861b33b0511c1c3db5e8ea3abd5af4cb3e77` | Private GitHub branch and Git bundle |
| `feat/yolo26n-pose-integration` | `03a874a75c310396bf8cd6bf0e35273deb6d7631` | Private GitHub branch and Git bundle |
| `exp/yolo-pose` historical experiment | `0622aeca1f08a36dbeaa7688686d859badda0ba4` | Git bundle and original Cloud repository |
| `main` | `8d316067e45e6909aa29d289c1048a81dc3000bc` | Private GitHub branch |

Original worktrees were `/workspace/KineticEye` and `/workspace/KineticEye-yolo`. These paths may vary in a new Codex environment. Open a new chat with access to the private repository and read this handover before starting Prompt 16.

## Recover from private GitHub

From a parent directory with room for two new folders, use these commands in a fresh Cloud Terminal. GitHub read access to the private repository is required. The development checkout includes the handover. The YOLO worktree is separate and imports no Gemini changes.

```sh
(
set -eu
git clone --branch feat/phase-2-integration https://github.com/Sufiyan-404/KineticEye.git KineticEye-recovered
cd KineticEye-recovered
git fetch origin refs/heads/feat/yolo26n-pose-integration:refs/remotes/origin/feat/yolo26n-pose-integration
git merge-base --is-ancestor e58f861b33b0511c1c3db5e8ea3abd5af4cb3e77 HEAD
test "$(git rev-parse origin/feat/yolo26n-pose-integration)" = 03a874a75c310396bf8cd6bf0e35273deb6d7631
git worktree add -b feat/yolo26n-pose-integration ../KineticEye-yolo-recovered origin/feat/yolo26n-pose-integration
git worktree list
)
```

Stop if a command reports an error. If using an existing checkout, review local changes and choose new worktree paths before attempting recovery.

## Recover all three implementation checkpoints from the bundle

Save the private `KineticEye-15AB-Recovery.bundle` file from the recovery chat using **Save as…** on a supported Codex desktop client. Keep it private and attach it to the new Codex chat if it needs to import the historical branch. The bundle is incremental and requires commits `187c537e03ad970ca3c4972228b7141581bd5a38` and `fe64afb3f93b990e3d48b97e4c7571324ce9da7f`. The first commit includes the second in its ancestry. Fetching development history from the private repository supplies both. The bundle contains the two implementation commits and the historical experiment. The handover commit lives on private GitHub separately.

SHA-256 `e6cfac4b89e1715d7bf67bad2b962aa7d4c7068b05677b51149515dfa9348a7f`.

In a checkout with the baseline history, substitute the downloaded bundle's absolute path. Check the SHA-256 and run these commands in the checkout root. The `recovery/` names preserve existing branches.

```sh
(
set -eu
bundle="/absolute/path/to/KineticEye-15AB-Recovery.bundle"
sha256sum "$bundle"  # On macOS use shasum -a 256 "$bundle".
git fetch origin feat/phase-2-integration
git bundle verify "$bundle"
git bundle list-heads "$bundle"
git fetch --no-tags "$bundle" \
  refs/heads/feat/phase-2-integration:refs/heads/recovery/gemini \
  refs/heads/feat/yolo26n-pose-integration:refs/heads/recovery/yolo \
  refs/heads/exp/yolo-pose:refs/heads/recovery/yolo-historical
git rev-parse recovery/gemini recovery/yolo recovery/yolo-historical
)
```

Expected output is the three implementation SHAs in table order. Stop on an error or a mismatch. Recovery was tested in a new disposable repository seeded solely by fetching the baseline from the private GitHub remote. All three imported SHAs and complete trees matched, and `git fsck --strict` passed. The transfer excludes credentials, personal recordings, environments, weights, vendor binaries and generated files. The original historical ref remains local and is in the bundle.

## Verification and pending work

- Gemini passed **515 backend and 52 frontend tests** both before and during recovery. YOLO passed **516 backend and 52 frontend tests** both times. Earlier TypeScript, production builds and dependency checks passed separately. No combined Gemini and YOLO test or live Gemini request ran.
- Gemini still defaults to `gemini-3.8-flash` when enabled and accepts `gemini-3.1-flash-lite`. Hosted coaching stays off by default. Prompt 16 owns any change to `gemini-3.5-flash-lite`, free-tier entitlement verification and a separately authorized synthetic smoke test. Use deterministic coaching for the default and fallback. [Provider setup](THE_EYE.md)
- MediaPipe remains the competition default. Prior Cloud stationary analysis measured MediaPipe CPU at 42–43 FPS and 271 MiB, YOLO PyTorch CPU 320/640 at 38–44/15–17 FPS and 387/419 MiB, and OpenVINO CPU 320/640 at about 120/32–37 FPS and 464/493 MiB. All ten controls counted zero. A separate MediaPipe API smoke peaked at 536.5 MiB. These are Cloud synthetic results. [YOLO benchmarks and commands](https://github.com/Sufiyan-404/KineticEye/blob/feat/yolo26n-pose-integration/docs/YOLO_POSE.md)
- Physical camera acceptance on Windows and macOS, moving-clip counts with independent labels, RTX 3050 CUDA and Mac hardware tests, and the offline rehearsal remain pending. [Physical acceptance](PHYSICAL_ACCEPTANCE.md)
- The open protobuf advisory `CVE-2026-0994` and Render memory fit require release review. Keep paid billing off and provider secrets backend-only. Keep experimental dependencies out of the default Render install. [Release risks](RELEASE_CANDIDATE.md)
- The private YOLO branch and bundle contain KineticEye integration source, dependency declarations and documentation. They carry no Ultralytics package source, weights, exports or binaries. The optional separately installed Ultralytics package is AGPL-3.0. Review terms for any combined distribution or network service, including applicable corresponding-source obligations and the separate terms governing model use. This transfer does not approve public distribution or deployment. [Ultralytics license](https://github.com/ultralytics/ultralytics/blob/main/LICENSE) · [Ultralytics licensing terms](https://www.ultralytics.com/license)
- Feature freeze is December 15 and the competition is December 17. Keep main and PR #1 unmerged. Render deployment, live hosted requests, and broader distribution require their own approval.

## Implementation manifests

### Gemini (15 files)

- Modified `.env.example`
- Modified `docs/API.md`
- Modified `docs/LOCAL_PROFILES.md`
- Modified `docs/THE_EYE.md`
- Modified `frontend/src/App.tsx`
- Modified `frontend/src/components/EyePanel.tsx`
- Modified `frontend/src/components/LocalProfiles.tsx`
- Modified `frontend/src/lib/eyeApi.ts`
- Modified `frontend/src/lib/eyeContext.test.mjs`
- Modified `frontend/src/lib/eyeResponse.ts`
- Modified `person2/src/eye_context.py`
- Added `person2/src/eye_gemini.py`
- Added `person2/src/test_eye_gemini.py`
- Modified `person2/src/test_the_eye.py`
- Modified `person2/src/the_eye.py`

### YOLO (28 files)

- Modified `.dockerignore`
- Modified `.gitignore`
- Modified `docs/API.md`
- Added `docs/YOLO_POSE.md`
- Modified `frontend/src/components/LiveWorkoutPanel.tsx`
- Added `frontend/src/components/PoseEngineSelector.tsx`
- Modified `frontend/src/components/VideoAnalysisPanel.tsx`
- Modified `frontend/src/components/WorkoutHistory.tsx`
- Modified `frontend/src/lib/analysisApi.ts`
- Modified `frontend/src/lib/eyeContext.ts`
- Modified `frontend/src/lib/workoutAnalytics.ts`
- Modified `frontend/src/lib/workoutHistory.test.mjs`
- Modified `frontend/src/lib/workoutHistory.ts`
- Modified `person1/src/pose_detector.py`
- Modified `person2/src/api_server.py`
- Modified `person2/src/eye_context.py`
- Modified `person2/src/eye_data/evaluations.json`
- Modified `person2/src/live_ws.py`
- Added `person2/src/pose_engine.py`
- Modified `person2/src/test_api_server.py`
- Added `person2/src/test_pose_engines.py`
- Modified `person2/src/test_squat_workout.py`
- Modified `person2/src/the_eye.py`
- Modified `person2/src/video_analysis_demo.py`
- Modified `person2/src/workout_telemetry.py`
- Added `person2/src/yolo_pose.py`
- Added `requirements-yolo.txt`
- Added `tools/benchmark_pose.py`

### Historical YOLO experiment (14 files)

- Modified `.dockerignore`
- Modified `.env.example`
- Modified `.gitignore`
- Modified `docs/API.md`
- Added `docs/YOLO_POSE.md`
- Modified `person1/src/pose_detector.py`
- Modified `person2/src/api_server.py`
- Modified `person2/src/live_ws.py`
- Added `person2/src/pose_engine.py`
- Added `person2/src/test_pose_engines.py`
- Modified `person2/src/video_analysis_demo.py`
- Added `person2/src/yolo_pose.py`
- Added `requirements-yolo.txt`
- Added `tools/benchmark_pose.py`
