import type { Exercise, WorkoutTelemetry } from "./analysisApi";

type Rep = WorkoutTelemetry["repetitions"][number];
export const practiceDrills = {
  pushup: [
    {id: "pushup-alignment", label: "Trunk alignment", signal: "hip_angle", metric: "minimum_hip_angle_degrees",
      measurement: "Minimum hip angle", unit: "°", cue: "Keep your shoulders, hips and ankles moving together. Use a comfortable range."},
    {id: "pushup-depth", label: "Controlled lowering", signal: "elbow_angle", metric: "minimum_primary_angle_degrees",
      measurement: "Minimum elbow angle", unit: "°", cue: "Lower smoothly to a comfortable depth and return to the same starting position."},
  ],
  squat: [
    {id: "squat-depth", label: "Comfortable squat depth", signal: "depth", metric: "projected_depth_above_knee_ratio",
      measurement: "Projected hip height above the knee", unit: "% of measured leg length", cue: "Lower with control, use a depth you can repeat, and return to standing."},
    {id: "squat-trunk", label: "Trunk control", signal: "trunk_angle", metric: "maximum_trunk_angle_degrees",
      measurement: "Maximum trunk inclination", unit: "°", cue: "Let your torso incline naturally while keeping a controlled path from descent to standing."},
  ],
} as const satisfies Record<Exercise, readonly {
  id: string; label: string; signal: string; metric: keyof Rep; measurement: string; unit: string; cue: string;
}[]>;

export type PracticeDrill = typeof practiceDrills[Exercise][number];

export function shouldSaveWorkout(practice: PracticeDrill | null, explicitlyRequested = false) {
  return practice === null || explicitlyRequested;
}

export function practiceComparison(workout: WorkoutTelemetry, drill: PracticeDrill) {
  if (!practiceDrills[workout.exercise].some(item => item.id === drill.id)) return null;
  const values = workout.repetitions.flatMap(rep => {
    const value = rep[drill.metric];
    return (rep.tracking_coverage ?? 0) >= .75 && typeof value === "number" && Number.isFinite(value) ? [value] : [];
  });
  if (values.length < 4) return null;
  const multiplier = drill.id === "squat-depth" ? 100 : 1;
  const average = (pair: number[]) => (pair[0] + pair[1]) / 2 * multiplier;
  return {before: average(values.slice(0, 2)), after: average(values.slice(-2)), count: values.length};
}


const observedDrills = {
  "Keep your back straighter": "pushup-alignment",
  "Go lower": "pushup-depth",
  "The trunk leaned forward beyond the prototype side-view threshold.": "squat-trunk",
  "Hip height stayed above the projected knee level at the deepest measured point.": "squat-depth",
} as Record<string, string | undefined>;

export function suggestedPractice(workout: WorkoutTelemetry) {
  const observations = [...workout.form_observations, ...workout.repetitions.flatMap(rep => rep.form_observations)];
  return practiceDrills[workout.exercise].find(drill =>
    observations.some(observation => observedDrills[observation] === drill.id)) ?? null;
}
