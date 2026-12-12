import assert from "node:assert/strict";
import test from "node:test";
import { cleanTelemetry, demoProfileKey, readWorkout, WorkoutSession } from "./workoutHistory.ts";
import { comparisonGroups, buildEyeContext, buildWorkoutReport, filterWorkouts, formGroups, localDateKey, workoutStats } from "./workoutAnalytics.ts";
import { workoutRepository } from "./workoutRepository.ts";

const timestamp = new Date(2026, 11, 10, 12).valueOf();
const twoDaysAgo = new Date(2026, 11, 8, 12).valueOf();
const yesterday = new Date(2026, 11, 9, 12).valueOf();
const telemetry = (exercise = "pushup", fields = {}) => ({
  schema_version: 1, exercise, pose_engine: "mediapipe", pose_device: "cpu",
  completed_repetitions: 3, session_duration_seconds: 12, estimated_time_under_tension_seconds: 8,
  form_score: 80, scoring_coverage: .8, tracking: {coverage: .95}, tempo_cv: .12,
  angle_range_degrees: {hip_angle: 22}, measurement_limitations: ["Side-view 2D."],
  form_observations: ["Hip alignment outside range."], ...fields,
});
const record = (id, exercise = "pushup", at = timestamp, workout = {}) => {
  const session = new WorkoutSession(id, exercise, "live", at - 100);
  session.start(at - 80);
  return session.finish(telemetry(exercise, workout), {at});
};
const upload = workout => ({
  frames_processed: 120, frames_with_person: 100, repetitions: 3, analysis_status: "calibration_pending",
  form_feedback: {workout, summary: [], recommendations: ["Try a side view."], repetitions: []},
});

test("storage validation allowlists fields, bounds reps, and preserves unavailable metrics", () => {
  const incoming = telemetry("pushup", {raw_frame: "private", form_score: -1, completed_repetitions: 55,
    angle_range_degrees: {elbow_angle: 58, unknown: 12, shoulder_angle: "not a number"},
    repetitions: Array.from({length: 55}, (_, i) => ({
      number: i + 1, duration_seconds: 4, eccentric_seconds: 2, concentric_seconds: Infinity,
    })),
    tracking: {coverage: 2},
  });
  const value = cleanTelemetry(incoming);
  assert.equal(value.repetitions.length, 40);
  assert.equal(value.repetitions_omitted, 15);
  assert.equal(value.repetitions[0].concentric_seconds, null);
  assert.deepEqual(value.angle_range_degrees, {elbow_angle: 58});
  assert.equal(value.tracking.coverage, null);
  assert.equal(value.form_score, null);
  assert.equal(value.completed_repetitions, 55);
  assert.equal("raw_frame" in value, false);
  assert.equal(cleanTelemetry({...incoming, schema_version: 3}), null);
  assert.equal(readWorkout({recordVersion: 1, telemetry: incoming}), null);
  assert.equal(readWorkout({...record("migration"), recordVersion: 0}).recordVersion, 1);
  assert.equal(readWorkout({...record("future"), recordVersion: 7}), null);
  assert.equal(readWorkout({...record("bad"), completedAt: 10}), null);
});

test("live lifecycle finishes once with measured snapshot and separates reset and alternate exercise", () => {
  const session = new WorkoutSession("live", "pushup", "live", timestamp - 80);
  assert.equal(session.finish(telemetry()), null);
  session.start(timestamp - 60);
  assert.equal(session.finish(telemetry("squat")), null);
  const finished = session.finish(telemetry(), {at: timestamp});
  assert.equal(finished.status, "completed");
  assert.equal(finished.startedAt, timestamp - 60);
  assert.equal(finished.telemetry.session_duration_seconds, 12);
  assert.equal(session.finish(telemetry()), null);
  const reset = new WorkoutSession("reset", "pushup", "live");
  reset.start();
  reset.end("cancelled");
  assert.equal(reset.finish(telemetry()), null);
  assert.equal(reset.finish(telemetry(), {partial: true}), null);
  const squat = record("squat", "squat");
  assert.equal(squat.telemetry.exercise, "squat");
  assert.notEqual(squat.id, finished.id);
});

test("interrupted live workouts require explicit partial saving and usable measurements", () => {
  const session = new WorkoutSession("interrupted", "pushup", "live");
  session.start();
  session.end("failed");
  assert.equal(session.finish(telemetry()), null);
  assert.equal(session.finish(telemetry("pushup", {session_duration_seconds: null}), {partial: true}), null);
  assert.equal(session.finish(telemetry(), {partial: true}).status, "partial");
  assert.equal(session.finish(telemetry(), {partial: true}), null);
});

test("recorded completion accepts real telemetry once and rejects cancellation, failures and late responses", () => {
  const session = () => {
    const value = new WorkoutSession("recorded", "pushup", "recorded");
    value.start();
    return value;
  };
  const success = session();
  const finished = success.finishUpload(upload(telemetry()), {aborted: false});
  assert.equal(finished.source, "recorded");
  assert.deepEqual(finished.recommendations, ["Try a side view."]);
  assert.equal(success.finishUpload(upload(telemetry()), {aborted: false}), null);
  const cancelled = session();
  assert.equal(cancelled.finishUpload(upload(telemetry()), {aborted: true}), null);
  assert.equal(cancelled.finishUpload(upload(telemetry()), {aborted: false}), null);
  const failed = session();
  assert.equal(failed.finishUpload(upload(telemetry("pushup", {completed_repetitions: 0})), {aborted: false}), null);
  assert.equal(failed.finishUpload(upload(telemetry()), {aborted: false}), null);
});

test("workout averages use available compatible scores and stats exclude explicitly saved partials", () => {
  const rows = [
    record("today"), record("yesterday", "squat", yesterday, {form_score: null}),
    {...record("old-rule", "pushup", twoDaysAgo, {form_score: 40}), scoringVersion: "older"},
    {...record("partial"), status: "partial"},
    record("unknown-score", "pushup", timestamp, {form_score: null, session_duration_seconds: 0}),
  ];
  const stats = workoutStats(rows, timestamp);
  assert.equal(stats.completed.length, 4);
  assert.equal(stats.totalRepetitions, 12);
  assert.equal(stats.totalDuration, 36);
  assert.deepEqual(stats.movements, {pushup: {sessions: 3, reps: 9}, squat: {sessions: 1, reps: 3}});
  assert.deepEqual(stats.averageScores.map(group => group.score), [80, 40]);
  assert.equal(formGroups(rows).length, 2);
  assert.equal(stats.streak, 3);
  assert.equal(stats.thisWeek.length, 4);
  assert.equal(workoutStats([], timestamp).latest, null);
  assert.equal(workoutStats([], timestamp).totalDuration, 0);
  assert.deepEqual(filterWorkouts(rows, {
    exercise: "squat", source: "live", from: localDateKey(yesterday), to: localDateKey(yesterday),
  }).map(x => x.id), ["yesterday"]);
  assert.deepEqual(filterWorkouts(rows, {exercise: "", source: "recorded", from: "", to: ""}), []);
});

test("Eye context contains bounded relevant telemetry and no invented angle series or incompatible score deltas", () => {
  const current = record("current", "pushup", timestamp, {form_score: 81.2});
  const older = Array.from({length: 15}, (_, i) => record(`r${i}`, "pushup", yesterday - i));
  older[0] = {...older[0], scoringVersion: "older"};
  const context = buildEyeContext(current, [current, ...older, record("different", "squat", yesterday)],
    {goals: ["Improve form"], experience: "beginner"});
  assert.equal(context.recent.length, 5);
  assert.equal(context.comparison.formScorePoints, 1.2);
  assert.equal(buildEyeContext(current, [older[0]]).comparison, null);
  assert.equal(context.recurringObservations[0].sessions, 4);
  assert.deepEqual(context.goals, ["Improve form"]);
  assert.equal(buildEyeContext(current, []).comparison, null);
  assert.equal(buildEyeContext(current, older.slice(1)).comparison.formScorePoints, 1.2);
  assert.equal("angleSeries" in buildWorkoutReport(current), false);
  assert.equal(buildWorkoutReport(current).telemetry.angle_range_degrees.hip_angle, 22);
});

test("local demo profiles use stable pseudonymous identifiers and storage failures reject", async () => {
  const profile = await demoProfileKey(" Demo@Example.test ");
  assert.equal(profile, await demoProfileKey("demo@example.test"));
  assert.notEqual(profile, await demoProfileKey("another@example.test"));
  assert.match(profile, /^[a-f\d]{64}$/);
  const blocked = {open() { throw new DOMException("Denied", "SecurityError"); }};
  const repo = workoutRepository(profile, blocked);
  await assert.rejects(repo.list(), /Denied/);
  await assert.rejects(repo.save(record("failed")), /Denied/);
  await assert.rejects(repo.remove("failed"), /Denied/);
  await assert.rejects(workoutRepository("unexpected", blocked).list(), /profile/);
});

test("form and consistency groups isolate source, engine, device and unknown provenance", () => {
  const base = record("compare");
  const clone = (id, overrides, telemetry) => ({
    ...base, id, ...overrides, telemetry: {...base.telemetry, ...telemetry},
  });
  const records = [
    base, clone("same", {}, {}),
    clone("differentSource", {source:"recorded"}, {}),
    clone("differentEngine", {}, {pose_engine:"yolo"}),
    clone("differentDevice", {}, {pose_device:"cuda"}),
    clone("unknownEngine1", {}, {pose_engine:null}),
    clone("unknownEngine2", {}, {pose_engine:null}),
  ];
  assert.deepEqual(comparisonGroups(records).map(group => group.records.length), [2,1,1,1,1,1]);
  assert.equal(formGroups(records).length, 6);
  assert.equal(buildEyeContext(records[5], [records[6]]).comparison, null);
});

test("YOLO measurement configurations isolate analysis trends and Eye comparisons", () => {
  const current = record("yolo-320", "pushup", timestamp, {pose_engine: "yolo", pose_device: "cpu", pose_config: "a".repeat(24)});
  const same = record("same", "pushup", yesterday, {pose_engine: "yolo", pose_device: "cpu", pose_config: "a".repeat(24)});
  const different = record("yolo-640", "pushup", yesterday, {pose_engine: "yolo", pose_device: "cpu", pose_config: "b".repeat(24)});
  assert.deepEqual(comparisonGroups([current, same, different]).map(group => group.records.length), [2, 1]);
  assert.equal(buildEyeContext(current, [different]).comparison, null);
  assert.notEqual(buildEyeContext(current, [same]).comparison, null);
});
