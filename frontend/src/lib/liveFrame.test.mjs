import assert from "node:assert/strict";
import test from "node:test";
import { CapturePacer, cameraStalled, watchCameraTracks, captureDelay, captureSize, overlayLifetime, overlayScale, responseMatches } from "./liveFrame.ts";

test("only the in-flight frame can paint, with fallback for an older server", () => {
  assert.equal(responseMatches(20, 19, true), false);
  assert.equal(responseMatches(20, 21, false), false);
  assert.equal(responseMatches(20, undefined, true), false);
  assert.equal(responseMatches(20, undefined, false), true);
  assert.equal(responseMatches(20, 20, true), true);
});

test("variable reply times keep the same capture cap without waiting for the next interval tick", () => {
  assert.deepEqual([20, 67, 89, 170].map(time => captureDelay(500 + time, 500)), [47, 0, 0, 0]);
});

test("old points expire even if a response or newer frame does not arrive", () => {
  assert.equal(overlayLifetime(1000, 1060), 190);
  assert.equal(overlayLifetime(1000, 1250), 0);
  assert.equal(overlayLifetime(1000, 1900), 0);
});

test("landscape and portrait JPEG points project to the video without smoothing or double scaling", () => {
  for (const [width, height] of [[1920, 1080], [721, 1280], [1440, 1080], [640, 480]]) {
    const jpeg = captureSize(width, height);
    const scale = overlayScale(width, height, jpeg.width, jpeg.height);
    assert.ok(jpeg.width <= 640 && jpeg.height <= 480);
    for (const [boxWidth, boxHeight] of [[992, 744], [321, 490]]) {
      const contain = Math.min(boxWidth / width, boxHeight / height);
      const offset = (boxWidth - width * contain) / 2;
      const project = (x, mirrored) => {
        const displayed = offset + x * scale.x * contain;
        return mirrored ? boxWidth - displayed : displayed;
      };
      for (const mirrored of [false, true]) {
        const x = project(jpeg.width * .2, mirrored);
        assert.equal(project(jpeg.width * .2, mirrored), x);
        assert.ok(Math.abs(project(jpeg.width * .8, mirrored) - x) >= .59 * width * contain);
      }
      assert.ok(Math.abs(jpeg.height * .4 * scale.y * contain - height * .4 * contain) < 1e-8);
      assert.ok(Math.abs(project(jpeg.width * .5, true) - boxWidth / 2) < 1e-8);
    }
  }
});

test("camera loss releases old attempt listeners and separates source stalls from server waits", async () => {
  class Track extends EventTarget {
    readyState = "live";
  }
  const old = new Track();
  const replacement = new Track();
  let lost = 0;
  const dispose = watchCameraTracks([old], () => lost++);
  dispose();
  old.dispatchEvent(new Event("ended"));
  assert.equal(lost, 0);
  watchCameraTracks([replacement], () => lost++);
  replacement.dispatchEvent(new Event("ended"));
  replacement.dispatchEvent(new Event("ended"));
  assert.equal(lost, 1);
  const ended = new Track();
  ended.readyState = "ended";
  watchCameraTracks([ended], () => lost++);
  await Promise.resolve();
  assert.equal(lost, 2);
  assert.equal(cameraStalled(9999, 5000, false), false);
  assert.equal(cameraStalled(10000, 5000, true), false);
  assert.equal(cameraStalled(10000, 5000, false), true);
});

test("fast sampling needs both camera throughput and sustained capture-to-draw headroom", () => {
  const pacer = new CapturePacer();
  for (let i = 0; i <= 12; i++) pacer.observe(i * 67, i + 1, 25);
  assert.equal(pacer.interval, 67);
  for (let i = 1; i <= 12; i++) pacer.observe((12 + i) * 67, 13 + 2 * i, 49);
  assert.equal(pacer.interval, 67);
  for (let i = 1; i <= 12; i++) pacer.observe((24 + i) * 67, 37 + 2 * i, 27);
  assert.equal(pacer.interval, 44);
  assert.equal(captureDelay(125, 100, pacer.interval), 19);
  assert.equal(captureDelay(151, 100, pacer.interval), 0);
  for (let i = 1; i <= 12; i++) pacer.observe(36 * 67 + i * 46, 61 + Math.ceil(i * 1.4), 46);
  assert.equal(pacer.interval, 67);
});

test("a stall, reset or unavailable source counter immediately restores the conservative cap", () => {
  for (const interrupt of [p => p.reset(), p => p.observe(850, 26, 90),
    p => p.observe(850, undefined, 25), p => p.observe(850, 1, 25)]) {
    const pacer = new CapturePacer();
    for (let i = 0; i <= 12; i++) pacer.observe(i * 67, 1 + 2 * i, 26);
    assert.equal(pacer.interval, 44);
    interrupt(pacer);
    assert.equal(pacer.interval, 67);
  }
});
