"""
test_api_server.py

Tests for api_server.py (the FastAPI backend that wraps process_video()).

The real video pipeline is NEVER used: every test gives the server a FAKE
pipeline, so no video file, OpenCV, MediaPipe or network access is needed.

Two groups of tests:

  * "logic" tests call the helper functions and the endpoint function
    directly, with fake uploads. They check the streaming copy, the size
    limits, the error messages, the cleanup of temporary files and that the
    blocking pipeline runs in a worker thread.
  * "HTTP" tests (names start with test_http_) send real requests through
    FastAPI's TestClient (which needs the `httpx` package): status codes, the
    JSON shape, CORS and the /docs description.

Run either way (from person2/src):
    python test_api_server.py
    pytest -v test_api_server.py

If FastAPI is not installed, pytest SKIPS this whole file and says why:
    python -m pip install -r backend_requirements.txt
"""

import asyncio
import contextlib
import logging
import os
import sys
import threading
import types
from pathlib import Path
from typing import Any, Dict, List, Optional

try:
    import pytest
except ImportError:                      # the tests also run without pytest
    pytest = None

try:
    import api_server
except ImportError as import_error:      # FastAPI & friends are not installed
    if pytest is not None:
        pytest.skip(
            f"The FastAPI backend packages are not installed ({import_error}). "
            "Run: python -m pip install -r backend_requirements.txt",
            allow_module_level=True)
    raise

from api_server import (
    ANALYSIS_STATUS_CALIBRATION_PENDING,
    DEFAULT_ALLOWED_ORIGINS,
    DEFAULT_MAX_UPLOAD_MB,
    ENV_ALLOWED_ORIGINS,
    ENV_MAX_UPLOAD_MB,
    UPLOAD_CHUNK_SIZE,
    ApiError,
    ApiSettings,
    classify_video_error,
    save_upload,
    validate_upload_filename,
)

# The server writes failure details to this logger (see the tests below). Keep
# them out of the test output; the logging tests attach their own handler.
api_server.logger.addHandler(logging.NullHandler())
api_server.logger.propagate = False

MB = 1024 * 1024
ORIGIN = "http://localhost:3000"
SETTINGS = ApiSettings(max_upload_bytes=10 * MB, allowed_origins=(ORIGIN,))
SECRET_PATH = r"C:\Users\someone\AppData\Local\Temp\kineticeye_x\upload.mp4"

# The exact messages that video_analysis_demo.py raises, copied from its source.
MSG_COULD_NOT_OPEN = (
    f"OpenCV could not open {SECRET_PATH} as a video. The file may be damaged, "
    "not a video, or in a format your OpenCV cannot read. Try an .mp4 file.")
MSG_NO_FRAMES = (
    f"No frames could be read from {SECRET_PATH}. "
    "The video may be empty or damaged.")
MSG_DETECTOR_MISSING = (
    "Person 1's pose detector was not found at: "
    r"C:\project\person1\src\pose_detector.py" "\n"
    "It should be person1/src/pose_detector.py, next to the person2 folder.")
MSG_CSV_WRITE = (
    rf"Could not write the CSV file {SECRET_PATH}: Permission denied" "\n"
    "Is the file open in another program (for example Excel)?")


# ---- Fakes and helpers (their names do not start with "test_") -----------

class FakeVideoAnalysisError(Exception):
    """Stands in for video_analysis_demo.VideoAnalysisError."""


class FakeUpload:
    """Stands in for FastAPI's UploadFile (async read/close, a file name)."""

    def __init__(self, data: bytes = b"video bytes", filename: str = "clip.mp4"):
        self.data = data
        self.filename = filename
        self.position = 0
        self.read_sizes: List[int] = []
        self.closed = False
        self.close_calls = 0

    async def read(self, size: int = -1) -> bytes:
        self.read_sizes.append(size)
        end = len(self.data) if size is None or size < 0 else self.position + size
        chunk = self.data[self.position:end]
        self.position += len(chunk)
        return chunk

    async def close(self) -> None:
        self.closed = True
        self.close_calls += 1


class FakePipeline:
    """
    A fake process_video() with its error class. It records how it was called
    and what the uploaded file looked like at that moment.
    """

    def __init__(self, behaviour: Optional[Any] = None,
                 frames_processed: int = 300, frames_with_person: int = 288,
                 repetitions: int = 7):
        self.behaviour = behaviour          # an exception instance to raise
        self.summary = types.SimpleNamespace(
            frames_processed=frames_processed,
            frames_with_person=frames_with_person, repetitions=repetitions,
            output_csv="not-for-clients.csv")
        self.error_class = FakeVideoAnalysisError
        self.calls: List[Dict[str, Any]] = []
        self.thread_ids: List[int] = []

    def process_video(self, video_path, output_csv=None, progress_every=None):
        self.thread_ids.append(threading.get_ident())
        record = {"video_path": video_path, "output_csv": output_csv,
                  "progress_every": progress_every,
                  "video_existed": os.path.isfile(video_path),
                  "video_size": (os.path.getsize(video_path)
                                 if os.path.isfile(video_path) else None)}
        self.calls.append(record)
        if isinstance(self.behaviour, BaseException):
            raise self.behaviour
        with open(output_csv, "w", encoding="utf-8") as file:   # like the real one
            file.write("frame_number\n")
        return self.summary

    def loader(self):
        return self


class LogCollector(logging.Handler):
    """Collects the log records the server writes."""

    def __init__(self):
        super().__init__(level=logging.DEBUG)
        self.records: List[logging.LogRecord] = []

    def emit(self, record):
        self.records.append(record)


@contextlib.contextmanager
def collected_logs():
    collector = LogCollector()
    api_server.logger.addHandler(collector)
    try:
        yield collector.records
    finally:
        api_server.logger.removeHandler(collector)


@contextlib.contextmanager
def tracked_work_directories():
    """Record every temporary folder the server creates (and where)."""
    created: List[str] = []
    real = api_server.make_work_directory

    def recording() -> str:
        path = real()
        created.append(path)
        return path

    api_server.make_work_directory = recording
    try:
        yield created
    finally:
        api_server.make_work_directory = real


def run(coroutine):
    return asyncio.run(coroutine)


def call_endpoint(upload: FakeUpload, pipeline: FakePipeline,
                  settings: ApiSettings = SETTINGS):
    """Call the endpoint function directly (no HTTP)."""
    return run(api_server.analyze_video(
        request=types.SimpleNamespace(app=api_server.create_app(settings), headers={}),
        file=upload, settings=settings, pipeline_loader=pipeline.loader))


def expect_api_error(function, *args, **kwargs) -> ApiError:
    """Run function(...) (a coroutine function is awaited); return the ApiError."""
    if function is api_server.analyze_video:
        kwargs["request"] = types.SimpleNamespace(
            app=api_server.create_app(kwargs.get("settings", SETTINGS)), headers={})
    try:
        result = function(*args, **kwargs)
        if asyncio.iscoroutine(result):
            run(result)
    except ApiError as error:
        return error
    raise AssertionError("expected an ApiError, but nothing was raised")


def expect_value_error(function, *args, **kwargs) -> str:
    try:
        function(*args, **kwargs)
    except ValueError as error:
        return str(error)
    raise AssertionError("expected a ValueError, but nothing was raised")


def assert_no_secrets(text: str) -> None:
    """Nothing that could expose server internals may be in an API answer."""
    for forbidden in ("kineticeye_", "AppData", "C:\\", "person1", "pose_detector",
                      "Traceback", 'File "', "Permission denied", "OpenCV",
                      "not-for-clients"):
        assert forbidden not in text, forbidden


# ===========================================================================
# 1. Settings
# ===========================================================================

def test_default_settings():
    settings = ApiSettings.from_environment({})
    assert settings.max_upload_bytes == DEFAULT_MAX_UPLOAD_MB * MB
    assert settings.allowed_origins == DEFAULT_ALLOWED_ORIGINS
    assert settings.allowed_extensions == (".mp4",)


def test_settings_can_be_set_from_environment_variables():
    settings = ApiSettings.from_environment({
        ENV_MAX_UPLOAD_MB: "2.5",
        ENV_ALLOWED_ORIGINS: " http://localhost:3000/ , https://app.example.com ",
    })
    assert settings.max_upload_bytes == int(2.5 * MB)
    assert settings.allowed_origins == ("http://localhost:3000",
                                        "https://app.example.com")


def test_the_default_origins_are_local_development_servers_only():
    assert DEFAULT_ALLOWED_ORIGINS
    for origin in DEFAULT_ALLOWED_ORIGINS:
        assert origin.startswith(("http://localhost:", "http://127.0.0.1:"))
    assert "*" not in DEFAULT_ALLOWED_ORIGINS


def test_invalid_upload_limits_are_refused():
    for bad in ("big", "0", "-5", "nan-ish"):
        message = expect_value_error(ApiSettings.from_environment,
                                     {ENV_MAX_UPLOAD_MB: bad})
        assert ENV_MAX_UPLOAD_MB in message, bad
    expect_value_error(ApiSettings, max_upload_bytes=0, allowed_origins=())


def test_unrestricted_or_malformed_origins_are_refused():
    for bad in ("*", "http://*", "http://*.example.com", "localhost:3000",
                "ftp://example.com", "http://localhost:3000/app", "null", ""):
        expect_value_error(ApiSettings.from_environment,
                           {ENV_ALLOWED_ORIGINS: f"http://localhost:3000,{bad}"}
                           if bad else {ENV_ALLOWED_ORIGINS: ",,"})
    expect_value_error(ApiSettings, max_upload_bytes=1,
                       allowed_origins=("*",))


# ===========================================================================
# 2. File name validation
# ===========================================================================

def test_mp4_files_are_accepted_in_any_letter_case():
    for name in ("clip.mp4", "CLIP.MP4", "My Push-Up.Mp4", "a.b.c.mp4"):
        assert validate_upload_filename(name, SETTINGS) == ".mp4"


def test_other_file_types_and_missing_names_are_refused():
    for name in ("clip.avi", "clip.mov", "clip.mp4.exe", "clip.mp4.txt", "clip",
                 "mp4", ".mp4x", "", None, "   "):
        error = expect_api_error(validate_upload_filename, name, SETTINGS)
        assert (error.status_code, error.code) == (415, "unsupported_file_type")
        assert ".mp4" in error.message


def test_the_clients_file_name_is_only_used_for_its_extension():
    # A hostile name must not influence any path: only ".mp4" comes out.
    assert validate_upload_filename("../../evil.mp4", SETTINGS) == ".mp4"
    assert validate_upload_filename("C:\\Windows\\x.mp4", SETTINGS) == ".mp4"


# ===========================================================================
# 3. Streaming the upload to disk
# ===========================================================================

def test_the_upload_is_copied_in_chunks_and_never_read_all_at_once():
    data = bytes(range(256)) * 14000                     # ~3.4 MB
    upload = FakeUpload(data)
    with tracked_work_directories() as created:
        directory = api_server.make_work_directory()
        try:
            target = os.path.join(directory, "upload.mp4")
            size = run(save_upload(upload, target, 10 * MB))
            with open(target, "rb") as file:
                assert file.read() == data
        finally:
            api_server.remove_work_directory(directory)
    assert size == len(data)
    assert upload.read_sizes and set(upload.read_sizes) == {UPLOAD_CHUNK_SIZE}
    assert len(upload.read_sizes) >= len(data) // UPLOAD_CHUNK_SIZE
    assert created == [directory]


def test_an_empty_upload_is_refused():
    with tracked_work_directories():
        directory = api_server.make_work_directory()
        try:
            error = expect_api_error(save_upload, FakeUpload(b""),
                                     os.path.join(directory, "u.mp4"), MB)
        finally:
            api_server.remove_work_directory(directory)
    assert (error.status_code, error.code) == (400, "empty_upload")


def test_a_too_large_upload_is_refused_early_in_the_stream():
    upload = FakeUpload(bytes(10 * MB))                   # 10 chunks available
    directory = api_server.make_work_directory()
    try:
        error = expect_api_error(save_upload, upload,
                                 os.path.join(directory, "u.mp4"),
                                 int(1.5 * MB))
    finally:
        api_server.remove_work_directory(directory)
    assert (error.status_code, error.code) == (413, "file_too_large")
    assert len(upload.read_sizes) <= 3                    # stopped, not drained
    assert "1.5 MB" in error.message


def test_the_size_limit_is_exact():
    directory = api_server.make_work_directory()
    try:
        target = os.path.join(directory, "u.mp4")
        assert run(save_upload(FakeUpload(bytes(1000)), target, 1000)) == 1000
        error = expect_api_error(save_upload, FakeUpload(bytes(1001)), target,
                                 1000)
        assert error.status_code == 413
    finally:
        api_server.remove_work_directory(directory)


# ===========================================================================
# 4. Safe error messages
# ===========================================================================

def test_unreadable_video_messages_become_422_without_the_original_text():
    for message in (MSG_COULD_NOT_OPEN, MSG_NO_FRAMES):
        error = classify_video_error(message)
        assert (error.status_code, error.code) == (422, "unreadable_video")
        assert_no_secrets(error.message)


def test_every_other_pipeline_problem_is_a_500_without_the_original_text():
    for message in (MSG_DETECTOR_MISSING, MSG_CSV_WRITE, "something unexpected",
                    f"Video file not found: {SECRET_PATH}", ""):
        error = classify_video_error(message)
        assert (error.status_code, error.code) == (500, "analysis_failed")
        assert_no_secrets(error.message)


def test_the_phrases_used_to_recognise_bad_videos_still_exist_in_the_pipeline():
    # video_analysis_demo.py is only READ (not imported). If its wording is
    # ever changed, this test fails and classify_video_error() must follow.
    source = (Path(__file__).resolve().parent / "video_analysis_demo.py"
              ).read_text(encoding="utf-8").lower().replace("\n", " ")
    for phrase in api_server.UNREADABLE_VIDEO_PHRASES:
        assert phrase in source, phrase


# ===========================================================================
# 5. Running the pipeline (called directly, no HTTP)
# ===========================================================================

def test_a_good_upload_returns_the_four_result_fields():
    pipeline = FakePipeline(frames_processed=120, frames_with_person=100,
                            repetitions=3)
    response = call_endpoint(FakeUpload(b"x" * 5000), pipeline)
    assert response.frames_processed == 120
    assert response.frames_with_person == 100
    assert response.repetitions == 3
    assert response.analysis_status == ANALYSIS_STATUS_CALIBRATION_PENDING
    assert ANALYSIS_STATUS_CALIBRATION_PENDING == "calibration_pending"



def test_the_response_contains_required_fields_and_optional_feedback():
    response = call_endpoint(FakeUpload(), FakePipeline())

    data = (response.model_dump() if hasattr(response, "model_dump")
            else response.dict())

    required_fields = {
        "analysis_status",
        "frames_processed",
        "frames_with_person",
        "repetitions",
    }

    assert set(data) == required_fields | {"form_feedback", "coaching_token", "hosted_coaching_enabled"}
    assert data["coaching_token"] is None and data["hosted_coaching_enabled"] is None
    assert data["form_feedback"] is None



def test_the_pipeline_gets_the_saved_video_a_csv_path_and_silent_progress():
    pipeline = FakePipeline()
    call_endpoint(FakeUpload(b"y" * 4321), pipeline)
    call = pipeline.calls[0]
    assert call["video_existed"] is True and call["video_size"] == 4321
    assert os.path.basename(call["video_path"]) == "upload.mp4"
    assert os.path.basename(call["output_csv"]) == "features.csv"
    assert os.path.dirname(call["video_path"]) == os.path.dirname(
        call["output_csv"])                      # CSV stays in the same folder
    assert call["progress_every"] == 0           # no console progress lines


def test_the_upload_is_closed():
    upload = FakeUpload()
    call_endpoint(upload, FakePipeline())
    assert upload.closed is True


def test_the_upload_is_closed_exactly_once_whether_the_file_type_is_valid_or_not():
    # Regression test: a rejected file name used to leave the upload open,
    # because the check ran before the try/finally that closes it.
    for filename in ("clip.mp4", "clip.avi", "notes.txt", "clip", "", None):
        upload = FakeUpload(filename=filename)
        pipeline = FakePipeline()
        with tracked_work_directories() as created:
            if filename == "clip.mp4":
                call_endpoint(upload, pipeline)                 # accepted
                assert len(pipeline.calls) == 1, filename
            else:
                error = expect_api_error(                       # rejected
                    api_server.analyze_video, file=upload, settings=SETTINGS,
                    pipeline_loader=pipeline.loader)
                assert (error.status_code, error.code) == (
                    415, "unsupported_file_type"), filename
                assert created == [], filename       # nothing else happened
                assert pipeline.calls == [], filename
        assert upload.closed is True, filename
        assert upload.close_calls == 1, filename     # closed once, not twice


def test_the_client_file_name_never_becomes_part_of_a_path():
    pipeline = FakePipeline()
    with tracked_work_directories() as created:
        call_endpoint(FakeUpload(filename="../../evil.mp4"), pipeline)
    video_path = pipeline.calls[0]["video_path"]
    assert os.path.dirname(video_path) == created[0]
    assert os.path.basename(video_path) == "upload.mp4"
    assert "evil" not in video_path


def test_a_wrong_file_type_is_refused_before_anything_else_happens():
    pipeline = FakePipeline()
    loaded: List[int] = []
    with tracked_work_directories() as created:
        error = expect_api_error(
            api_server.analyze_video, file=FakeUpload(filename="clip.avi"),
            settings=SETTINGS,
            pipeline_loader=lambda: loaded.append(1) or pipeline)
    assert error.status_code == 415
    assert created == []             # no temporary folder was even created
    assert loaded == [] and pipeline.calls == []     # engine never loaded


def test_the_pipeline_is_loaded_only_after_the_upload_passed_the_checks():
    loaded: List[int] = []
    for upload in (FakeUpload(b""), FakeUpload(bytes(2000))):
        settings = ApiSettings(max_upload_bytes=1000, allowed_origins=(ORIGIN,))
        expect_api_error(api_server.analyze_video, file=upload,
                         settings=settings,
                         pipeline_loader=lambda: loaded.append(1))
    assert loaded == []              # empty and oversized: engine not loaded


def test_pipeline_errors_become_safe_api_errors():
    cases = [
        (FakeVideoAnalysisError(MSG_COULD_NOT_OPEN), 422, "unreadable_video"),
        (FakeVideoAnalysisError(MSG_NO_FRAMES), 422, "unreadable_video"),
        (FakeVideoAnalysisError(MSG_DETECTOR_MISSING), 500, "analysis_failed"),
        (FakeVideoAnalysisError(MSG_CSV_WRITE), 500, "analysis_failed"),
        (RuntimeError(f"boom at {SECRET_PATH}"), 500, "analysis_failed"),
        (KeyError("secret"), 500, "analysis_failed"),
    ]
    for failure, status, code in cases:
        error = expect_api_error(api_server.analyze_video,
                                 file=FakeUpload(), settings=SETTINGS,
                                 pipeline_loader=FakePipeline(failure).loader)
        assert (error.status_code, error.code) == (status, code), failure
        assert_no_secrets(error.message)


def test_a_broken_pipeline_summary_is_a_safe_500():
    pipeline = FakePipeline()
    pipeline.summary = types.SimpleNamespace(frames_processed=1)   # incomplete
    error = expect_api_error(api_server.analyze_video, file=FakeUpload(),
                             settings=SETTINGS, pipeline_loader=pipeline.loader)
    assert (error.status_code, error.code) == (500, "analysis_failed")


def test_an_unavailable_engine_is_reported_as_503():
    def broken_loader():
        raise ApiError(503, "analysis_unavailable", "not available")

    error = expect_api_error(api_server.analyze_video, file=FakeUpload(),
                             settings=SETTINGS, pipeline_loader=broken_loader)
    assert error.status_code == 503


def test_failure_details_are_logged_for_the_operator_not_sent_to_the_client():
    with collected_logs() as records:
        error = expect_api_error(
            api_server.analyze_video, file=FakeUpload(), settings=SETTINGS,
            pipeline_loader=FakePipeline(
                FakeVideoAnalysisError(MSG_COULD_NOT_OPEN)).loader)
    logged = " ".join(record.getMessage() for record in records)
    assert "could not open" in logged.lower() and SECRET_PATH in logged
    assert_no_secrets(error.message)           # ... but the client sees none of it


def test_unexpected_errors_are_logged_with_their_stack_trace():
    with collected_logs() as records:
        expect_api_error(
            api_server.analyze_video, file=FakeUpload(), settings=SETTINGS,
            pipeline_loader=FakePipeline(RuntimeError("disk exploded")).loader)
    assert any(record.exc_info and "disk exploded" in str(record.exc_info[1])
               for record in records)


# ===========================================================================
# 6. Temporary files are always removed
# ===========================================================================

def test_the_temporary_folder_is_removed_after_success():
    with tracked_work_directories() as created:
        call_endpoint(FakeUpload(), FakePipeline())
    assert len(created) == 1
    assert not os.path.exists(created[0])


def test_the_temporary_folder_is_removed_after_every_kind_of_failure():
    failures = [
        ("pipeline error", FakeUpload(), FakePipeline(
            FakeVideoAnalysisError(MSG_COULD_NOT_OPEN)), SETTINGS),
        ("unexpected error", FakeUpload(), FakePipeline(RuntimeError("x")),
         SETTINGS),
        ("empty upload", FakeUpload(b""), FakePipeline(), SETTINGS),
        ("too large", FakeUpload(bytes(500)), FakePipeline(),
         ApiSettings(max_upload_bytes=100, allowed_origins=(ORIGIN,))),
    ]
    for label, upload, pipeline, settings in failures:
        with tracked_work_directories() as created:
            expect_api_error(api_server.analyze_video, file=upload,
                             settings=settings, pipeline_loader=pipeline.loader)
        assert len(created) == 1, label
        assert not os.path.exists(created[0]), label
        assert upload.closed is True, label


def test_the_temporary_folder_is_removed_when_the_engine_cannot_be_loaded():
    def broken_loader():
        raise ApiError(503, "analysis_unavailable", "not available")

    with tracked_work_directories() as created:
        expect_api_error(api_server.analyze_video, file=FakeUpload(),
                         settings=SETTINGS, pipeline_loader=broken_loader)
    assert not os.path.exists(created[0])


def test_the_csv_the_pipeline_wrote_is_deleted_too():
    pipeline = FakePipeline()
    call_endpoint(FakeUpload(), pipeline)
    assert not os.path.exists(pipeline.calls[0]["output_csv"])


def test_each_request_gets_its_own_temporary_folder():
    with tracked_work_directories() as created:
        call_endpoint(FakeUpload(), FakePipeline())
        call_endpoint(FakeUpload(), FakePipeline())
    assert len(set(created)) == 2


# ===========================================================================
# 7. The blocking pipeline does not block the server
# ===========================================================================

def test_the_blocking_pipeline_runs_in_a_worker_thread():
    pipeline = FakePipeline()

    async def scenario():
        loop_thread = threading.get_ident()
        await api_server.analyze_video(
            request=types.SimpleNamespace(app=api_server.create_app(SETTINGS), headers={}),
            file=FakeUpload(), settings=SETTINGS,
            pipeline_loader=pipeline.loader)
        return loop_thread

    loop_thread = run(scenario())
    assert pipeline.thread_ids and pipeline.thread_ids[0] != loop_thread


# ===========================================================================
# 8. HTTP tests (real requests through FastAPI's TestClient; need httpx)
# ===========================================================================

def make_client(pipeline: Optional[FakePipeline] = None,
                settings: ApiSettings = SETTINGS, loader=None):
    """A TestClient for an app whose pipeline is a fake. Returns (client, app)."""
    try:
        from fastapi.testclient import TestClient
    except ImportError as error:
        raise AssertionError(
            "The HTTP tests need the 'httpx' package: "
            "python -m pip install -r backend_requirements.txt") from error
    pipeline = pipeline or FakePipeline()
    chosen_loader = loader or pipeline.loader
    app = api_server.create_app(settings)
    app.dependency_overrides[api_server.get_pipeline_loader] = (
        lambda: chosen_loader)
    return TestClient(app), app


def upload(client, name: str = "clip.mp4", data: bytes = b"v" * 2048,
           headers: Optional[Dict[str, str]] = None):
    return client.post("/analyze-video", headers=headers or {},
                       files={"file": (name, data, "video/mp4")})


def assert_error_body(response, status: int, code: str) -> Dict[str, Any]:
    assert response.status_code == status, response.text
    body = response.json()
    assert list(body) == ["error"], body            # no "detail", no extras
    assert body["error"]["code"] == code
    assert isinstance(body["error"]["message"], str) and body["error"]["message"]
    assert_no_secrets(response.text)
    return body["error"]


def test_http_health_answers_without_loading_the_analysis_engine():
    def must_not_load():
        raise AssertionError("/health must not load the pipeline")

    client, _ = make_client(loader=must_not_load)
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "healthy"}


def test_http_a_valid_upload_returns_the_analysis_summary():
    pipeline = FakePipeline(frames_processed=300, frames_with_person=288,
                            repetitions=7)
    client, _ = make_client(pipeline)
    response = upload(client)
    assert response.status_code == 200, response.text
    assert response.headers["content-type"].startswith("application/json")
    assert response.json() == {
        "frames_processed": 300,
        "frames_with_person": 288,
        "repetitions": 7,
        "analysis_status": "calibration_pending",
    }
    assert_no_secrets(response.text)             # no csv path either
    assert len(pipeline.calls) == 1 and pipeline.calls[0]["video_size"] == 2048


def test_http_an_uppercase_mp4_extension_is_accepted():
    client, _ = make_client()
    assert upload(client, name="CLIP.MP4").status_code == 200


def test_http_unsupported_file_types_are_refused_with_415():
    pipeline = FakePipeline()
    client, _ = make_client(pipeline)
    for name in ("clip.avi", "clip.mov", "notes.txt", "clip"):
        assert_error_body(upload(client, name=name), 415, "unsupported_file_type")
    assert pipeline.calls == []


def test_http_an_empty_upload_is_refused_with_400():
    pipeline = FakePipeline()
    client, _ = make_client(pipeline)
    assert_error_body(upload(client, data=b""), 400, "empty_upload")
    assert pipeline.calls == []


def test_http_a_request_without_the_file_field_is_refused_with_422():
    client, _ = make_client()
    response = client.post("/analyze-video",
                           files={"wrong_name": ("clip.mp4", b"abc", "video/mp4")})
    error = assert_error_body(response, 422, "invalid_request")
    assert "file" in error["message"]


def test_http_a_clearly_oversized_upload_is_refused_before_the_handler_runs():
    # The declared Content-Length is far beyond the limit, so the middleware
    # answers immediately: no temporary folder is even created.
    settings = ApiSettings(max_upload_bytes=100, allowed_origins=(ORIGIN,))
    pipeline = FakePipeline()
    client, _ = make_client(pipeline, settings)
    with tracked_work_directories() as created:
        response = upload(client, data=b"v" * 200_000)
    error = assert_error_body(response, 413, "file_too_large")
    assert "MB" in error["message"]
    assert created == [] and pipeline.calls == []


def test_http_a_slightly_oversized_upload_is_refused_while_it_is_copied():
    settings = ApiSettings(max_upload_bytes=100, allowed_origins=(ORIGIN,))
    pipeline = FakePipeline()
    client, _ = make_client(pipeline, settings)
    with tracked_work_directories() as created:
        response = upload(client, data=b"v" * 1000)
    assert_error_body(response, 413, "file_too_large")
    assert pipeline.calls == []
    assert len(created) == 1 and not os.path.exists(created[0])


def test_http_an_upload_exactly_at_the_limit_is_accepted():
    settings = ApiSettings(max_upload_bytes=1000, allowed_origins=(ORIGIN,))
    client, _ = make_client(settings=settings)
    assert upload(client, data=b"v" * 1000).status_code == 200
    assert upload(client, data=b"v" * 1001).status_code == 413


def test_http_unreadable_videos_are_422_and_leak_nothing():
    for message in (MSG_COULD_NOT_OPEN, MSG_NO_FRAMES):
        client, _ = make_client(FakePipeline(FakeVideoAnalysisError(message)))
        assert_error_body(upload(client), 422, "unreadable_video")


def test_http_analysis_failures_are_500_without_internal_details():
    for failure in (FakeVideoAnalysisError(MSG_DETECTOR_MISSING),
                    FakeVideoAnalysisError(MSG_CSV_WRITE),
                    RuntimeError(f"crash in {SECRET_PATH}")):
        client, _ = make_client(FakePipeline(failure))
        assert_error_body(upload(client), 500, "analysis_failed")


def test_http_an_unavailable_engine_is_503():
    def broken_loader():
        raise ApiError(503, "analysis_unavailable", "not available")

    client, _ = make_client(loader=broken_loader)
    assert_error_body(upload(client), 503, "analysis_unavailable")


def test_http_temporary_files_are_removed_after_success_and_failure():
    for pipeline in (FakePipeline(), FakePipeline(RuntimeError("x")),
                     FakePipeline(FakeVideoAnalysisError(MSG_NO_FRAMES))):
        client, _ = make_client(pipeline)
        with tracked_work_directories() as created:
            upload(client)
        assert len(created) == 1 and not os.path.exists(created[0])


def test_http_the_blocking_pipeline_does_not_run_on_the_event_loop_thread():
    loop_threads: List[int] = []

    async def recording_settings():
        # An async dependency runs ON the event loop thread.
        loop_threads.append(threading.get_ident())
        return SETTINGS

    pipeline = FakePipeline()
    client, app = make_client(pipeline)
    app.dependency_overrides[api_server.get_settings] = recording_settings
    assert upload(client).status_code == 200
    assert loop_threads and pipeline.thread_ids
    assert pipeline.thread_ids[0] != loop_threads[0]


# ---- CORS ------------------------------------------------------------------

def test_http_an_allowed_origin_may_call_the_api_from_a_browser():
    client, _ = make_client()
    response = client.get("/health", headers={"Origin": ORIGIN})
    assert response.headers["access-control-allow-origin"] == ORIGIN
    response = upload(client, headers={"Origin": ORIGIN})
    assert response.headers["access-control-allow-origin"] == ORIGIN


def test_http_the_preflight_request_of_an_allowed_origin_is_answered():
    client, _ = make_client()
    response = client.options("/analyze-video", headers={
        "Origin": ORIGIN, "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type"})
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == ORIGIN
    assert "POST" in response.headers["access-control-allow-methods"]


def test_http_other_origins_get_no_cors_permission():
    client, _ = make_client()
    evil = "https://evil.example.com"
    response = client.get("/health", headers={"Origin": evil})
    assert "access-control-allow-origin" not in response.headers
    preflight = client.options("/analyze-video", headers={
        "Origin": evil, "Access-Control-Request-Method": "POST"})
    assert preflight.status_code == 400
    assert "access-control-allow-origin" not in preflight.headers


def test_http_cors_is_never_open_to_every_origin():
    client, _ = make_client()
    for origin in (ORIGIN, "https://evil.example.com"):
        response = client.get("/health", headers={"Origin": origin})
        assert response.headers.get("access-control-allow-origin") != "*"
    assert "access-control-allow-credentials" not in client.get(
        "/health", headers={"Origin": ORIGIN}).headers


def test_http_error_answers_also_carry_the_cors_headers():
    # Otherwise a browser could not read the error message at all.
    client, _ = make_client()
    response = upload(client, name="clip.avi", headers={"Origin": ORIGIN})
    assert response.status_code == 415
    assert response.headers["access-control-allow-origin"] == ORIGIN

    settings = ApiSettings(max_upload_bytes=100, allowed_origins=(ORIGIN,))
    big_client, _ = make_client(settings=settings)
    response = upload(big_client, data=b"v" * 200_000,
                      headers={"Origin": ORIGIN})
    assert response.status_code == 413
    assert response.headers["access-control-allow-origin"] == ORIGIN


def test_http_the_allowed_origins_follow_the_settings():
    other = "https://app.example.com"
    settings = ApiSettings(max_upload_bytes=MB, allowed_origins=(other,))
    client, _ = make_client(settings=settings)
    assert client.get("/health", headers={"Origin": other}).headers[
        "access-control-allow-origin"] == other
    assert "access-control-allow-origin" not in client.get(
        "/health", headers={"Origin": ORIGIN}).headers


# ---- The /docs page --------------------------------------------------------

def test_http_the_api_description_lists_the_public_endpoints():
    client, _ = make_client()
    description = client.get("/openapi.json").json()
    assert set(description["paths"]) == {
        "/health", "/analyze-video", "/analysis-progress/{analysis_id}", "/coaching", "/eye/status", "/eye/coach", "/pose-engines",
    }
    assert "get" in description["paths"]["/eye/status"]
    assert "post" in description["paths"]["/eye/coach"]
    upload_body = description["paths"]["/analyze-video"]["post"]["requestBody"]
    assert "multipart/form-data" in upload_body["content"]
    assert client.get("/docs").status_code == 200


# ---- Simple runner so `python test_api_server.py` works -------------------

if __name__ == "__main__":
    tests = [(name, fn) for name, fn in globals().items()
             if name.startswith("test_") and callable(fn)]
    failed = 0
    for name, fn in tests:
        try:
            fn()
            print(f"PASS  {name}")
        except Exception as error:      # AssertionError or an unexpected crash
            failed += 1
            print(f"FAIL  {name}  ({type(error).__name__}: {error})")
    print(f"\n{len(tests) - failed}/{len(tests)} tests passed")
