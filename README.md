# KineticEye — AI-Powered Sports Video Analytics & Exercise Form Analysis

## Phase 2 verification

See [the Phase 2 audit and verification guide](docs/PHASE_2.md) for the live counter root cause,
benchmark results, exact PowerShell steps, and staging instructions. The [API contract](docs/API.md)
covers upload progress and optional workout coaching. Full-frame video analysis and built-in coaching
tips are the defaults.

## Website & Project Links

- **Deployed Website:** https://kineticeye-fitness.onrender.com (confirm the assigned frontend URL)
- **Backend API:** https://kineticeye.onrender.com
- **API Documentation:** https://kineticeye.onrender.com/docs
- **Backend Health Check:** https://kineticeye.onrender.com/health
- **Original Design Prototype:** https://sable-modal-29074405.figma.site/
- **GitHub Repository:** https://github.com/Sufiyan-404/KineticEye

## About the Project

KineticEye is an AI-powered sports video analytics and exercise-form analysis platform developed as a first-year Artificial Intelligence and Machine Learning (AIML) mini project.

The platform combines computer vision, pose estimation, mathematical joint-angle calculations, movement analysis and an interactive fitness dashboard to provide measurable insights into exercise performance.

The current exercise analysis engine primarily focuses on push-ups, using Python, OpenCV, MediaPipe and NumPy to detect body landmarks, calculate elbow, shoulder and hip angles, validate landmark visibility and evaluate exercise form through rule-based analysis.

A state-based repetition counter recognizes complete **TOP → BOTTOM → TOP** movement cycles, reducing incorrect counts caused by incomplete movements.

KineticEye supports recorded video analysis and live webcam-based exercise tracking through an integrated FastAPI backend and a React-based web interface.

The frontend and backend are deployed on Render, making the platform accessible through a web browser without requiring users to install the Python analysis environment locally.

## Project Objectives

- Develop an accessible computer vision-based fitness analysis platform.
- Automatically detect human body landmarks during exercise.
- Calculate measurable joint angles using mathematical techniques.
- Identify completed exercise repetitions.
- Evaluate exercise form and movement consistency.
- Provide visual feedback through an interactive web interface.
- Support both recorded video and real-time webcam analysis.
- Establish a foundation for future machine learning-based exercise classification and personalized fitness analytics.

## Features

### 1. AI-Powered Pose Estimation

Uses MediaPipe to identify important body landmarks, including shoulders, elbows, wrists, hips, knees and ankles.

### 2. Real-Time Skeleton Overlay

Displays detected body landmarks and skeletal connections over the live webcam feed.

### 3. Mathematical Joint-Angle Calculation

Uses geometric mathematics and NumPy to calculate elbow, shoulder and hip angles for exercise performance analysis.

### 4. Automatic Repetition Counting

Recognizes complete push-up repetitions using a state-based TOP → BOTTOM → TOP movement sequence.

Incomplete movements are prevented from being counted as complete repetitions by the state-based counting logic.

### 5. Rule-Based Exercise Form Analysis

Evaluates selected posture indicators, joint angles, movement phases and landmark visibility using predefined exercise-specific rules.

### 6. Recorded Video Analysis

Allows users to upload supported MP4 exercise videos through the website.

The backend processes video frames and returns:

- Total frames processed.
- Frames containing a detected person.
- Completed repetition count.
- Analysis status.
- Exercise form observations.
- Repetition-level feedback and recommendations, when available.

### 7. Live Webcam Analysis

Supports real-time exercise tracking through secure WebSocket connections.

The live workout interface provides:

- Webcam-based pose detection.
- Real-time skeleton visualization.
- Live repetition counting.
- Elbow, shoulder and hip angle measurements.
- Movement-phase identification.
- Workout reset and stop controls.

### 8. Interactive Fitness Dashboard

Provides a responsive web interface for exercise selection, video analysis, live workout tracking, exercise references and fitness-related information.

### 9. Exercise Form Feedback

Generates rule-based observations and recommendations to help users understand selected aspects of their exercise technique.

### 10. Frame-Level Feature Extraction

Extracts movement features into CSV files for further analysis, debugging, calibration and future machine learning research.

### 11. Cloud-Based Deployment

The frontend and backend are hosted on Render, providing public HTTPS access and secure WebSocket communication when configured correctly.

## Exercise Support

| Exercise | Current Status |
|---|---|
| Push-ups | Analysis implemented |
| Squats | Future analysis extension |
| Lunges | Future analysis extension |
| Plank | Future analysis extension |
| Bicep curls | Planned |
| Shoulder press | Future analysis extension |
| Other exercises | Planned |

The website includes multiple exercise references and interface elements. However, the current automated analysis engine primarily supports push-ups.

## Technology Stack

### Frontend

- React
- TypeScript
- Vite
- CSS
- Tailwind CSS
- Figma
- pnpm

### Backend

- Python 3.12.10
- FastAPI
- Uvicorn
- Pydantic
- WebSockets
- Python Multipart

### Artificial Intelligence & Computer Vision

- MediaPipe 0.10.21
- OpenCV Contrib 4.11.0.86
- NumPy 1.26.4
- TensorFlow Lite inference through MediaPipe

### Data Processing & Analytics

- Pandas
- CSV-based feature extraction
- Geometric joint-angle calculations
- Rule-based exercise classification
- State-based repetition counting

### Testing & Development

- pytest
- Git
- GitHub
- Visual Studio Code
- Warp Terminal
- PowerShell

### Cloud Deployment

- Render Web Service
- Render Static Site
- Docker
- Linux
- HTTPS
- Secure WebSockets (WSS)

## System Architecture

```text
                 User / Web Browser
                         |
                         v
              React + TypeScript Frontend
                 Render Static Site
                         |
                 HTTPS / WebSockets
                         |
                         v
                  FastAPI Backend
              Render Docker Web Service
                         |
                         v
                MediaPipe + OpenCV
                  Pose Estimation
                         |
                         v
               Body Landmark Detection
                         |
                         v
                Visibility Validation
                         |
                         v
                Joint-Angle Calculation
                         |
                         v
                 Exercise Form Analysis
                         |
                         v
                  Repetition Counting
                         |
                         v
             Feedback and Feature Extraction
                         |
                         v
                  Frontend Dashboard
```

## Project Structure

```text
KineticEye/
|
|-- person1/
|   |-- src/
|       |-- pose_detector.py
|       |-- pose_demo.py
|
|-- person2/
|   |-- src/
|       |-- angle_calculator.py
|       |-- form_analyzer.py
|       |-- feature_extractor.py
|       |-- repetition_counter.py
|       |-- pose_adapter.py
|       |-- pose_detector.py
|       |-- feedback_report.py
|       |-- api_server.py
|       |-- live_ws.py
|       |-- video_analysis_demo.py
|       |-- pushup_angle_demo.py
|       |-- single_frame_demo.py
|       |-- Automated test files
|
|-- frontend/
|   |-- src/
|   |-- public/
|   |-- package.json
|   |-- pnpm-lock.yaml
|   |-- vite.config.ts
|   |-- .env.example
|
|-- Dockerfile
|-- .dockerignore
|-- requirements.txt
|-- .gitignore
|-- README.md
```

## API Endpoints

| Method | Endpoint | Description |
|---|---|---|
| GET | `/health` | Backend health verification |
| POST | `/analyze-video` | Recorded push-up video analysis |
| WebSocket | `/ws/live` | Real-time webcam exercise analysis |
| GET | `/analysis-progress/{analysis_id}` | Read progress for an active upload |
| POST | `/coaching` | Request coaching from a completed recorded workout |
| GET | `/docs` | Interactive FastAPI documentation |

### Health Check Response

```json
{
  "status": "healthy"
}
```

## Installation & Local Setup

The following instructions are intended for Windows computers.

### Step 1: Prerequisites

Install:

- Python 3.12
- Git
- Node.js
- pnpm

A webcam is required for live workout demonstrations. A recorded push-up video is required for recorded video analysis.

### Step 2: Clone the Repository

```powershell
git clone https://github.com/Sufiyan-404/KineticEye.git
cd KineticEye
```

### Step 3: Create a Python Virtual Environment

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
```

### Step 4: Install Backend Dependencies

```powershell
python -m pip install -r requirements.txt
```

### Step 5: Start the Backend

From the project root:

```powershell
$env:KINETICEYE_ALLOWED_ORIGINS="http://localhost:5173,http://127.0.0.1:5173"

cd person2\src

python -m uvicorn api_server:app --host 127.0.0.1 --port 8000
```

The backend will be available at:

```text
http://127.0.0.1:8000
```

Interactive API documentation:

```text
http://127.0.0.1:8000/docs
```

### Step 6: Configure the Frontend

Open a separate terminal and navigate to the frontend directory.

```powershell
cd frontend
```

Create the local environment configuration:

```powershell
"VITE_API_BASE_URL=http://127.0.0.1:8000" |
    Set-Content -Encoding ascii .env.local
```

### Step 7: Install Frontend Dependencies

```powershell
pnpm install --frozen-lockfile
```

### Step 8: Start the Frontend

```powershell
pnpm dev --port 5173
```

Open the frontend URL displayed in the terminal.

### Step 9: Build the Frontend for Production

```powershell
pnpm exec tsc --noEmit
pnpm build
```

The production website files will be generated inside `frontend/dist`.

## Standalone Python Video Analysis

The core exercise analysis pipeline can also be executed independently of the website.

From `person2/src`:

```powershell
python video_analysis_demo.py "C:\Videos\pushups.mp4"
```

Replace the example video path with the actual location of your recorded exercise video.

For best results, record the exercise from the side with the relevant body joints clearly visible.

The program processes the video, calculates joint angles, evaluates movement phases, counts repetitions and generates frame-level CSV features.

## How to Use the Website

### Recorded Video Analysis

1. Open the deployed KineticEye website.
2. Navigate to the recorded video analysis section.
3. Select a supported MP4 push-up video.
4. Upload the video.
5. Start the analysis.
6. Review repetition counts, detected frames and available form feedback.

### Live Workout Analysis

1. Open the deployed KineticEye website.
2. Navigate to the live workout section.
3. Allow browser webcam permissions.
4. Start the live workout session.
5. Position yourself so that your body landmarks are clearly visible.
6. Perform push-ups while monitoring the repetition count, skeleton overlay and joint angles.
7. Use the reset or stop controls when required.

## Cloud Deployment

KineticEye uses a two-service deployment architecture on Render.

### Backend Deployment

- Service type: Render Web Service
- Runtime: Docker
- Python version: 3.12.10
- Region: Singapore
- Server: Uvicorn
- Framework: FastAPI
- Health endpoint: `/health`

The Dockerfile installs the required Linux system libraries and Python dependencies while preserving the original Person 1 and Person 2 directory structure.

### Frontend Deployment

- Service type: Render Static Site
- Framework: React
- Build tool: Vite
- Node.js version: 26.13.1
- Package manager: pnpm
- Root directory: `frontend`
- Publish directory: `dist`

Build command:

```bash
pnpm install --frozen-lockfile && pnpm build
```

### Production Environment Variables

Frontend:

```env
VITE_API_BASE_URL=https://kineticeye.onrender.com
NODE_VERSION=26.13.1
```

Backend:

```env
KINETICEYE_ALLOWED_ORIGINS=<deployed-frontend-origin>
KINETICEYE_MAX_UPLOAD_MB=25
KINETICEYE_COACH_PROVIDER=off
```

The allowed origin must match the deployed frontend URL exactly, without a trailing slash.

## Testing & Validation

### Automated Backend Testing

The backend includes automated tests covering:

- Joint-angle calculations.
- Landmark visibility validation.
- Landmark coordinate scaling.
- Exercise form analysis.
- Feature extraction.
- Pose adapter integration.
- Repetition counting.
- Recorded video analysis.
- Video repetition integration.
- FastAPI endpoint functionality.
- Error handling and validation.

From the repository root with the backend environment active, run

```powershell
python -m pip install pytest
python -m pytest -q person2/src
```

### Verified Development Results

| Test or Validation | Result |
|---|---|
| Backend automated tests | 379 passed after Phase 2 cloud integration |
| Backend test failures | 0 |
| Python dependency validation | Passed |
| Backend runtime imports | Passed |
| MediaPipe engine initialization | Passed |
| Local frontend production build | Passed |
| Linux Docker image build | Historical pass, Phase 2 image build pending |
| Render backend deployment | Historical deployment, Phase 2 staging pending |
| Render frontend deployment | Historical deployment, Phase 2 staging pending |
| Cloud-based live webcam validation | Pending final manual testing |
| Cloud-based recorded video validation | Pending final manual testing |

## Development & Deployment Status

- [x] Pose estimation implementation
- [x] Body landmark detection
- [x] Joint-angle calculation
- [x] Landmark visibility validation
- [x] Exercise form analysis
- [x] Push-up repetition counting
- [x] Frame-level feature extraction
- [x] Recorded video analysis implementation
- [x] Live webcam analysis implementation
- [x] Real-time skeleton overlay implementation
- [x] FastAPI backend
- [x] WebSocket integration
- [x] React frontend
- [x] Frontend and backend integration code
- [x] Automated backend testing
- [x] Frontend production build
- [x] GitHub repository integration
- [x] Docker deployment configuration
- [x] Render backend deployment
- [x] Render frontend deployment
- [ ] Final production origin configuration verification
- [ ] Final cloud-based live webcam testing
- [ ] Final cloud-based recorded video analysis testing
- [ ] Final exhibition readiness verification

## Security & Reliability

KineticEye includes basic safeguards intended to improve prototype reliability:

- Explicit Cross-Origin Resource Sharing (CORS) configuration.
- WebSocket origin validation.
- Video upload size restrictions.
- Supported file-extension validation.
- Temporary video and CSV file cleanup.
- WebSocket message-size restrictions.
- Frame-resolution validation.
- Basic server concurrency limits.
- Safe API error responses.
- HTTPS and WSS support through Render.

These measures provide basic prototype protections. Full production authentication, advanced rate limiting and comprehensive security assessments remain future improvements.

## Current Limitations

- Automated exercise analysis primarily supports push-ups.
- Exercise angle thresholds require further calibration across different users and recording conditions.
- Pose detection accuracy depends on lighting, camera positioning, body visibility and exercise execution.
- Repetition counts may vary depending on movement depth and landmark detection quality.
- Real-time performance depends on available processing resources and internet connectivity.
- Cloud hosting may introduce cold-start delays and resource limitations.
- Final cloud-based exercise analysis testing is required before wider public use.
- The current system uses AI-based pose estimation combined with rule-based exercise evaluation rather than a separately trained exercise classification model.
- KineticEye is an educational fitness analytics prototype and is not a medical diagnostic or injury-prevention system.

## Future Improvements

- Automated analysis for squats, lunges, bicep curls and other exercises.
- Machine learning-based exercise classification.
- Personalized exercise feedback.
- Improved repetition-quality scoring.
- Long-term workout history and progress analytics.
- User authentication and profile management enhancements.
- Face-based identity verification.
- Improved mobile responsiveness.
- Dedicated mobile application.
- Advanced cloud resource management.
- Improved production security and access controls.
- Larger-scale exercise dataset collection.
- Further experimental validation and academic research.

## Team Contributions

KineticEye was developed collaboratively by a team of three students.

| Team Member | Primary Responsibilities |
|---|---|
| Person 1 | Pose estimation, body landmark detection and computer vision |
| Person 2 | Joint-angle mathematics, exercise form analysis, feature extraction, repetition counting, backend integration and testing |
| Person 3 | Frontend development, website design, user interface and user experience |

The team collaborated on project integration, debugging, testing, deployment, documentation and exhibition preparation.

## Acknowledgements & AI-Assisted Development

KineticEye was developed with assistance from **ChatGPT (OpenAI)** and **Claude (Anthropic)** for technical guidance, code drafting and refinement, debugging, test development, documentation and deployment support.

The project team guided the requirements, architecture, implementation decisions, integration, testing and validation.

AI-assisted development supported the team's understanding of computer vision, artificial intelligence, mathematical modelling, software engineering and cloud deployment.

## Project Status

KineticEye is an actively developing, cloud-deployed AIML mini-project prototype.

The project demonstrates the integration of AI-powered pose estimation, mathematical movement analysis, rule-based exercise evaluation, automatic repetition counting, backend APIs and interactive web technologies into a unified sports analytics platform.

**KineticEye — Movement, Measured.**
