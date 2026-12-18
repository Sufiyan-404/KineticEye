"""Smoke-test the built KineticEye UI with a fake camera and local API fixtures."""

import argparse
import json
import re
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--chromium", help="Optional path to a local Chromium executable.")
    parser.add_argument("--api-base", default="http://127.0.0.1:8000",
                        help="The VITE_API_BASE_URL used for the frontend build.")
    args = parser.parse_args()
    api_base = args.api_base.rstrip("/")
    websocket_url = "ws" + api_base.removeprefix("http") + "/ws/live"
    assets = Path(__file__).resolve().parents[1] / "frontend" / "dist"
    if not (assets / "index.html").is_file():
        parser.error("Build the frontend first.")

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=args.chromium, chromium_sandbox=True, args=[
            "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
        ])
        page = browser.new_page(viewport={"width": 1440, "height": 1000}, reduced_motion="reduce")
        page.add_init_script("""
            window.spoken = [];
            const engine = new EventTarget();
            const voices = [{name:"Online", voiceURI:"remote", lang:"en-US", localService:false}];
            engine.getVoices = () => voices;
            engine.cancel = () => {};
            engine.speak = u => {
                if (!u.voice.localService) throw Error("remote speech");
                spoken.push(u.text);
                setTimeout(() => u.onend?.(), 50);
            };
            window.loadVoice = () => {
                voices.push({name:"Local", voiceURI:"local", lang:"en-US", localService:true});
                engine.dispatchEvent(new Event("voiceschanged"));
            };
            Object.defineProperty(window, "speechSynthesis", {value:engine});
            window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
        """)
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))

        def serve(route):
            relative = route.request.url.split("http://localhost/", 1)[1].split("?", 1)[0]
            path = (assets / (relative or "index.html")).resolve()
            if path.is_relative_to(assets) and path.is_file():
                route.fulfill(path=path)
            else:
                route.fulfill(status=404)

        page.route("http://localhost/**", serve)
        calls = []
        include_workout = True
        cors = {"access-control-allow-origin": "http://localhost",
                "access-control-allow-methods": "POST, GET, OPTIONS",
                "access-control-allow-headers": "content-type, x-analysis-id"}

        def workout(count):
            return {"schema_version": 1, "exercise": "pushup", "completed_repetitions": count,
                    "estimated_time_under_tension_seconds": count, "session_duration_seconds": 4,
                    "pose_engine": "mediapipe", "pose_device": "cpu", "tracking": {"coverage": 1},
                    "angle_range_degrees": {}, "form_observations": [], "repetitions": [],
                    "repetitions_omitted": count, "form_score": None, "scoring_coverage": None,
                    "tempo_cv": None, "primary_joint_range_cv": None, "form_score_change_points": None}

        gemini = False
        experimental = False

        def http(route):
            if route.request.method == "OPTIONS":
                route.fulfill(status=204, headers=cors)
                return
            url = urlsplit(route.request.url)
            path = url.path.removeprefix(urlsplit(api_base).path)
            if path == "/pose-engines":
                data = {"engines": [{"id": "mediapipe", "label": "MediaPipe CPU — stable"}]}
                if experimental:
                    data["engines"].append({"id": "yolo", "device": "cuda", "label": "YOLO26n-Pose cuda 320"})
            elif path == "/eye/status":
                data = ({"hostedAvailable": True, "provider": "gemini", "reason": "configured"} if gemini
                        else {"hostedAvailable": False, "reason": "missing_key"})
            elif path == "/analyze-video":
                assert parse_qs(url.query) == {"exercise": [requested], "engine": ["mediapipe"]}
                calls.append("upload")
                assert "x-analysis-id" in route.request.headers
                data = {"frames_processed": 25, "frames_with_person": 20, "repetitions": 2,
                        "analysis_status": "calibration_pending", "coaching_token": "x" * 32,
                        "form_feedback": {"summary": [], "recommendations": [], "repetitions": [],
                                          "workout": workout(2)},
                        "hosted_coaching_enabled": True}
                if not include_workout:
                    del data["form_feedback"]["workout"]
            else:
                assert path == "/coaching"
                calls.append("coaching")
                assert route.request.post_data_json == {"token": "x" * 32, "experience": "regular"}
                data = {"source": "rule_based", "summary": "KineticEye counted 2 completed push-ups.",
                        "cues": ["Keep a steady pace.", "Repeat the same starting position."]}
            route.fulfill(json=data, headers=cors)

        page.route(f"{api_base}/**", http)

        legacy = False
        commands = []

        def ws(connection):
            query = parse_qs(urlsplit(connection.url).query)
            assert query["engine"] == ["yolo" if experimental else "mediapipe"]
            if experimental:
                assert query["exercise"] == ["squat"]
            frame_count = 0
            frame_id = None
            ready = {"type": "ready", "repetitions": 0}
            if not legacy:
                ready.update(supports_finish=True, pose_engine="mediapipe", pose_device="cpu")
            connection.send(json.dumps(ready))

            def receive(message):
                nonlocal frame_count, frame_id
                assert not legacy, "No messages should be sent to a legacy server"
                if isinstance(message, str):
                    command = json.loads(message)
                    if command["type"] == "frame":
                        assert frame_id is None
                        frame_id = command["id"]
                        return
                    commands.append(command["type"])
                    if command["type"] == "finish":
                        snapshot = workout(int(frame_count >= 8))
                        if experimental:
                            snapshot["exercise"] = "squat"
                        connection.send(json.dumps({"type": "finished", "workout": snapshot}))
                        return
                    assert command["type"] == "reset"
                    frame_count = 0
                    frame_id = None
                    connection.send(json.dumps({"type": "reset", "repetitions": 0}))
                    return
                assert message.startswith(b"\xff\xd8")
                frame_count += 1
                result = {
                    "type": "analysis", "width": 640, "height": 480, "detected": True,
                    "repetitions": int(frame_count >= 8), "phase": "TOP",
                    "angles": {"elbow_angle": 165, "shoulder_angle": 24, "hip_angle": 170},
                    "landmarks": {"right_shoulder": {"x": 20, "y": 20}},
                }
                if frame_id is not None:
                    connection.send(json.dumps({**result, "frame_id": frame_id - 1, "repetitions": 99}))
                    result["frame_id"] = frame_id
                frame_id = None
                connection.send(json.dumps(result))

            connection.on_message(receive)

        page.route_web_socket(re.compile("^" + re.escape(websocket_url) + r"(?:\?.*)?$"), ws)
        page.goto("http://localhost/")
        page.get_by_role("button", name="Start your journey").first.click()
        page.get_by_role("button", name="Continue as guest").click()
        page.get_by_role("button", name="Prepare for a workout").click()
        page.get_by_role("button", name="Start live workout", exact=True).click()
        test_voice = page.get_by_role("button", name="Test voice")
        expect(test_voice).to_be_disabled()
        expect(page.get_by_text("A local English system voice", exact=False)).to_be_visible()
        page.evaluate("loadVoice()")
        expect(test_voice).to_be_enabled()
        assert page.evaluate("spoken") == []
        test_voice.click()
        page.get_by_label("Voice repetition counting").check()
        expect(page.locator('option[value^="unavailable-"]')).to_have_count(4)
        assert page.locator('option[value^="unavailable-"]:enabled').count() == 0
        page.get_by_role("button", name="Start live camera").click()
        expect(page.get_by_text("Connected · MediaPipe · cpu")).to_be_visible()
        counter = page.locator(".live-metrics article").filter(has_text="REPETITIONS").locator("strong")
        expect(counter).to_have_text("1")
        page.get_by_role("button", name="Reset repetitions").click()
        expect(counter).to_have_text("0")
        page.get_by_role("button", name="Stop camera").click()
        expect(page.get_by_role("button", name="Start live camera")).to_be_visible()
        expect(page.get_by_text("Session snapshot · provisional scoring")).to_be_visible()
        assert commands == ["reset", "finish"]
        assert page.evaluate("spoken") == ["Voice test. One, two.", "1", "Workout complete. You performed 0 repetitions."]
        page.get_by_role("button", name="Mute all").click()
        expect(page.get_by_label("Voice repetition counting")).not_to_be_checked()
        print("PASS delayed local voice, count, stale frame rejection, reset summary and mute")
        print("PASS browser camera capture, JPEG WebSocket messages, repetition display, reset and finish")

        legacy = True
        page.get_by_role("button", name="Start live camera").click()
        expect(page.get_by_text("This server cannot finalize live workouts.", exact=False)).to_be_visible()
        assert page.locator(".live-camera video").evaluate("video => video.srcObject === null")
        print("PASS incompatible live server stopped before transmission")

        requested = "pushup"
        page.get_by_role("button", name="Analyze video", exact=True).filter(visible=True).click()
        page.locator('input[type="file"]').set_input_files({
            "name": "push-ups.mp4", "mimeType": "video/mp4", "buffer": b"mock fixture",
        })
        page.get_by_role("button", name="Run real analysis").click()
        expect(page.get_by_text("PUSH-UPS COUNTED")).to_be_visible()
        assert calls == ["upload"]
        page.get_by_label("Experience level").select_option("regular")
        page.get_by_role("button", name="Get workout coaching").click()
        expect(page.get_by_text("Rule-based coaching", exact=True)).to_be_visible()
        expect(page.get_by_text("KineticEye counted 2 completed push-ups.")).to_be_visible()
        assert calls == ["upload", "coaching"] and not errors, (calls, errors)
        print("PASS browser recorded upload, measured result and opt-in coaching fallback")
        requested = "squat"
        page.get_by_role("combobox", name="Exercise").select_option(requested)
        page.locator('input[type="file"]').set_input_files({
            "name": "squat.mp4", "mimeType": "video/mp4", "buffer": b"mock fixture",
        })
        page.get_by_role("button", name="Run real analysis").click()
        expect(page.get_by_text("Could not verify the exercise", exact=False)).to_be_visible()
        expect(page.locator(".review-results")).to_have_count(0)
        assert calls == ["upload", "coaching", "upload"] and not errors, (calls, errors)
        include_workout = False
        page.get_by_role("button", name="Run real analysis").click()
        expect(page.get_by_text("Could not verify the exercise", exact=False)).to_be_visible()
        expect(page.locator(".review-results")).to_have_count(0)
        assert calls == ["upload", "coaching", "upload", "upload"] and not errors, (calls, errors)
        print("PASS mismatched and missing recorded exercise withheld")
        eye = page.get_by_role("button", name="The Eye", exact=True).filter(visible=True)
        eye.click()
        expect(page.get_by_label("Gemini-assisted coaching")).to_be_disabled()
        expect(page.get_by_text("Gemini API key missing", exact=False)).to_be_visible()
        gemini = True
        legacy = False
        experimental = True
        page.get_by_role("button", name="Live workout", exact=True).filter(visible=True).click()
        page.get_by_role("combobox", name="Exercise").select_option("squat")
        page.get_by_role("combobox", name="Pose engine").select_option("yolo")
        expect(page.get_by_label("Voice repetition counting")).not_to_be_checked()
        page.get_by_label("Voice repetition counting").check()
        page.get_by_role("button", name="Start live camera").click()
        expect(page.get_by_text("Fallback connected · MediaPipe · cpu")).to_be_visible()
        expect(counter).to_have_text("1")
        page.get_by_role("button", name="Stop camera").click()
        expect(page.get_by_role("button", name="Start live camera")).to_be_visible()
        assert page.evaluate("spoken.slice(3)") == ["1", "Workout complete. You performed 1 repetition."]
        print("PASS exercise change, squat count, actual fallback engine and final summary")
        eye.click()
        expect(page.get_by_label("Allow Google Gemini", exact=False)).not_to_be_checked()
        expect(page.get_by_text("Gemini configured", exact=False)).to_be_visible()
        assert not errors, errors
        print("PASS disabled Gemini reason and configured provider without automatic consent")
        browser.close()


if __name__ == "__main__":
    main()
