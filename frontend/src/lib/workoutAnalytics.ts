import type { Exercise } from "./analysisApi";
import type { WorkoutRecord, WorkoutSource } from "./workoutHistory";

export const exerciseName = {pushup: "Push-up", squat: "Squat"} satisfies Record<Exercise, string>;

export interface WorkoutFilters {
  exercise: "" | Exercise;
  source: "" | WorkoutSource;
  from: string;
  to: string;
}

export function localDateKey(time: number) {
  const date = new Date(time);
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function filterWorkouts(records: WorkoutRecord[], filters: WorkoutFilters) {
  return records.filter(record => {
    const date = localDateKey(record.completedAt);
    return (!filters.exercise || record.telemetry.exercise === filters.exercise) &&
      (!filters.source || record.source === filters.source) &&
      (!filters.from || date >= filters.from) && (!filters.to || date <= filters.to);
  }).sort((a, b) => b.completedAt - a.completedAt || b.id.localeCompare(a.id));
}

type ComparisonGroup = {
  key: string; exercise: Exercise; version: string | null; source: WorkoutSource;
  engine: string | null; device: string | null; configuration: string | null; records: WorkoutRecord[];
};

export function comparisonGroups(records: WorkoutRecord[]) {
  const groups = new Map<string, ComparisonGroup>();
  for (const record of records) {
    if (record.status !== "completed") continue;
    const {telemetry: workout, scoringVersion: version, source} = record;
    const exercise = workout.exercise;
    const engine = workout.pose_engine ?? null, device = workout.pose_device ?? null;
    const configuration = workout.pose_config ?? null;
    const key = version && engine && device && (engine !== "yolo" || configuration)
      ? JSON.stringify([exercise, source, engine, device, configuration, version]) : JSON.stringify([record.id]);
    if (!groups.has(key)) groups.set(key, {key, exercise, version, source, engine, device, configuration, records: []});
    groups.get(key)?.records.push(record);
  }
  return [...groups.values()];
}

export function formGroups(records: WorkoutRecord[]) {
  return comparisonGroups(records.filter(record =>
    record.scoringVersion && record.telemetry.form_score != null));
}

export function workoutStats(records: WorkoutRecord[], now = Date.now()) {
  const completed = records.filter(record => record.status === "completed")
    .sort((a, b) => b.completedAt - a.completedAt);
  const movements = {pushup: {sessions: 0, reps: 0}, squat: {sessions: 0, reps: 0}};
  let totalRepetitions = 0;
  let totalDuration = 0;
  let durations = 0;
  for (const {telemetry: workout} of completed) {
    movements[workout.exercise].sessions += 1;
    movements[workout.exercise].reps += workout.completed_repetitions;
    totalRepetitions += workout.completed_repetitions;
    if (workout.session_duration_seconds !== null) {
      totalDuration += workout.session_duration_seconds;
      durations += 1;
    }
  }
  const days = new Set(completed.map(record => localDateKey(record.completedAt)));
  const date = new Date(now);
  if (!days.has(localDateKey(date.valueOf()))) date.setDate(date.getDate() - 1);
  let streak = 0;
  while (days.has(localDateKey(date.valueOf()))) {
    streak += 1;
    date.setDate(date.getDate() - 1);
  }
  const monday = new Date(now);
  monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7);
  const weekStart = localDateKey(monday.valueOf());
  const today = localDateKey(now);
  const thisWeek = completed.filter(record => {
    const day = localDateKey(record.completedAt);
    return day >= weekStart && day <= today;
  });
  return {completed, totalRepetitions, totalDuration: durations || !completed.length ? totalDuration : null,
    durations, movements, streak, thisWeek, latest: completed[0] ?? null,
    averageScores: formGroups(completed).map(group => ({
      ...group, count: group.records.length,
      score: group.records.reduce((sum, {telemetry}) => sum + (telemetry.form_score ?? 0), 0) / group.records.length,
    }))};
}

export function buildWorkoutReport(record: WorkoutRecord) {
  const {telemetry, id, source, status, completedAt, scoringVersion} = record;
  const recommendations = [...record.recommendations];
  if (telemetry.tracking.coverage == null || telemetry.tracking.coverage < .75) {
    recommendations.push("Keep the required joints visible from the side to improve measurement coverage.");
  }
  if (telemetry.form_observations.length && !recommendations.length) {
    recommendations.push("Review the listed form observations and practice at a controlled pace.");
  }
  return {id, source, status, completedAt, scoringVersion, telemetry, recommendations: [...new Set(recommendations)]};
}

export function recentEyeWorkouts(current: WorkoutRecord, history: WorkoutRecord[]) {
  const seen = new Set([current.id]);
  return history.filter(record => record.status === "completed" &&
    record.telemetry.exercise === current.telemetry.exercise && record.completedAt <= current.completedAt)
    .sort((a, b) => b.completedAt - a.completedAt)
    .filter(record => {
      if (seen.has(record.id)) return false;
      seen.add(record.id);
      return true;
    }).slice(0, 5);
}

export function buildEyeContext(current: WorkoutRecord, history: WorkoutRecord[], preferences?: {
  goals?: readonly string[];
  experience?: "beginner" | "regular";
}) {
  const workout = current.telemetry;
  const recent = recentEyeWorkouts(current, history);
  const compatible = recent.filter(record =>
    Boolean(workout.pose_engine && workout.pose_device && (workout.pose_engine !== "yolo" || workout.pose_config)) &&
    record.source === current.source && record.telemetry.pose_engine === workout.pose_engine &&
    record.telemetry.pose_device === workout.pose_device &&
    (record.telemetry.pose_config ?? null) === (workout.pose_config ?? null) &&
    record.scoringVersion === current.scoringVersion);
  const comparable = current.status === "completed" ? compatible[0] : undefined;
  const scoreMatch = current.scoringVersion && comparable?.scoringVersion === current.scoringVersion;
  const previous = comparable?.telemetry;
  const recurring = new Map<string, number>();
  for (const record of compatible) {
    for (const observation of new Set(record.telemetry.form_observations.slice(0, 8))) {
      recurring.set(observation.slice(0, 240), (recurring.get(observation.slice(0, 240)) ?? 0) + 1);
    }
  }
  const summary = (record: WorkoutRecord) => ({
    source: record.source, status: record.status, scoringVersion: record.scoringVersion,
    repetitions: record.telemetry.completed_repetitions,
    analyzedSeconds: record.telemetry.session_duration_seconds,
    score: record.telemetry.form_score, tempoVariation: record.telemetry.tempo_cv,
    scoringCoverage: record.telemetry.scoring_coverage,
    estimatedTensionSeconds: record.telemetry.estimated_time_under_tension_seconds,
    jointRangeDegrees: record.telemetry.angle_range_degrees,
    movementVariation: record.telemetry.primary_joint_range_cv,
    trackingCoverage: record.telemetry.tracking.coverage,
    observations: record.telemetry.form_observations.slice(0, 8).map(text => text.slice(0, 240)),
    limitations: (record.telemetry.measurement_limitations ?? []).slice(0, 8).map(text => text.slice(0, 240)),
  });
  return {
    telemetryVersion: workout.schema_version, exercise: workout.exercise,
    current: summary(current), recent: recent.map(summary),
    comparison: previous ? {
      repetitions: workout.completed_repetitions - previous.completed_repetitions,
      formScorePoints: scoreMatch && previous.form_score != null && workout.form_score != null
        ? Math.round((workout.form_score - previous.form_score) * 10) / 10 : null,
    } : null,
    recurringObservations: [...recurring].filter(([, count]) => count > 1)
      .sort((a, b) => b[1] - a[1]).slice(0, 6).map(([observation, sessions]) => ({observation, sessions})),
    goals: (preferences?.goals ?? []).slice(0, 6).map(goal => goal.slice(0, 80)),
    experience: preferences?.experience ?? null,
  };
}
