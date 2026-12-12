"""
api_server.py

A small FastAPI backend for the KineticEye project. A frontend uploads a
recorded push-up video; this server runs the EXISTING video pipeline on it and
returns the result as JSON.

Where this module fits in the project:

    frontend (browser)
          |   POST /analyze-video  (multipart/form-data, field "file")
          v
    api_server.py            <-- THIS FILE: checks the upload, saves it to a
          |                      temporary folder, calls the pipeline, deletes
          |                      the temporary files, returns JSON
          v
    video_analysis_demo.process_video()      (existing: pose detection, angles,
                                              form analysis, feature rows,
                                              repetition counter, CSV)

This file contains NO pose detection, angle maths, form rules or repetition
counting. It only wraps process_video(); every number in the answer comes from
that function.

Endpoints
    GET  /health          {"status": "healthy"}
    POST /analyze-video   upload one .mp4 video; answer:
        {"frames_processed": 300, "frames_with_person": 288, "repetitions": 7,
         "analysis_status": "calibration_pending"}

    "calibration_pending" means: the repetition count is provisional. The
    TOP / BOTTOM angle thresholds in form_analyzer.py are initial engineering
    values that have not been calibrated on real videos yet.

Errors always look like this, with a fixed message and NEVER a file path or a
stack trace (the details are written to the server log instead):
    {"error": {"code": "unsupported_file_type", "message": "..."}}

        400 empty_upload / invalid_request   415 unsupported_file_type
        413 file_too_large                   422 unreadable_video
        500 analysis_failed                  503 analysis_unavailable

Settings (environment variables, read once when the server starts)
    KINETICEYE_MAX_UPLOAD_MB      largest accepted upload, default 100
    KINETICEYE_ALLOWED_ORIGINS    comma-separated list of frontend origins that
                                  may call this API from a browser (CORS),
                                  default: the usual local development servers.
                                  "*" is refused on purpose.

Run it from person2/src (so the other project modules can be imported):
    python -m uvicorn api_server:app --host 127.0.0.1 --port 8000 --reload
Interactive documentation: http://127.0.0.1:8000/docs

Needs the packages in backend_requirements.txt, plus the packages the existing
pipeline already needs (OpenCV, MediaPipe, NumPy).
"""

import asyncio
import logging
import os
import re
import shutil
import tempfile
from contextlib import suppress
from dataclasses import dataclass
from threading import Event
from time import perf_counter
from typing import Any, Callable, Literal, Mapping, NamedTuple, Optional, Tuple, Type

from fastapi import APIRouter, Depends, FastAPI, File, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from starlette.datastructures import Headers, MutableHeaders
from starlette.exceptions import HTTPException

logger = logging.getLogger("kineticeye.api")


# ===========================================================================
# 1. CONSTANTS
# ===========================================================================

ANALYZE_PATH = "/analyze-video"

# Value of "analysis_status" while the repetition thresholds are uncalibrated.
ANALYSIS_STATUS_CALIBRATION_PENDING = "calibration_pending"

DEFAULT_MAX_UPLOAD_MB = 100

# Where a browser app usually runs during local development (React/Next.js use
# port 3000, Vite uses 5173).
DEFAULT_ALLOWED_ORIGINS = (
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
)

# Only these video types are accepted (compared in lower case).
SUPPORTED_EXTENSIONS = (".mp4",)

# The upload is copied to disk in pieces of this size, so a whole video is
# never held in memory.
UPLOAD_CHUNK_SIZE = 1024 * 1024            # 1 MB

# A multipart request is slightly bigger than the file inside it (boundaries,
# headers). This allowance keeps the early size check from being too strict.
MULTIPART_OVERHEAD_BYTES = 64 * 1024

ENV_MAX_UPLOAD_MB = "KINETICEYE_MAX_UPLOAD_MB"
ENV_ALLOWED_ORIGINS = "KINETICEYE_ALLOWED_ORIGINS"

# Phrases (lower case) in VideoAnalysisError messages that mean "the uploaded
# video itself is the problem". The wording comes from video_analysis_demo.py.
# Every other VideoAnalysisError is treated as a SERVER problem, so an
# unexpected failure is never blamed on the user.
UNREADABLE_VIDEO_PHRASES = ("could not open", "no frames could be read")


# ===========================================================================
# 2. SETTINGS
# ===========================================================================

@dataclass(frozen=True)
class ApiSettings:
    """Everything that can be configured. Create it with from_environment()."""

    max_upload_bytes: int
    allowed_origins: Tuple[str, ...]
    allowed_extensions: Tuple[str, ...] = SUPPORTED_EXTENSIONS
    video_max_edge: int = 0
    video_target_fps: int = 0
    video_timeout_seconds: int = 90
    video_max_frames: int = 3600

    def __post_init__(self):
        if self.max_upload_bytes <= 0:
            raise ValueError("max_upload_bytes must be greater than 0.")
        if self.video_max_edge and not 480 <= self.video_max_edge <= 3840:
            raise ValueError("KINETICEYE_VIDEO_MAX_EDGE must be 0 or 480–3840.")
        if self.video_target_fps and not 15 <= self.video_target_fps <= 60:
            raise ValueError("KINETICEYE_VIDEO_TARGET_FPS must be 0 or 15–60.")
        if not 1 <= self.video_timeout_seconds <= 300 or not 1 <= self.video_max_frames <= 18000:
            raise ValueError("Invalid video time or frame limit.")
        for origin in self.allowed_origins:
            if not re.fullmatch(r"https?://[^/\s*]+", origin):
                raise ValueError(
                    f"Invalid allowed origin {origin!r}. Use an explicit "
                    "origin such as http://localhost:3000 (no '*', no path, "
                    "no trailing slash).")

    @classmethod
    def from_environment(
            cls, environ: Optional[Mapping[str, str]] = None) -> "ApiSettings":
        """Read the settings from environment variables (see module docs)."""
        environ = os.environ if environ is None else environ

        raw_mb = environ.get(ENV_MAX_UPLOAD_MB, "").strip()
        try:
            max_mb = float(raw_mb) if raw_mb else float(DEFAULT_MAX_UPLOAD_MB)
        except ValueError:
            raise ValueError(
                f"{ENV_MAX_UPLOAD_MB} must be a number, but got {raw_mb!r}."
            ) from None
        if max_mb <= 0:
            raise ValueError(f"{ENV_MAX_UPLOAD_MB} must be greater than 0.")

        raw_origins = environ.get(ENV_ALLOWED_ORIGINS, "").strip()
        if raw_origins:
            origins = tuple(item.strip().rstrip("/")
                            for item in raw_origins.split(",") if item.strip())
            if not origins:
                raise ValueError(
                    f"{ENV_ALLOWED_ORIGINS} contains no origin. Give a "
                    "comma-separated list such as http://localhost:3000")
        else:
            origins = DEFAULT_ALLOWED_ORIGINS

        return cls(max_upload_bytes=int(max_mb * 1024 * 1024),
                   allowed_origins=origins,
                   video_max_edge=int(environ.get("KINETICEYE_VIDEO_MAX_EDGE", "0")),
                   video_target_fps=int(environ.get("KINETICEYE_VIDEO_TARGET_FPS", "0")),
                   video_timeout_seconds=int(environ.get("KINETICEYE_VIDEO_TIMEOUT_SECONDS", "90")),
                   video_max_frames=int(environ.get("KINETICEYE_VIDEO_MAX_FRAMES", "3600")))


def get_settings() -> ApiSettings:
    """Dependency: the settings of this server (create_app() replaces it)."""
    return ApiSettings.from_environment()


# ===========================================================================
# 3. ERRORS (one fixed, path-free message per kind of problem)
# ===========================================================================

class ApiError(Exception):
    """A problem to report to the client as {"error": {"code", "message"}}."""

    def __init__(self, status_code: int, code: str, message: str):
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message


def error_response(status_code: int, code: str, message: str) -> JSONResponse:
    """The one JSON shape used for every error."""
    return JSONResponse(
        status_code=status_code,
        content={"error": {"code": code, "message": message}})


def _megabytes(size_in_bytes: int) -> str:
    return f"{size_in_bytes / (1024 * 1024):g} MB"


def file_too_large_error(max_bytes: int) -> ApiError:
    return ApiError(
        413, "file_too_large",
        f"The video is larger than the {_megabytes(max_bytes)} limit. "
        "Upload a shorter or smaller recording.")


def classify_video_error(message: str) -> ApiError:
    """
    Turn the message of a VideoAnalysisError into a safe ApiError.

    The message itself is NEVER sent to the client (it can contain file paths).
    """
    if message.startswith("Video rotation unsupported"):
        return ApiError(422, "unsupported_rotation", "Export an upright MP4 without a rotation tag and retry.")
    lowered = message.lower()
    if any(phrase in lowered for phrase in UNREADABLE_VIDEO_PHRASES):
        return ApiError(
            422, "unreadable_video",
            "The video could not be read. Upload a valid .mp4 recording (the "
            "file may be damaged or use an unsupported video format).")
    return ApiError(
        500, "analysis_failed",
        "The video could not be analysed because of a problem on the server. "
        "Please try again later.")


# ===========================================================================
# 4. RESPONSE MODEL
# ===========================================================================

class AnalysisResponse(BaseModel):
    """What POST /analyze-video returns."""

    frames_processed: int = Field(
        ..., description="Number of video frames that were decoded and analysed.")
    frames_with_person: int = Field(
        ..., description="How many of those frames contained a detected person.")
    repetitions: int = Field(
        ..., description="Completed repetitions counted (provisional, see analysis_status).")
    form_feedback: Optional[dict] = None
    coaching_token: Optional[str] = None
    hosted_coaching_enabled: Optional[bool] = None
    analysis_status: str = Field(
        ..., description="'calibration_pending': the repetition thresholds "
                         "have not been calibrated on real videos yet.")


# ===========================================================================
# 5. THE EXISTING PIPELINE (loaded only when needed)
# ===========================================================================

class VideoPipeline(NamedTuple):
    """The two things this server needs from video_analysis_demo."""

    process_video: Callable[..., Any]          # process_video(video, csv, ...)
    error_class: Type[Exception]               # VideoAnalysisError
    analyze_recorded: Optional[Callable[..., Any]] = None


def load_pipeline() -> VideoPipeline:
    """
    Import and return the real pipeline from video_analysis_demo.py.

    Importing it loads OpenCV and MediaPipe, which is slow, so it happens only
    when an upload has passed the cheap checks (and never for /health).
    """
    try:
        import video_analysis_demo
    except Exception:
        logger.exception("The video-analysis pipeline could not be imported.")
        raise ApiError(
            503, "analysis_unavailable",
            "The analysis engine is not available on this server.") from None
    return VideoPipeline(
        process_video=video_analysis_demo.process_video,
        error_class=video_analysis_demo.VideoAnalysisError,
        analyze_recorded=video_analysis_demo.analyze_recorded)


def get_pipeline_loader() -> Callable[[], VideoPipeline]:
    """
    Dependency: the function that loads the pipeline. It returns the function
    itself (it does not call it), so the handler decides WHEN to load. The
    tests replace this dependency with a loader that returns a fake pipeline.
    """
    return load_pipeline


# ===========================================================================
# 6. HELPERS FOR THE UPLOAD
# ===========================================================================

def validate_upload_filename(filename: Optional[str],
                             settings: ApiSettings) -> str:
    """
    Check the file extension and return it in lower case (for example ".mp4").

    Only the extension is used. The client's file name is never used to build
    a path on this server.
    """
    extension = os.path.splitext((filename or "").strip())[1].lower()
    if extension not in settings.allowed_extensions:
        allowed = ", ".join(settings.allowed_extensions)
        raise ApiError(415, "unsupported_file_type",
                       f"Unsupported file type. Upload a video in one of "
                       f"these formats: {allowed}")
    return extension


async def save_upload(upload: Any, destination: str, max_bytes: int) -> int:
    """
    Copy an uploaded file to `destination` piece by piece and return its size.

    At most UPLOAD_CHUNK_SIZE bytes are in memory at a time. Raises ApiError
    if the upload is empty (400) or larger than max_bytes (413).
    """
    total = 0
    with open(destination, "wb") as output:
        while True:
            chunk = await upload.read(UPLOAD_CHUNK_SIZE)
            if not chunk:
                break
            total += len(chunk)
            if total > max_bytes:
                raise file_too_large_error(max_bytes)
            await run_in_threadpool(output.write, chunk)
    if total == 0:
        raise ApiError(400, "empty_upload", "The uploaded file is empty.")
    return total


def make_work_directory() -> str:
    """A new private temporary folder for ONE request (video + CSV)."""
    return tempfile.mkdtemp(prefix="kineticeye_")


def remove_work_directory(path: str) -> None:
    """Delete the temporary folder and everything in it. Never raises."""
    shutil.rmtree(path, ignore_errors=True)


def _load_form_feedback(csv_path: str) -> Optional[dict]:
    """Best-effort optional review feedback; never fail the base analysis."""
    try:
        from feedback_report import build_feedback_report
        return build_feedback_report(csv_path)
    except Exception:
        logger.exception("Optional form feedback was unavailable.")
        return None


async def run_analysis(pipeline: VideoPipeline, video_path: str,
                       csv_path: str, settings=None, progress=None,
                       cancelled=None, exercise="pushup", engine=None) -> AnalysisResponse:
    """
    Run the existing, BLOCKING pipeline in a worker thread (so the server can
    keep answering other requests meanwhile) and turn its summary into the
    response. Every failure becomes an ApiError with a safe message.
    """
    from pose_engine import PoseEngineUnavailable, selected_pose_config

    runner = getattr(pipeline, "analyze_recorded", None)
    try:
        if runner is None:
            if engine == "yolo":
                raise PoseEngineUnavailable("YOLO is unavailable on this analysis path.")
            if exercise != "pushup":
                raise ApiError(503, "exercise_unavailable", "Squat analysis is unavailable.")
            summary = await run_in_threadpool(
                pipeline.process_video, video_path, csv_path, progress_every=0)
            feedback = await run_in_threadpool(_load_form_feedback, csv_path)
        else:
            from video_analysis_demo import VideoOptions
            options = VideoOptions(settings.video_max_edge, settings.video_target_fps,
                                   settings.video_timeout_seconds, settings.video_max_frames,
                                   cancelled=cancelled, exercise=exercise, pose_config=selected_pose_config(engine))
            summary, feedback = await run_in_threadpool(runner, video_path, options, progress)
        return AnalysisResponse(
            frames_processed=int(summary.frames_processed),
            frames_with_person=int(summary.frames_with_person),
            repetitions=int(summary.repetitions),
            analysis_status=ANALYSIS_STATUS_CALIBRATION_PENDING,
            form_feedback=feedback)
    except PoseEngineUnavailable as error:
        raise ApiError(503, "pose_engine_unavailable", str(error)) from None
    except ApiError:
        raise
    except pipeline.error_class as error:
        if runner is not None:
            from video_analysis_demo import VideoCancelled, VideoSizeLimit, VideoTimeLimit
            if isinstance(error, VideoCancelled):
                logger.info("Stopped recorded analysis after the client disconnected.")
                raise ApiError(499, "analysis_cancelled", "Video analysis was cancelled.") from error
        # The message may contain file paths: it goes to the log only.
        logger.warning("Video analysis failed: %s", error)
        if runner is not None:
            if isinstance(error, VideoTimeLimit):
                raise ApiError(504, "analysis_timeout",
                               "Analysis took too long. Try a shorter recording.") from error
            if isinstance(error, VideoSizeLimit):
                raise ApiError(422, "video_limit_exceeded",
                               "The recording has too many frames or is above the resolution limit.") from error
        raise classify_video_error(str(error)) from error
    except Exception as error:
        logger.exception("Unexpected error during video analysis.")
        raise ApiError(
            500, "analysis_failed",
            "The video could not be analysed because of a problem on the "
            "server. Please try again later.") from error


# ===========================================================================
# 7. ENDPOINTS
# ===========================================================================

router = APIRouter()


@router.get("/pose-engines")
async def pose_engines():
    from pose_engine import available_pose_engines
    return JSONResponse(await run_in_threadpool(available_pose_engines), headers={"Cache-Control": "no-store"})


@router.get("/health")
def health() -> dict:
    """Is the server running? Does not load the analysis engine."""
    return {"status": "healthy"}


@router.get("/analysis-progress/{analysis_id}")
async def analysis_progress(request: Request, analysis_id: str):
    progress = request.app.state.analysis_progress.get(analysis_id)
    if progress is None:
        raise ApiError(404, "analysis_not_active", "The analysis is no longer active.")
    return JSONResponse(progress, headers={"Cache-Control": "no-store"})


@router.post(ANALYZE_PATH, response_model=AnalysisResponse, response_model_exclude_none=True)
async def analyze_video(
        request: Request,
        file: UploadFile = File(..., description="The workout video (.mp4)."),
        settings: ApiSettings = Depends(get_settings),
        pipeline_loader: Callable[[], VideoPipeline] = Depends(
            get_pipeline_loader),
        exercise: Literal["pushup", "squat"] = "pushup",
        engine: Literal["mediapipe", "yolo"] | None = None,
) -> AnalysisResponse:
    """
    Analyse an uploaded push-up video with the existing pipeline.

    The uploaded video lives in a temporary folder for the duration of the request.
    """
    state = request.app.state
    work_directory = None
    owns_slot = False
    disconnect_watcher = None
    disconnected = Event()
    analysis_id = request.headers.get("x-analysis-id", "")
    valid_id = re.fullmatch(r"[a-f0-9-]{36}", analysis_id) is not None
    loop = asyncio.get_running_loop()
    started = perf_counter()

    def publish(decoded, total):
        if valid_id and analysis_id in state.analysis_progress:
            state.analysis_progress[analysis_id] = {
                "stage": "analyzing", "frames_decoded": decoded, "estimated_frames": total}

    async def watch_disconnect():
        # FastAPI has already read the multipart body before invoking the route.
        while (await request.receive())["type"] != "http.disconnect":
            pass
        disconnected.set()

    try:
        extension = validate_upload_filename(file.filename, settings)
        if valid_id and analysis_id in state.analysis_progress:
            raise ApiError(409, "analysis_in_progress", "This analysis is already running.")
        if state.video_busy:
            raise ApiError(503, "analysis_busy", "Video analysis is busy. Try again shortly.")
        state.video_busy = owns_slot = True
        if valid_id:
            state.analysis_progress[analysis_id] = {"stage": "preparing"}
        if isinstance(request, Request):
            disconnect_watcher = asyncio.create_task(watch_disconnect())
        work_directory = make_work_directory()
        video_path = os.path.join(work_directory, "upload" + extension)
        csv_path = os.path.join(work_directory, "features.csv")
        copied = await save_upload(file, video_path, settings.max_upload_bytes)
        copy_done = perf_counter()
        pipeline = await run_in_threadpool(pipeline_loader)
        pipeline_ready = perf_counter()

        def progress(decoded, total):
            if valid_id:
                loop.call_soon_threadsafe(publish, decoded, total)

        result = await run_analysis(
            pipeline, video_path, csv_path, settings, progress, disconnected.is_set, exercise, engine)
        if result.form_feedback and "coaching_signals" in result.form_feedback:
            result.coaching_token = state.coaching.remember(
                result.frames_processed, result.frames_with_person, result.repetitions,
                result.form_feedback["coaching_signals"])
            result.hosted_coaching_enabled = state.coaching.provider is not None
        logger.info("Video bytes=%d temp_copy=%.3fs pipeline_load=%.3fs pipeline_and_report=%.3fs",
                    copied, copy_done-started, pipeline_ready-copy_done, perf_counter()-pipeline_ready)
        return result
    finally:
        try:
            if disconnect_watcher is not None:
                disconnect_watcher.cancel()
                with suppress(asyncio.CancelledError):
                    await disconnect_watcher
        finally:
            try:
                if work_directory is not None:
                    remove_work_directory(work_directory)
                await file.close()
            finally:
                if owns_slot:
                    if valid_id:
                        state.analysis_progress.pop(analysis_id, None)
                    state.video_busy = False


# ===========================================================================
# 8. THE APPLICATION
# ===========================================================================

async def handle_api_error(request: Request, error: ApiError) -> JSONResponse:
    return error_response(error.status_code, error.code, error.message)


async def handle_validation_error(
        request: Request, error: RequestValidationError) -> JSONResponse:
    if request.url.path == "/coaching":
        return error_response(422, "invalid_coaching_request",
                              "Send a valid coaching token and experience level.")
    # FastAPI's default answer lists internal field details; send a plain one.
    return error_response(
        422, "invalid_request",
        "Send the video as multipart/form-data in a field named 'file'.")


class UploadBodyLimitExceeded(HTTPException):
    def __init__(self):
        super().__init__(status_code=413)


async def handle_upload_body_limit(request, _error):
    error = file_too_large_error(request.app.state.max_upload_bytes)
    return error_response(error.status_code, error.code, error.message)


class UploadBodyLimit:
    """Bound aggregate request bytes before FastAPI spools the multipart body."""

    def __init__(self, app, max_upload_bytes):
        self.app = app
        self.max_upload_bytes = max_upload_bytes
        self.limit = max_upload_bytes + MULTIPART_OVERHEAD_BYTES

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope["path"] != ANALYZE_PATH:
            await self.app(scope, receive, send)
            return

        async def no_store(message):
            if message["type"] == "http.response.start":
                MutableHeaders(scope=message)["Cache-Control"] = "no-store"
            await send(message)

        if scope["method"] != "POST":
            await self.app(scope, receive, no_store)
            return

        declared = Headers(scope=scope).get("content-length")
        if declared is not None:
            try:
                declared_bytes = int(declared)
                if declared_bytes < 0:
                    raise ValueError
            except ValueError:
                response = error_response(400, "invalid_request", "The Content-Length header is invalid.")
                await response(scope, receive, no_store)
                return
            if declared_bytes > self.limit:
                error = file_too_large_error(self.max_upload_bytes)
                await error_response(error.status_code, error.code, error.message)(scope, receive, no_store)
                return

        received = 0

        async def bounded_receive():
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > self.limit:
                    raise UploadBodyLimitExceeded()
            return message

        await self.app(scope, bounded_receive, no_store)


def create_app(settings: Optional[ApiSettings] = None) -> FastAPI:
    """Build the FastAPI application (tests pass their own settings)."""
    settings = settings or ApiSettings.from_environment()

    app = FastAPI(
        title="KineticEye API",
        version="0.1.0",
        description="Upload a recorded push-up video and get the analysis "
                    "summary as JSON.")
    app.dependency_overrides[get_settings] = lambda: settings
    app.state.max_upload_bytes = settings.max_upload_bytes
    app.state.video_busy = False
    app.state.analysis_progress = {}

    app.add_exception_handler(ApiError, handle_api_error)
    app.add_exception_handler(RequestValidationError, handle_validation_error)

    app.add_exception_handler(UploadBodyLimitExceeded, handle_upload_body_limit)
    app.add_middleware(UploadBodyLimit, max_upload_bytes=settings.max_upload_bytes)

    # Added LAST so it wraps everything: even the error answers above carry the
    # CORS headers a browser needs to read them.
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(settings.allowed_origins),   # explicit, never "*"
        allow_credentials=False,
        allow_methods=["GET", "POST"],
        allow_headers=["Content-Type", "Accept", "X-Analysis-ID"],
    )

    app.include_router(router)
    from coaching import CoachingService, router as coaching_router
    app.state.coaching = CoachingService.from_environment()
    app.include_router(coaching_router)
    from the_eye import EyeService, router as eye_router
    app.state.eye = EyeService.from_environment()
    app.include_router(eye_router)

    # Additive live webcam endpoint. Existing recorded-video routes are unchanged.
    from live_ws import router as live_router
    app.state.live_allowed_origins = settings.allowed_origins
    app.state.active_live_sessions = 0
    app.state.max_live_sessions = 2
    app.include_router(live_router)
    return app


app = create_app()
