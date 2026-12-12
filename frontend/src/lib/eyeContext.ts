import { buildEyeContext, recentEyeWorkouts } from "./workoutAnalytics.ts";
import type { WorkoutRecord } from "./workoutHistory";

export const trainingGoals = ["Build strength", "Improve form", "Stay consistent", "Track progress", "Move more", "Train at home"] as const;
export type TrainingGoal = typeof trainingGoals[number];
export type Experience = "" | "beginner" | "regular";

const observed = new Map([
  ["Keep your back straighter", "alignment"],
  ["Maintain proper shoulder position", "shoulder"],
  ["Go lower", "depth"],
  ["The trunk leaned forward beyond the prototype side-view threshold.", "trunk"],
  ["Hip height stayed above the projected knee level at the deepest measured point.", "depth"],
]);

export function buildEyeRequestContext(current: WorkoutRecord, history: WorkoutRecord[],
  experience: Experience = "", goal: TrainingGoal | "" = "") {
  const base = buildEyeContext(current, history, {experience: experience || undefined, goals: goal ? [goal] : []});
  const recent = recentEyeWorkouts(current, history);
  const project = (summary: typeof base.current, record: WorkoutRecord) => {
    const {observations, limitations: _limitations, ...metrics} = summary;
    const {telemetry} = record;
    const scoringVersion = /^form-v[0-9]{1,3}$/.test(metrics.scoringVersion ?? "") ? metrics.scoringVersion : null;
    return {
      ...metrics, scoringVersion, score: scoringVersion ? metrics.score : null,
      engine: ["mediapipe", "yolo"].includes(telemetry.pose_engine ?? "") ? telemetry.pose_engine : null,
      device: ["cpu", "cuda", "cuda:0", "mps", "openvino", "openvino:cpu"].includes(telemetry.pose_device ?? "") ? telemetry.pose_device : null,
      poseConfig: telemetry.pose_config ?? null,
      scoreChangePoints: telemetry.form_score_change_points,
      ...(telemetry.movement_quality ? {qualityTrend: telemetry.movement_quality.trend_status} : {}),
      ...(telemetry.tracking.eligible_coverage != null ? {eligibleCoverage: telemetry.tracking.eligible_coverage} : {}),
      observations: [...new Set([...observations, ...telemetry.repetitions.slice(-8).flatMap(rep => rep.form_observations)]
        .map(text => observed.get(text)).filter(code => code !== undefined))].slice(0, 10),
      reps: telemetry.repetitions.slice(-8).map(rep => ({
        number: rep.number, duration: rep.duration_seconds, lowering: rep.eccentric_seconds, rising: rep.concentric_seconds,
      })),
    };
  };
  return {
    telemetryVersion: base.telemetryVersion, exercise: base.exercise,
    current: project(base.current, current),
    recent: recent.map((record, index) => ({exercise: base.exercise, ...project(base.recent[index], record)})),
    experience: base.experience, goals: base.goals,
  };
}

export function previousQuestions(messages: readonly {question: string}[]) {
  return messages.slice(-2).map(({question}) => question.trim().slice(0, 360)).filter(Boolean);
}

export function eyePreferences(profile: {experience: Experience; goals: TrainingGoal[]; minutes: number | null}) {
  return {
    experience: profile.experience || null,
    goals: trainingGoals.filter(goal => profile.goals.includes(goal)),
    minutes: profile.minutes,
  };
}
