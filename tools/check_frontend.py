"""Smoke-test the built KineticEye UI with a fake camera and local API fixtures."""

import argparse
import json
from pathlib import Path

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
        cors = {"access-control-allow-origin": "http://localhost",
                "access-control-allow-methods": "POST, GET, OPTIONS",
                "access-control-allow-headers": "content-type, x-analysis-id"}

        def http(route):
            if route.request.method == "OPTIONS":
                route.fulfill(status=204, headers=cors)
                return
            if route.request.url.endswith("analyze-video"):
                calls.append("upload")
                assert "x-analysis-id" in route.request.headers
                data = {"frames_processed": 25, "frames_with_person": 20, "repetitions": 2,
                        "analysis_status": "calibration_pending", "coaching_token": "x" * 32,
                        "hosted_coaching_enabled": True}
            else:
                assert route.request.url.endswith("coaching")
                calls.append("coaching")
                assert route.request.post_data_json == {"token": "x" * 32, "experience": "regular"}
                data = {"source": "rule_based", "summary": "KineticEye counted 2 completed push-ups.",
                        "cues": ["Keep a steady pace.", "Repeat the same starting position."]}
            route.fulfill(json=data, headers=cors)

        page.route(f"{api_base}/**", http)

        def ws(connection):
            frame_count = 0
            frame_id = None
            connection.send(json.dumps({"type": "ready", "repetitions": 0}))

            def receive(message):
                nonlocal frame_count, frame_id
                if isinstance(message, str):
                    command = json.loads(message)
                    if command["type"] == "frame":
                        assert frame_id is None
                        frame_id = command["id"]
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

        page.route_web_socket(websocket_url, ws)
        page.goto("http://localhost/")
        page.get_by_role("button", name="Start your journey").first.click()
        page.get_by_role("button", name="Sign in", exact=True).click()
        page.get_by_label("Email address").fill("test@example.invalid")
        page.get_by_label("Password").fill("test-only")
        page.get_by_role("button", name="Sign in", exact=True).click()
        page.get_by_role("button", name="Start live workout", exact=True).click()
        page.get_by_role("button", name="Start live camera").click()
        counter = page.locator(".live-metrics article").filter(has_text="REPETITIONS").locator("strong")
        expect(counter).to_have_text("1")
        page.get_by_role("button", name="Reset repetitions").click()
        expect(counter).to_have_text("0")
        page.get_by_role("button", name="Stop camera").click()
        expect(page.get_by_role("button", name="Start live camera")).to_be_visible()
        print("PASS browser camera capture, JPEG WebSocket messages, repetition display and reset")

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
        browser.close()


if __name__ == "__main__":
    main()
