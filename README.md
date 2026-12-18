# KineticEye
Movement, Measured.

Camera-based exercise analytics and AI-assisted fitness coaching — using computer vision, measurable joint geometry and deterministic repetition counting.
Project status: Working academic prototype · Local-first operation · Post-exhibition development
Supported exercises: Push-ups and bodyweight squats
Recommended engine: MediaPipe CPU · No dedicated GPU or paid AI API required

# Overview
KineticEye helps people understand how they perform an exercise, rather than simply recording how many repetitions they complete. It analyses live webcam frames or recorded exercise videos, identifies body landmarks, measures projected joint angles, checks movement eligibility, counts completed repetitions and presents understandable feedback.

The application combines a React web interface with a Python/FastAPI analysis backend. AI-based pose estimation provides the observations; geometric calculations, exercise-specific rules and state machines determine the measured results. An optional AI-assisted coaching layer interprets structured observations without controlling the repetition counter or inventing measurements.

KineticEye was developed as a first-year Artificial Intelligence and Machine Learning academic project at CMR Institute of Technology, Bengaluru, under Visvesvaraya Technological University (VTU), and presented at the December 2026 exhibition.
Who is it for?
The initial intended users are students and beginner home exercisers who want accessible, camera-based feedback on basic bodyweight exercise technique without specialised fitness hardware or a paid AI service.

The project's proposed value lies in combining:
- Explainable measurements: visible joint angles, tracking confidence, completed movement cycles and repetition-level observations.
- Actionable practice: a measured skeleton, phase-aware feedback, illustrative reference poses and focused corrective drills.
- Local-first operation: core analysis and rule-based guidance can run on a supported laptop without internet after initial setup; workout history stays in the browser.
- Accessible engineering: a CPU-first default, optional pose-engine experiments and transparent measurement provenance.
These are product design goals, not claims that KineticEye is unique or superior to existing fitness platforms. Target-user demand, usability and competitive advantage still need systematic testing. The current project is an academic prototype, not a validated commercial product.
Capabilities
# Area	Implemented functionality
Live workout	Webcam preview, camera preparation, sampled-frame pose analysis, measured skeleton, joint-angle arcs, tracking and readiness feedback
Recorded video	MP4 analysis, progress reporting, orientation correction and structured workout results
Exercise analysis	Push-up and bodyweight squat counting with posture gating, movement continuity checks and complete-cycle validation
Form observations	Confidence-aware, exercise-specific feedback; provisional form scores where sufficient measurements exist
Voice coaching	Optional spoken confirmed rep counts, posture cues, encouragement and final count; independent controls and voice test
Ghost Trainer	Illustrative phase-aware reference overlay and targeted visual guidance
Corrective practice	Exercise-specific drills and measured comparisons when enough eligible repetitions are available
Workout telemetry	Duration, estimated time under tension, joint ranges, rep timing, consistency and angle waveforms
Personal analytics	Browser-local profiles, preferences, workout history, dashboard trends, history deletion and JSON export
The Eye	Curated rule-based workout guidance and chat, with optional consent-based Gemini assistance
Offline demonstration	Local analysis with hosted services disabled; separately labelled cached results for demonstrations
Engineering research	Optional YOLO pose backend, engine/device reporting, benchmark tools and frame-level calibration diagnostics
Exercise support
Exercise	Live	Recorded	Measured joint feedback
Push-ups	Supported	Supported	Elbow, shoulder and hip geometry
Bodyweight squats	Supported	Supported	Knee, hip and trunk geometry
Other exercise references in the interface do not imply automated exercise support. The user selects the exercise before analysis; automatic recognition of arbitrary exercises is not implemented.
Voice, Ghost Trainer and The Eye
- Voice coaching uses a browser-reported local English system voice. It is off by default and requests no microphone. Spoken numbers follow confirmed backend counts; delayed announcements may be skipped, so the displayed count remains authoritative.
- Ghost Trainer provides an illustrative 2D reference, not a medically validated ideal pose. It hides when tracking or geometry is unsuitable. The squat Ghost Trainer is unavailable with YOLO because that model lacks the required heel and toe landmarks.
- The Eye uses curated coaching cues and workout observations. Rule-based guidance works without an API key. Gemini can optionally select from approved cues after consent; the backend validates the selection and independently renders measured facts. It is not an unrestricted general-purpose AI fitness chatbot.
# How it works
```mermaid
flowchart TD
    A[Live webcam] --> B[Sampled JPEG frames over WebSocket]
    C[Recorded MP4] --> D[OpenCV decoding via HTTP upload]
    B --> E[FastAPI backend]
    D --> E
    E --> F[Pose estimation: MediaPipe or configured YOLO]
    F --> G[Landmark eligibility and tracking continuity]
    G --> H[2D geometry and posture rules]
    H --> I[Repetition state machine]
    I --> J[Workout telemetry and form observations]
    J --> K[React feedback and dashboard]
    K --> L[Browser IndexedDB history]
    J --> M[The Eye: curated rule-based coaching]
    M -. Optional consent-based cue selection .-> N[Gemini API]
    M --> K
```
# Measurement pipeline
1. Estimate anatomical landmark positions in each analysed frame.
2. Check required joints, confidence, framing and continuity of the tracked geometry.
3. Calculate projected joint angles and other geometric relationships.
4. Check exercise-specific posture and starting-position requirements.
5. Advance the repetition state machine only when the movement meets its transition criteria.
6. Preserve completed repetitions and discard invalid or interrupted partial cycles.
7. Return measured results, observations and available telemetry to the interface.
For example, a push-up must complete a valid top-to-bottom-to-top cycle; merely bending the elbows while standing is not intended to count. A squat must begin from an eligible standing position, descend sufficiently under the configured rules and return to standing.

For three landmarks A, B and C, the angle at B is calculated from vectors u = A − B and v = C − B:
\theta = \cos^{-1}\left(\frac{\mathbf{u}\cdot\mathbf{v}}{\|\mathbf{u}\|\,\|\mathbf{v}\|}\right)\frac{180}{\pi}
The actual pipeline handles unavailable or degenerate measurements. These are projected 2D estimates from a camera, not clinical 3D biomechanics.
Technology stack
Layer	Technologies
Frontend	React 19, TypeScript, Vite, Tailwind CSS, pnpm
Backend	Python 3.12, FastAPI, Uvicorn, Pydantic
Computer vision	MediaPipe Pose, OpenCV, NumPy
Optional pose research	YOLO26n-Pose, PyTorch, OpenVINO
Communication	HTTP/JSON, multipart upload, WebSocket JPEG frames
Local persistence	IndexedDB, browser storage
Audio	Web Speech API (local speech synthesis)
Optional AI	Gemini; deterministic offline fallback
Development and testing	pytest, frontend unit checks, TypeScript, Git and GitHub
Deployment configuration	Docker and Render; public release currently on hold
Pose engines and performance
Configuration	Landmark model	Status
MediaPipe CPU	33 landmarks	Stable default; recommended for normal use
YOLO26n-Pose / PyTorch CPU	17 COCO keypoints	Optional experiment; 320 and 640 input sizes benchmarked
YOLO26n-Pose / OpenVINO CPU	17 COCO keypoints	Optional experiment; 320 and 640 input sizes benchmarked
YOLO CUDA / MPS	17 COCO keypoints	Configurable research paths; successful physical accelerated inference not established
Intel Iris Xe GPU acceleration	—	Unverified; the current OpenVINO adapter targets CPU
Both pose engines feed the shared movement-analysis contract, but their raw confidence values and available landmarks differ. The application reports the actual engine/device; a failed experimental session does not silently switch engines during a workout.
Measured laptop baseline
Development hardware: Dell Inspiron 3501, Intel Core i5-1135G7, 8 GB RAM, Intel Iris Xe integrated graphics, Windows x64.

Historical local benchmark using the same stationary push-up reference image, 60 measured frames and eight warm-up frames:
Engine	Median inference	Median analysed-frame processing	Throughput	Peak process memory
MediaPipe CPU	23.913 ms	28.289 ms	34.29 FPS	203.8 MiB
YOLO PyTorch CPU 320	42.133 ms	58.310 ms	17.36 FPS	342.8 MiB
These are processing benchmarks, not live camera FPS, clinical accuracy or rep-count accuracy measurements. Browser capture, JPEG encoding, transport, device thermals and camera conditions affect actual performance. The stationary fixture does not demonstrate performance on fast or varied human movements.

A separate controlled Cloud browser benchmark recorded approximately 14.94 to 22.62 analysed frames/s after adaptive sampling on a stationary 30 FPS synthetic camera. That finding is not a guarantee for other devices. See [live timing measurements](docs/LIVE_COACHING.md) and [engine benchmarks](docs/YOLO_POSE.md).
Getting started
Prerequisites
- An authorised copy of the private repository.
- Python 3.12, Git, Node.js compatible with the repository's Vite version, and pnpm. Use the project's tested Node environment where possible.
- A supported desktop browser (Chrome recommended), webcam for live sessions, and a consented MP4 for recorded analysis.
- Internet for initial dependency installation. A Gemini API key, CUDA and YOLO are not required for the default setup.
The stable path is Windows x64. Linux x64 and compatible native Apple Silicon environments can use the POSIX commands below, but verify dependencies and real camera behaviour on the target device. The current pinned stack has known Intel macOS wheel limitations; see the [platform notes](docs/EXHIBITION_ACCEPTANCE.md).
1. Obtain the current competition branch
In Warp PowerShell on Windows, or your usual Git terminal on Linux/macOS:
git clone --branch feat/competition-ai-integration https://github.com/Sufiyan-404/KineticEye.git
cd KineticEye
git log -1 --oneline
If you already have the competition checkout, reuse it. Check git status before fetching and updating; preserve local work and do not reset or force-push.
2. Start the stable backend
Windows — VS Code Terminal 1 (PowerShell), from the repository root

Create the environment and install dependencies only if you do not already have a compatible stable environment:
py -3.12 -m venv .venv
& .\.venv\Scripts\python.exe -m pip install -r requirements.txt
& .\.venv\Scripts\python.exe -m pip check
Then start the backend (reuse your existing stable interpreter path if different):
$python = '.\.venv\Scripts\python.exe'
$env:KINETICEYE_AI_ENABLED = 'false'
$env:KINETICEYE_EYE_PROVIDER = 'off'
$env:KINETICEYE_COACH_PROVIDER = 'off'
$env:KINETICEYE_POSE_ENGINE = 'mediapipe'
$env:KINETICEYE_POSE_FALLBACK = 'none'
$env:KINETICEYE_ALLOWED_ORIGINS = 'http://127.0.0.1:5173,http://localhost:5173'
& $python -m uvicorn --app-dir person2/src api_server:app --host 127.0.0.1 --port 8000 --workers 1 --ws-max-size 2097152 --ws-max-queue 4
Linux / compatible macOS — Terminal 1, from the repository root
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -m pip check

KINETICEYE_AI_ENABLED=false \
KINETICEYE_EYE_PROVIDER=off \
KINETICEYE_COACH_PROVIDER=off \
KINETICEYE_POSE_ENGINE=mediapipe \
KINETICEYE_POSE_FALLBACK=none \
KINETICEYE_ALLOWED_ORIGINS=http://127.0.0.1:5173,http://localhost:5173 \
.venv/bin/python -m uvicorn --app-dir person2/src api_server:app --host 127.0.0.1 --port 8000 --workers 1 --ws-max-size 2097152 --ws-max-queue 4
Leave Terminal 1 running. Only one backend can bind to port 8000.
3. Start the frontend
Open VS Code Terminal 2 at the repository root.

Windows PowerShell
cd frontend
pnpm install --frozen-lockfile
$env:VITE_API_BASE_URL = 'http://127.0.0.1:8000'
$env:VITE_OFFLINE_DEMO = 'true'
pnpm dev --host 127.0.0.1 --port 5173 --strictPort
Linux / macOS
cd frontend
pnpm install --frozen-lockfile
VITE_API_BASE_URL=http://127.0.0.1:8000 VITE_OFFLINE_DEMO=true pnpm dev --host 127.0.0.1 --port 5173 --strictPort
Skip the installation step on subsequent runs if the installed dependencies match the lockfile.
4. Verify and open the application
Service	Local URL
Website	http://127.0.0.1:5173
Backend health	http://127.0.0.1:8000/health
API documentation	http://127.0.0.1:8000/docs
Available engines	http://127.0.0.1:8000/pose-engines
The Eye status	http://127.0.0.1:8000/eye/status
Open the website and choose a local profile or guest session. Always use the same frontend origin if you want access to the same saved browser history. To stop the application, press Ctrl+C in both server terminals.
Optional configurations
- Gemini: follow [The Eye configuration guide](docs/THE_EYE.md). Use a verified free-only project if operating under the ₹0 budget. Keep the key exclusively in the backend environment and check current model access, terms and quotas. A successful status check does not prove that a real generation request will succeed.
- YOLO: follow [the isolated environment and model setup](docs/YOLO_POSE.md). Keep .venv-yolo separate, verify weights and device prerequisites, stop the stable backend before starting the experimental one, and refresh the app. If YOLO is not advertised by /pose-engines, use MediaPipe. Review licensing before distribution or deployment.
- Existing developer checkout: see [the exact exhibition rehearsal and launch commands](docs/EXHIBITION_ACCEPTANCE.md).
Using KineticEye
1. Choose Push-up or Bodyweight squat.
2. Select Live workout for webcam analysis or Analyze video for a consented MP4.
3. Position the camera to capture a steady side view with the relevant joints clearly visible. For live exercise, wait for readiness guidance.
4. Select the pose engine before starting, if alternatives are advertised.
5. Review counts, confidence, angles and form observations. Enable optional voice or reference guidance as desired.
6. Stop and finalise the session, review the workout summary, and use My performance or The Eye for further insights.
If showing the application without a camera or backend, use the labelled cached competition demonstration. Cached results are not new inference.
Offline operation and device compatibility
Offline mode requires the already installed dependencies and local assets, both local servers running, hosted coaching disabled and VITE_OFFLINE_DEMO=true before frontend startup. New workouts, history and deterministic guidance can then operate without an external internet connection. Local voice availability depends on the browser/system. Gemini, initial downloads and external references still require internet.

Offline support is not a standalone PWA: a saved or disconnected public webpage cannot independently run the Python analysis backend. If the local backend stops, new analysis stops; the loaded frontend can show bundled cached results.

The web interface supports responsive layouts. Full physical Android/iOS acceptance and secure mobile-to-backend connectivity are not yet established. A phone's localhost is not the laptop's localhost. Do not expose the development server publicly to bypass this requirement.
Privacy and security
- On loopback, live frames and uploaded media are processed by the locally running Python backend. In a remote deployment, they would travel to that configured server.
- Workout history retains structured measurements, not original video footage. Upload processing uses temporary working files with cleanup.
- Local profiles, preferences and history are browser-local. They are not authenticated accounts, and people sharing a browser may access them.
- Camera preparation is opt-in; speech synthesis does not request microphone access.
- The Eye's hosted assistance is optional and requires provider-specific consent. The provider receives bounded exercise/form categories, preferences and curated cue choices rather than raw footage, images, audio, landmarks, free-text questions or exact workout time series. The configured KineticEye backend still receives the relevant question and workout context.
- Minimized data can still be sensitive. Review the provider's applicable terms before enabling hosted assistance. Revoking consent cannot recall information already sent.
- The prototype provides origin controls, upload and frame-size limits, validation, bounded workloads and safe error handling. These are not a substitute for authentication, security auditing or production access control.
Use only recordings with the participant's permission. Keep API keys, private exports, raw exercise footage and model weights out of Git. Never present the prototype as anonymous, legally compliant or production-secure without evidence.
API reference
Method	Endpoint	Purpose
GET	/health	Basic backend readiness
GET	/pose-engines	Available configured pose profiles
POST	/analyze-video	Multipart MP4 exercise analysis
GET	/analysis-progress/{analysis_id}	Approximate progress for an active upload
WS	/ws/live	Live JPEG frame analysis, readiness, reset and finish
POST	/coaching	Built-in/optionally hosted recorded workout guidance
GET	/eye/status	The Eye provider availability
POST	/eye/coach	Bounded workout report or coaching chat
GET	/docs	Interactive HTTP API documentation
For measured analysis, select exercise=squat to use bodyweight squat rules; push-ups are the default. The optional engine query selects an advertised pose engine. See [the detailed API contract](docs/API.md).
Selected project structure
KineticEye/
├── person1/src/           # Original pose estimation research
├── person2/src/           # Analysis backend and regression tests
│   ├── api_server.py
│   ├── live_ws.py
│   ├── pose_adapter.py
│   ├── yolo_pose.py
│   ├── angle_calculator.py
│   ├── repetition_counter.py
│   ├── form_analyzer.py
│   ├── feedback_report.py
│   └── video_analysis_demo.py
├── frontend/              # React/TypeScript web interface
│   ├── src/
│   ├── public/
│   ├── package.json
│   └── pnpm-lock.yaml
├── tools/                 # Benchmarks and diagnostics
├── docs/                  # Architecture, contracts, testing and release decisions
├── requirements.txt       # Stable Python environment
├── requirements-yolo.txt  # Optional experimental environment
├── Dockerfile
└── README.md
Testing and validation
The latest published competition checkpoint is 27e7683, Add live voice coaching and improve Gemini and pose engine availability, verified on GitHub on 18 December 2026.

The previous Codex publication report recorded 622 backend and 64 frontend tests passing (686 total) for the published implementation. This historical result does not mean all physical use cases or accuracy requirements were tested, and the tests were not rerun for this README.

Run backend regression tests from the repository root using the same stable Python environment:
& .\.venv\Scripts\python.exe -m pip install pytest
& .\.venv\Scripts\python.exe -m pytest -q person2/src
On POSIX systems substitute .venv/bin/python. For frontend type checking and production compilation, run in the frontend directory:
pnpm exec tsc --noEmit
pnpm build
Validation includes exercise geometry, false-count rejection, continuity, transport handling, persistence, feedback, and provider fallback. Real-device acceptance requires additional independently labelled movements, different users/cameras, tracking-loss scenarios and voice checks. Automated tests do not establish an accuracy percentage.
Deployment and release status
The project has historical Render hosting and Docker configuration, but the latest competition implementation is not approved for public deployment. Use the localhost configuration for development and private demonstrations.

Before public release, resolve dependency-security and access-control findings, verify deployment memory headroom and sustained workload performance, review optional model licensing and validate real-device exercise accuracy. Render Free remains a possible deployment option, not a confirmed fit for this version. See [the release assessment](docs/RELEASE_CANDIDATE.md).
Limitations
- Only push-ups and bodyweight squats are supported by automatic analysis.
- Estimated 2D geometry depends on camera placement, lighting, clothing, occlusion, motion blur and body visibility.
- A single camera cannot reliably establish true 3D joint angles, bilateral symmetry, applied force or injury risk. Multi-person identity tracking is not guaranteed.
- Rule thresholds and provisional scores require wider calibration; uncertainty can cause missed or incorrect counts.
- Time under tension is an elapsed-cycle estimate rather than a direct muscle-load measurement.
- Performance and voice availability differ by device. Local CPU inference does not guarantee a specific live frame rate.
- Local storage is browser/device specific; no cloud account synchronisation is implemented.
- GPU acceleration, physical mobile acceptance, production deployment and independent comparative accuracy remain open validation work.
- The Eye and Ghost Trainer are educational guidance, not a replacement for a qualified trainer or healthcare professional.
Post-exhibition roadmap
The December 2026 exhibition completed the academic demonstration stage. The next priority is evidence and product focus, rather than adding features indiscriminately.
1. Competitive research: test at least five alternatives, record dated evidence of their features, access requirements, pricing and observed behaviour; compare on equivalent tasks.
2. User validation: interview intended users and observe actual sessions to identify problems worth solving and willingness to use the product again.
3. Measurement validation: collect consented, independently labelled push-up and squat recordings; measure count error, tracking coverage, false counts and latency across users and devices.
4. Product refinement: prioritise improvements supported by the findings, including simpler setup, feedback clarity and mobile usability where justified.
5. Release readiness: address known security, resource, privacy and licensing gates, then evaluate a controlled public pilot.
6. Sustainability: assess whether any validated target segment and viable distribution model justify future commercial development.
No claim of market leadership, unique functionality or injury-prevention effectiveness is made.
Documentation
- [API contract](docs/API.md)
- [Squats and workout telemetry](docs/WORKOUT_TELEMETRY.md)
- [Live visual and voice coaching](docs/LIVE_COACHING.md)
- [Ghost Trainer and corrective practice](docs/GHOST_TRAINER.md)
- [The Eye configuration and privacy](docs/THE_EYE.md)
- [Experimental YOLO setup and benchmarks](docs/YOLO_POSE.md)
- [Tracking and measurement reliability](docs/MEASUREMENT_RELIABILITY.md)
- [Frame-level calibration](docs/POSE_CALIBRATION.md)
- [Physical acceptance](docs/PHYSICAL_ACCEPTANCE.md)
- [Exhibition rehearsal](docs/EXHIBITION_ACCEPTANCE.md)
- [Release candidate assessment](docs/RELEASE_CANDIDATE.md)
Academic project and contributors
Academic detail	Information
## Academic Documentation

- [Project Report](docs/academic/KineticEye_Project_Report.pdf)
- [Exhibition Presentation](docs/academic/KineticEye_Exhibition_Presentation.pptx)

Official title	KINETICEYE: SPORTS VIDEO ANALYTICS AND ACTION COUNTER
Exhibition title	KineticEye — AI-Powered Fitness Coaching and Real-Time Biomechanical Analysis
Institution	CMR Institute of Technology, Bengaluru
University	Visvesvaraya Technological University (VTU)
Department	Artificial Intelligence and Machine Learning
Academic year	2026–2027
Subject code	1BIDTL158
Project guide	Ms. Kuruva Sree Sowmya, Assistant Professor, Department of CSE
Exhibition	17 December 2026
Project team
- Sufiyan Junaid (F-48) — lead software development, architecture, integration and engineering validation.
- Satyam Sharan (F-45) — team research, physical testing, exercise recordings and presentation support.
- Shahil Khanal (F-46) — team research, physical testing, exercise recordings and presentation support.


The team used AI-assisted development tools, including ChatGPT, Codex and Claude, for technical guidance, code refinement, debugging, testing and documentation. The project uses third-party pose models; it does not claim to have trained MediaPipe or YOLO from scratch.
