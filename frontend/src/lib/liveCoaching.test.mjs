import assert from "node:assert/strict";
import test from "node:test";
import { arcGeometry, overlayPlan, drawOverlay } from "./liveOverlay.ts";
import { cameraGuidance, StableSignal, strongestCorrection } from "./liveGuidance.ts";
import { LiveSpeech, WorkoutVoice, localVoices } from "./liveSpeech.ts";
import { overlayLifetime, responseMatches } from "./liveFrame.ts";

const point = (x, y) => ({x, y});
const pose = {
  width: 640, height: 360, detected: true, phase: "BOTTOM", readiness: "active",
  posture_status: "valid_with_observations",
  landmarks: {
    left_shoulder: point(200, 130), left_elbow: point(230, 156), left_wrist: point(216, 194),
    left_hip: point(152, 158), left_knee: point(109, 179), left_ankle: point(65, 201),
    right_shoulder: point(204, 144), right_elbow: point(234, 175),
  },
  angles: {elbow_angle: 87, shoulder_angle: 112, hip_angle: 140},
  visual_feedback: {side: "left", ratings: {
    elbow_angle: {level: "within", text: "Elbow depth is within the current target."},
    shoulder_angle: {level: "moderate", text: "Adjust shoulder position."},
    hip_angle: {level: "significant", text: "Keep your torso and hips in line."},
  }},
};

test("push-up ratings color only measured joints and corresponding segments", () => {
  const plan = overlayPlan(pose, "pushup");
  const line = (a, b) => plan.lines.find(line => line.start === a && line.end === b)?.level;
  const p = pose.landmarks;
  assert.equal(line(p.left_shoulder, p.left_elbow), "moderate");
  assert.equal(line(p.left_elbow, p.left_wrist), "within");
  assert.equal(line(p.left_shoulder, p.left_hip), "significant");
  assert.equal(line(p.right_shoulder, p.right_elbow), "neutral");
  assert.equal(line(p.left_knee, p.left_ankle), "neutral");
  assert.deepEqual(plan.arcs.map(arc => arc.value), [87, 140]);
  assert.equal(strongestCorrection(pose.visual_feedback).key, "hip_angle");
});

test("switching exercises changes arc selection and keeps unavailable measurements neutral", () => {
  const squat = {...pose, angles: {knee_angle: 103, hip_angle: null}, visual_feedback: {side: "left", ratings: {
    knee_angle: {level: "within", text: "Knee bend measured."},
    trunk_angle: {level: "moderate", text: "Try to keep your torso more upright."},
  }}};
  const plan = overlayPlan(squat, "squat");
  assert.deepEqual(plan.arcs.map(arc => arc.value), [103]);
  const pelvis = plan.joints.find(joint => joint.point === pose.landmarks.left_hip);
  assert.equal(pelvis.level, "neutral");
  assert.ok(overlayPlan({...pose, visual_feedback: undefined}, "pushup").arcs.length === 0);
  assert.ok(overlayPlan({...pose, visual_feedback: undefined}, "pushup").lines.every(line => line.level === "neutral"));
  const {left_wrist: _, ...missing} = pose.landmarks;
  assert.deepEqual(overlayPlan({...pose, landmarks: missing}, "pushup").arcs.map(arc => arc.value), [140]);
});

test("angle arc takes the shortest sweep, reverses under reflection, and rejects unusable points", () => {
  const a = point(10, 1), v = point(0, 0), b = point(1, 10);
  const normal = arcGeometry(a, v, b);
  const mirror = arcGeometry(point(-a.x, a.y), v, point(-b.x, b.y));
  assert.equal(normal.counterclockwise, false);
  assert.equal(mirror.counterclockwise, true);
  assert.ok(Math.abs((normal.to - normal.from) + (mirror.to - mirror.from)) < 1e-8);
  assert.equal(arcGeometry(undefined, v, b), null);
  assert.equal(arcGeometry(v, v, b), null);
});

test("canvas uses the displayed video dimensions and leaves mirrored measurement labels readable", () => {
  const calls = [];
  const ctx = new Proxy({}, {get(_, name) { return (...args) => { calls.push([name, ...args]); }; }});
  const canvas = {width: 0, height: 0, getContext: () => ctx};
  drawOverlay(canvas, pose, "pushup", 1280, 720, point(2, 2), true);
  assert.equal(canvas.width, 1280);
  assert.equal(canvas.height, 720);
  assert.ok(calls.some(call => call[0] === "clearRect" && call[3] === 1280 && call[4] === 720));
  assert.deepEqual(calls.filter(call => call[0] === "scale"), [["scale", 2, 2], ["scale", -1, 1], ["scale", -1, 1]]);
  assert.deepEqual(calls.filter(call => call[0] === "fillText").map(call => call[1]), ["87°", "140°"]);
  assert.equal(responseMatches(4, 3, true), false);
  assert.equal(overlayLifetime(10, 260), 0);
});

test("guidance distinguishes edge, missing confidence, unsupported view and stale data", () => {
  assert.equal(cameraGuidance(pose, "pushup", true), "active");
  const nearEdge = {...pose, landmarks: {...pose.landmarks, left_wrist: point(1, 180)}};
  assert.equal(cameraGuidance(nearEdge, "pushup", true), "framing");
  const {left_wrist: _, ...missing} = pose.landmarks;
  assert.equal(cameraGuidance({...pose, landmarks: missing}, "pushup", true), "tracking");
  assert.equal(cameraGuidance({...pose, posture_status: "unsupported_view"}, "squat", true), "side");
  assert.equal(cameraGuidance(pose, "pushup", false), "delayed");
  const signal = new StableSignal("ready");
  assert.equal(signal.update("lost", 0, 220), "ready");
  assert.equal(signal.update("ready", 120, 380), "ready");
  assert.equal(signal.update("lost", 160, 220), "ready");
  assert.equal(signal.update("lost", 380, 220), "lost");
  assert.equal(signal.update("active", 400, 380), "lost");
  assert.equal(signal.update("active", 780, 380), "active");
});

test("a starting position is distinct from backend readiness for both exercises", () => {
  for (const [exercise, phase] of [["pushup", "TOP"], ["squat", "STANDING"]]) {
    const holding = {...pose, phase, readiness: "positioning"};
    assert.equal(cameraGuidance(holding, exercise, true), "holding");
    assert.equal(cameraGuidance({...holding, readiness: "ready"}, exercise, true), "ready");
    assert.equal(cameraGuidance({...holding, detected: false}, exercise, true), "waiting");
    assert.equal(cameraGuidance({...holding, landmarks: {}}, exercise, true), "tracking");
    assert.equal(cameraGuidance(holding, exercise, false), "delayed");
  }
});

test("stale readiness and recovered tracking interrupt speech without restarting after a rep", () => {
  const fixture = speech();
  const voice = new WorkoutVoice(fixture.queue);
  voice.observe("ready", 0, null, 0);
  voice.observe("delayed", 0, null, 300);
  assert.equal(fixture.cancelled, 1);
  fixture.time(2000);
  voice.observe("lost", 1, null, 2000);
  fixture.time(18000);
  voice.observe("ready", 1, null, 18000);
  assert.equal(fixture.cancelled, 2);
  assert.deepEqual(fixture.spoken, ["Ready to begin.", "Tracking paused. Reframe your body."]);
});

function speech() {
  let now = 0, enabled = true, cancelled = 0;
  const spoken = [];
  const callbacks = [];
  const queue = new LiveSpeech({
    now: () => now, available: () => enabled, cancel: () => {cancelled++;},
    speak: (text, done) => {spoken.push(text); callbacks.push(done); return true;},
  });
  return {queue, spoken, callbacks, time: value => {now = value;}, enabled: value => {enabled = value;},
    get cancelled() {return cancelled;}};
}

test("speech is bounded, prioritized, duplicate suppressed and cleaned up on reset", () => {
  const fixture = speech();
  const {queue, spoken, callbacks} = fixture;
  queue.offer({key: "ready", kind: "ready", text: "Ready."});
  queue.offer({key: "5", kind: "milestone", text: "5 reps."});
  queue.offer({key: "lost", kind: "tracking", text: "Tracking paused."});
  assert.deepEqual(spoken, ["Ready."]);
  fixture.time(1700);
  callbacks[0]();
  assert.deepEqual(spoken, ["Ready.", "Tracking paused."]);
  fixture.time(6000);
  callbacks[1]();
  queue.offer({key: "lost", kind: "tracking", text: "Tracking paused."});
  assert.equal(spoken.length, 2);
  queue.offer({key: "10", kind: "milestone", text: "10 reps."});
  queue.offer({key: "form", kind: "form", text: "Adjust."});
  queue.clear();
  assert.equal(fixture.cancelled, 1);
  queue.offer({key: "finish", kind: "finish", text: "Session complete."});
  callbacks[2]();
  assert.deepEqual(spoken, ["Ready.", "Tracking paused.", "10 reps.", "Session complete."]);
});

test("unsupported speech stays silent and form corrections require sustained evidence", () => {
  const fixture = speech();
  fixture.enabled(false);
  const coordinator = new WorkoutVoice(fixture.queue);
  coordinator.observe("ready", 0, null, 0);
  assert.deepEqual(fixture.spoken, []);
  assert.deepEqual(localVoices([{id: "remote", localService: false}, {id: "local", localService: true}]), [{id: "local", localService: true}]);
  fixture.enabled(true);
  const correction = {key: "trunk", text: "Keep your torso upright."};
  coordinator.observe("active", 1, correction, 10);
  coordinator.observe("active", 1, null, 150);
  coordinator.observe("active", 1, correction, 500);
  coordinator.observe("active", 1, correction, 1250);
  assert.deepEqual(fixture.spoken, []);
  fixture.time(1400);
  coordinator.observe("active", 1, correction, 1400);
  assert.deepEqual(fixture.spoken, [correction.text]);
  fixture.time(15500);
  fixture.callbacks[0]();
  coordinator.observe("active", 1, correction, 15500);
  assert.equal(fixture.spoken.length, 1);
  coordinator.observe("active", 5, correction, 15500);
  assert.equal(fixture.spoken.at(-1), "Good work.");
});

test("an expired or obsolete cue never speaks after an earlier utterance ends", () => {
  const fixture = speech();
  const {queue, spoken, callbacks} = fixture;
  queue.offer({key: "ready", kind: "ready", text: "Ready."});
  queue.offer({key: "form", kind: "form", text: "Obsolete correction."});
  queue.discard("form");
  queue.offer({key: "5", kind: "milestone", text: "Expired milestone."});
  fixture.time(3600);
  callbacks[0]();
  assert.deepEqual(spoken, ["Ready."]);
});

const counting = () => ({counts: true, feedback: false, encourage: false});

test("only new confirmed totals speak across duplicate frames, rejected attempts and tracking loss", () => {
  const {queue, spoken, callbacks} = speech();
  const voice = new WorkoutVoice(queue, counting);
  for (const [state, count] of [["starting", 0], ["shallow", 0], ["active", 1], ["active", 1],
    ["lost", 1], ["ready", 1], ["active", 2], ["active", 1], ["active", 2.5], ["active", 3]]) {
    voice.observe(state, count, null, 0);
  }
  assert.deepEqual(spoken, ["1"]);
  callbacks[0]();
  callbacks[1]();
  assert.deepEqual(spoken, ["1", "2", "3"]);
});

test("reset, restart and exercise replacement isolate old callbacks and restart counting", () => {
  const {queue, spoken, callbacks} = speech();
  for (let i = 0; i < 3; i++) {
    queue.clear();
    const voice = new WorkoutVoice(queue, counting);
    voice.observe("active", 1, null, 0);
    voice.observe("active", 2, null, 0);
    if (i) callbacks[i - 1]();
  }
  assert.deepEqual(spoken, ["1", "1", "1"]);
  callbacks[2]();
  assert.equal(spoken.at(-1), "2");
});

test("muting cancels speech and missed counts do not replay when re-enabled", () => {
  const f = speech();
  const settings = counting();
  const voice = new WorkoutVoice(f.queue, () => settings);
  voice.observe("active", 1, null, 0);
  settings.counts = false;
  f.queue.clear();
  voice.observe("active", 2, null, 1000);
  settings.counts = true;
  voice.observe("active", 2, null, 1100);
  voice.observe("active", 3, null, 1500);
  assert.deepEqual(f.spoken, ["1", "3"]);
  assert.equal(f.cancelled, 1);
});

test("blocked speech keeps at most three pending numbers and discards expired audio", () => {
  const f = speech();
  const voice = new WorkoutVoice(f.queue, counting);
  for (let n = 1; n <= 7; n++) voice.observe("active", n, null, 0);
  f.callbacks[0]();
  assert.deepEqual(f.spoken, ["1", "5"]);
  f.time(2300);
  f.callbacks[1]();
  assert.equal(f.spoken.length, 2);
});

test("sustained squat feedback gets a turn between numbers and recovery clears tracking cues", () => {
  const f = speech();
  const voice = new WorkoutVoice(f.queue, () => ({...counting(), feedback: true}));
  const observe = (t, state, count) => {
    f.time(t);
    voice.observe(state, count, null, t);
  };
  observe(0, "active", 1);
  observe(100, "shallow", 1);
  observe(1000, "shallow", 1);
  f.callbacks[0]();
  assert.match(f.spoken[1], /Return to standing/);
  observe(1400, "lost", 1);
  observe(1500, "active", 2);
  assert.deepEqual(f.spoken.slice(2), ["2"]);
});
