import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {DEMO_CACHE_LIMIT, DEMO_LABELS, DemoAttempt, demoResult, demoWorkout, readDemoFile, readDemoPackage,
  validateDemoClip, VIDEO_LIMIT} from "./demoMode.ts";
import {cameraErrorMessage, checkServiceHealth, uploadFailureMessage} from "./serviceState.ts";

function bundled(exercise = "pushup") {
  return JSON.parse(readFileSync(new URL(`../demoData/stationary-${exercise}.json`, import.meta.url), "utf8"));
}

test("prerecorded clips require nonempty MP4 and respect the client size limit", () => {
  assert.doesNotThrow(() => validateDemoClip({name: "fixture.MP4", size: 100}));
  assert.throws(() => validateDemoClip({name: "fixture.mov", size: 100}), /MP4/);
  assert.throws(() => validateDemoClip({name: "fixture.mp4", size: 0}), /nonempty/);
  assert.throws(() => validateDemoClip({name: "fixture.mp4", size: VIDEO_LIMIT + 1}), /100 MB/);
});

test("demo attempt changes and cancellation prevent superseded results or progress from committing", () => {
  const job = new DemoAttempt();
  const old = job.start();
  const current = job.start();
  assert.equal(old.signal.aborted, true);
  assert.equal(job.active(old), false);
  assert.equal(job.finish(old), false);
  assert.equal(job.active(current), true);
  job.cancel();
  assert.equal(current.signal.aborted, true);
  assert.equal(job.active(current), false);
  assert.equal(job.finish(current), false);
  const retry = job.start();
  assert.equal(job.active(retry), true);
  assert.equal(job.finish(retry), true);
  assert.equal(job.active(retry), false);
});

test("the bundled cases contain real measured zero-rep controls, different exercises and an explicit cached label", () => {
  assert.notEqual(DEMO_LABELS.cached, DEMO_LABELS.fresh);
  assert.match(DEMO_LABELS.cached, /Cached previously analyzed/);
  for (const exercise of ["pushup", "squat"]) {
    const packet = readDemoPackage(bundled(exercise));
    assert.equal(packet.exercise, exercise);
    assert.equal(packet.telemetry.pose_engine, "mediapipe");
    assert.equal(packet.telemetry.completed_repetitions, 0);
    assert.equal(packet.telemetry.form_score, null);
    assert.equal(packet.report.source, "rule_based");
    assert.equal(packet.frames, 30);
  }
});

test("cache import rejects malformed, missing or oversized data and hostile source links", async () => {
  assert.throws(() => readDemoPackage({}), /version 1/);
  assert.throws(() => readDemoPackage({...bundled(), version: 2}), /version 1/);
  assert.throws(() => readDemoPackage({...bundled(), exercise: "squat"}), /telemetry/);
  assert.throws(() => readDemoPackage({...bundled(), analyzedAt: "2026-02-31T22:00:00.000Z"}), /metadata/);
  const cache = bundled();
  cache.report.references[0].sources[0].url = "javascript:alert(1)";
  assert.throws(() => readDemoPackage(cache), /unexpected response/);
  await assert.rejects(readDemoFile({name: "cache.json", size: 4, text: async () => "nope"}), /valid JSON/);
  await assert.rejects(readDemoFile({name: "cache.json", size: DEMO_CACHE_LIMIT + 1}), /128 KiB/);
  const json = JSON.stringify(bundled());
  assert.equal((await readDemoFile({name: "cache.json", size: json.length, text: async () => json})).exercise, "pushup");
});

test("fresh results use selected exercise and actual counters, without a personal history write", () => {
  const prior = bundled();
  const actual = {frames_processed: 30, frames_with_person: 30, repetitions: 0, analysis_status: "calibration_pending",
    form_feedback: {workout: prior.telemetry}};
  const fresh = demoResult("pushup", "Consented clip", actual, prior.analyzedAt);
  assert.equal(fresh.telemetry.completed_repetitions, 0);
  assert.equal(demoWorkout(fresh).id, "demo-report");
  assert.equal(demoWorkout(fresh).source, "recorded");
  assert.equal("report" in fresh, false);
  assert.throws(() => demoResult("squat", "Consented clip", actual), /telemetry/);
  assert.throws(() => demoResult("pushup", "Consented clip", {...actual, repetitions: 5}), /telemetry/);
});

test("manual health checks distinguish ready, gateway failures, invalid responses and network failure", async () => {
  const signal = new AbortController().signal;
  assert.equal(await checkServiceHealth("http://localhost:8000", signal, async (url, options) => {
    assert.equal(url, "http://localhost:8000/health");
    assert.equal(options.signal, signal);
    return Response.json({status: "healthy"});
  }), true);
  assert.equal(await checkServiceHealth("http://localhost:8000", signal, async () => Response.json({status:"waiting"})), false);
  assert.equal(await checkServiceHealth("http://localhost:8000", signal, async () => new Response(null, {status: 503})), false);
  assert.equal(await checkServiceHealth("http://localhost:8000", signal, async () => {throw new Error("offline");}), false);
  assert.match(uploadFailureMessage(0, null), /reach/);
  assert.match(uploadFailureMessage(503, null), /starting or busy/);
  assert.equal(uploadFailureMessage(422, {error: {message: "Invalid MP4"}}), "Invalid MP4");
});

test("camera permission, missing hardware and busy device produce actionable fallbacks", () => {
  assert.match(cameraErrorMessage({name: "NotAllowedError"}), /site settings/);
  assert.match(cameraErrorMessage({name: "NotFoundError"}), /No compatible camera/);
  assert.match(cameraErrorMessage({name: "NotReadableError"}), /Close other apps/);
});
