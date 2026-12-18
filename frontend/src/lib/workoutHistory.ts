import { cleanMovementQuality } from "./measurementQuality.ts";
import { cleanAngleTimeline } from "./angleTimeline.ts";
import type { AnalysisResult, Exercise, WorkoutTelemetry } from "./analysisApi";

export type WorkoutSource = "live" | "recorded";
export type WorkoutStatus = "completed" | "partial";
export type SaveWorkout = (record: WorkoutRecord) => Promise<void>;
export const WORKOUT_LIMIT = 80;
const REP_LIMIT = 40;
const ANGLES = ["elbow_angle", "shoulder_angle", "hip_angle", "knee_angle", "trunk_angle", "ankle_angle"];

export interface WorkoutRecord {
  recordVersion: 1;
  id: string;
  createdAt: number;
  startedAt: number;
  completedAt: number;
  source: WorkoutSource;
  status: WorkoutStatus;
  scoringVersion: string | null;
  telemetry: WorkoutTelemetry;
  recommendations: string[];
}

type Fields = Record<string, unknown>;
function fields(value: unknown): Fields {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Fields : {};
}
function number(value: unknown, max = Number.MAX_SAFE_INTEGER, min = 0): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max ? value : null;
}
function count(value: unknown) {
  const parsed = number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}
function messages(value: unknown, limit = 8): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.slice(0, limit).flatMap(item =>
    typeof item === "string" && item.trim() ? [item.trim().slice(0, 240)] : []))];
}
function angles(value: unknown) {
  const data = fields(value);
  return Object.fromEntries(ANGLES.flatMap(key => {
    const angle = number(data[key], 360);
    return angle === null ? [] : [[key, angle]];
  }));
}

export function cleanTelemetry(value: unknown, exercise?: Exercise): WorkoutTelemetry | null {
  const data = fields(value);
  const reps = count(data.completed_repetitions);
  const tension = number(data.estimated_time_under_tension_seconds);
  if (data.schema_version !== 1 || (data.exercise !== "pushup" && data.exercise !== "squat") ||
      (exercise && data.exercise !== exercise) || reps === null || tension === null) return null;
  const repetitions: WorkoutTelemetry["repetitions"] = [];
  const seen = new Set<number>();
  if (Array.isArray(data.repetitions)) {
    for (const item of data.repetitions.slice(-REP_LIMIT)) {
      const rep = fields(item);
      const id = count(rep.number);
      const duration = number(rep.duration_seconds);
      if (id === null || id < 1 || id > reps || duration === null || seen.has(id)) continue;
      seen.add(id);
      const minimumPrimary = number(rep.minimum_primary_angle_degrees, 180);
      const minimumHip = number(rep.minimum_hip_angle_degrees, 180);
      const maximumTrunk = number(rep.maximum_trunk_angle_degrees, 180);
      const depth = number(rep.projected_depth_above_knee_ratio, 1, -1);
      const coverage = number(rep.tracking_coverage, 1);
      repetitions.push({
        number: id,
        duration_seconds: duration,
        eccentric_seconds: number(rep.eccentric_seconds, duration),
        concentric_seconds: number(rep.concentric_seconds, duration),
        angle_range_degrees: angles(rep.angle_range_degrees),
        form_observations: messages(rep.form_observations, 4),
        ...(minimumPrimary !== null ? {minimum_primary_angle_degrees: minimumPrimary} : {}),
        ...(minimumHip !== null ? {minimum_hip_angle_degrees: minimumHip} : {}),
        ...(maximumTrunk !== null ? {maximum_trunk_angle_degrees: maximumTrunk} : {}),
        ...(depth !== null ? {projected_depth_above_knee_ratio: depth} : {}),
        ...(coverage !== null ? {tracking_coverage: coverage} : {}),
      });
    }
  }
  const quality = cleanMovementQuality(data.movement_quality, reps);
  const eligibleCoverage = number(fields(data.tracking).eligible_coverage, 1);
  const timeline = cleanAngleTimeline(data.angle_series, data.exercise, reps);
  const engine = typeof data.pose_engine === "string" && /^[\w.-]{1,40}$/.test(data.pose_engine) ? data.pose_engine : null;
  const device = typeof data.pose_device === "string" && /^[\w.:-]{1,40}$/.test(data.pose_device) ? data.pose_device : null;
  return {
    schema_version: 1, exercise: data.exercise, completed_repetitions: reps,
    pose_engine: engine, pose_device: device,
    pose_config: typeof data.pose_config === "string" && /^[a-f0-9]{24}$/.test(data.pose_config) ? data.pose_config : null,
    session_duration_seconds: number(data.session_duration_seconds),
    estimated_time_under_tension_seconds: tension,
    form_score: number(data.form_score, 100),
    scoring_coverage: number(data.scoring_coverage, 1),
    tempo_cv: number(data.tempo_cv),
    primary_joint_range_cv: number(data.primary_joint_range_cv),
    form_score_change_points: number(data.form_score_change_points, 100, -100),
    tracking: {coverage: number(fields(data.tracking).coverage, 1),
      ...(eligibleCoverage !== null ? {eligible_coverage: eligibleCoverage} : {})},
    ...(quality ? {movement_quality: quality} : {}),
    ...(data.bilateral_status === "unsupported_side_view" ? {bilateral_status: data.bilateral_status} : {}),
    repetitions: repetitions.sort((a, b) => a.number - b.number),
    repetitions_omitted: reps - repetitions.length,
    angle_range_degrees: angles(data.angle_range_degrees),
    ...(timeline ? {angle_series: timeline} : {}),
    form_observations: messages(data.form_observations),
    measurement_limitations: messages(data.measurement_limitations),
  };
}

export function readWorkout(value: unknown): WorkoutRecord | null {
  const data = fields(value);
  // Version 0 carried telemetry v1 without the current normalized metadata.
  if (data.recordVersion !== 0 && data.recordVersion !== 1) return null;
  const telemetry = cleanTelemetry(data.telemetry);
  const createdAt = number(data.createdAt, 8.64e15, 1);
  const startedAt = number(data.startedAt, 8.64e15, createdAt ?? 1);
  const completedAt = number(data.completedAt, 8.64e15, startedAt ?? 1);
  if (!telemetry || createdAt === null || startedAt === null || completedAt === null ||
      typeof data.id !== "string" || !/^[\w-]{1,80}$/.test(data.id) ||
      (data.source !== "live" && data.source !== "recorded") ||
      (data.status !== "completed" && data.status !== "partial")) return null;
  return {
    recordVersion: 1, id: data.id, createdAt, startedAt, completedAt,
    source: data.source, status: data.status, telemetry,
    scoringVersion: typeof data.scoringVersion === "string" && /^[\w.-]{1,40}$/.test(data.scoringVersion)
      ? data.scoringVersion : null,
    recommendations: messages(data.recommendations),
  };
}

export class WorkoutSession {
  private state: "created" | "active" | "completed" | "cancelled" | "failed" = "created";
  private sessionStart: number | null = null;

  readonly id: string;
  readonly exercise: Exercise;
  readonly source: WorkoutSource;
  readonly createdAt: number;

  constructor(id: string, exercise: Exercise, source: WorkoutSource, createdAt = Date.now()) {
    this.id = id;
    this.exercise = exercise;
    this.source = source;
    this.createdAt = createdAt;
  }

  start(at = Date.now()) {
    if (this.state !== "created") return;
    this.sessionStart = Math.max(at, this.createdAt);
    this.state = "active";
  }

  end(reason: "cancelled" | "failed") {
    if (this.state === "created" || this.state === "active") this.state = reason;
  }

  finish(value: unknown, options: { partial?: boolean; recommendations?: string[]; at?: number } = {}) {
    const isPartial = options.partial === true;
    if (this.sessionStart === null ||
        (isPartial ? this.source !== "live" || this.state !== "failed" : this.state !== "active")) return null;
    const telemetry = cleanTelemetry(value, this.exercise);
    if (!telemetry || telemetry.session_duration_seconds === null) return null;
    const record = readWorkout({
      recordVersion: 1, id: this.id, source: this.source, status: isPartial ? "partial" : "completed",
      createdAt: this.createdAt, startedAt: this.sessionStart,
      completedAt: Math.max(options.at ?? Date.now(), this.sessionStart),
      scoringVersion: "form-v1", telemetry, recommendations: options.recommendations,
    });
    if (record) this.state = "completed";
    return record;
  }

  finishUpload(result: AnalysisResult, signal: Pick<AbortSignal, "aborted">) {
    if (signal.aborted) {
      this.end("cancelled");
      return null;
    }
    const telemetry = result.form_feedback?.workout;
    if (result.frames_processed <= 0 || telemetry?.completed_repetitions !== result.repetitions) {
      this.end("failed");
      return null;
    }
    const record = this.finish(telemetry, {recommendations: result.form_feedback?.recommendations});
    if (!record) this.end("failed");
    return record;
  }
}

export function newWorkoutSession(exercise: Exercise, source: WorkoutSource) {
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)),
    byte => byte.toString(16).padStart(2, "0")).join("");
  return new WorkoutSession(id, exercise, source);
}

export async function demoProfileKey(email: string) {
  const bytes = new TextEncoder().encode(`kineticeye.local.v1:${email.trim().toLowerCase()}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export function isWorkoutProfile(value: unknown): value is string {
  return typeof value === "string" && (value === "guest" || /^(?:[a-f0-9]{64}|local-[a-f0-9]{32})$/.test(value));
}
