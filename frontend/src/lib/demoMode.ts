import type { AnalysisResult, Exercise, WorkoutTelemetry } from "./analysisApi";
import { parseEyeAnswer, type EyeAnswer } from "./eyeResponse.ts";
import { cleanTelemetry, WorkoutSession } from "./workoutHistory.ts";

export const DEMO_CACHE_LIMIT = 128 * 1024;
export const VIDEO_LIMIT = 100 * 1024 * 1024;
export const DEMO_LABELS = {fresh: "Fresh recorded analysis", cached: "Cached previously analyzed result"} as const;

export interface DemoResult {
  exercise: Exercise;
  sourceDescription: string;
  analyzedAt: string;
  frames: number;
  framesWithPose: number;
  telemetry: WorkoutTelemetry;
}

export interface DemoPackage extends DemoResult {
  version: 1;
  provenance: "recorded-analysis";
  report: EyeAnswer;
}

export function validateDemoClip(file: Pick<File, "name" | "size">) {
  if (!/\.mp4$/i.test(file.name)) throw new Error("Select an authorized MP4 clip.");
  if (!file.size || file.size > VIDEO_LIMIT) throw new Error("Choose a nonempty MP4 no larger than 100 MB.");
}

function frameCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function strictResult(value: Partial<DemoResult>): DemoResult {
  const {exercise, sourceDescription, analyzedAt, frames, framesWithPose} = value;
  if ((exercise !== "pushup" && exercise !== "squat") || typeof sourceDescription !== "string" ||
      !sourceDescription.trim() || sourceDescription.length > 160 || typeof analyzedAt !== "string" ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(analyzedAt) ||
      !Number.isFinite(Date.parse(analyzedAt)) || new Date(analyzedAt).toISOString() !== analyzedAt ||
      !frameCount(frames) || frames < 1 || !frameCount(framesWithPose) || framesWithPose > frames) {
    throw new Error("Invalid demonstration result metadata.");
  }
  const telemetry = cleanTelemetry(value.telemetry, exercise);
  if (!telemetry || telemetry.pose_engine !== "mediapipe" || !telemetry.pose_device ||
      telemetry.session_duration_seconds === null ||
      telemetry.completed_repetitions > framesWithPose ||
      telemetry.completed_repetitions !== value.telemetry?.completed_repetitions ||
      telemetry.form_score !== value.telemetry?.form_score ||
      (telemetry.completed_repetitions === 0 && telemetry.form_score !== null)) {
    throw new Error("The package does not contain compatible measured workout telemetry.");
  }
  return {exercise, sourceDescription, analyzedAt, frames, framesWithPose, telemetry};
}

export function demoResult(exercise: Exercise, sourceDescription: string, result: AnalysisResult,
  analyzedAt = new Date().toISOString()): DemoResult {
  if (result.form_feedback?.workout?.completed_repetitions !== result.repetitions) {
    throw new Error("The analysis did not return compatible measured telemetry.");
  }
  return strictResult({exercise, sourceDescription, analyzedAt,
    frames: result.frames_processed, framesWithPose: result.frames_with_person, telemetry: result.form_feedback?.workout});
}

export function readDemoPackage(value: unknown): DemoPackage {
  const data = value as Partial<DemoPackage> | null;
  if (!data || data.version !== 1 || data.provenance !== "recorded-analysis") {
    throw new Error("Select a version 1 recorded demonstration package.");
  }
  const measured = strictResult(data);
  const {source, summary, positives, observations, recommendations, nextFocus, comparison, limitations, references} =
    parseEyeAnswer(data.report);
  if (source !== "rule_based") throw new Error("Demonstration packages require a rule-based report.");
  const report: EyeAnswer = {source, summary, positives, observations, recommendations, nextFocus, comparison, limitations,
    references: references.map(({id, topic, sources}) => ({id, topic, sources: sources.map(({title, url}) => ({title, url}))}))};
  return {...measured, version: 1, provenance: "recorded-analysis", report};
}

export async function readDemoFile(file: Pick<File, "name" | "size" | "text">) {
  if (!/\.json$/i.test(file.name) || !file.size || file.size > DEMO_CACHE_LIMIT) {
    throw new Error("Choose a nonempty demonstration JSON file under 128 KiB.");
  }
  let object: unknown;
  try { object = JSON.parse(await file.text()); }
  catch { throw new Error("The demonstration package is not valid JSON."); }
  return readDemoPackage(object);
}

// Demo records are transient and never passed to the personal workout repository.
export function demoWorkout(result: DemoResult) {
  const timestamp = Date.parse(result.analyzedAt);
  const session = new WorkoutSession("demo-report", result.exercise, "recorded", timestamp);
  session.start(timestamp);
  const record = session.finish(result.telemetry, {at: timestamp});
  if (!record) throw new Error("The result cannot be used for coaching.");
  return record;
}

export class DemoAttempt {
  private current: AbortController | null = null;

  start() {
    this.cancel();
    this.current = new AbortController();
    return this.current;
  }

  active(attempt: AbortController) {
    return this.current === attempt && !attempt.signal.aborted;
  }

  finish(attempt: AbortController) {
    if (this.current !== attempt) return false;
    this.current = null;
    return true;
  }

  cancel() {
    this.current?.abort();
    this.current = null;
  }
}
