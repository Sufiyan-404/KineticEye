import { trainingGoals, type Experience, type TrainingGoal } from "./eyeContext.ts";

export const practiceTimes = [5, 10, 15, 20, 30] as const;
export type PracticeTime = typeof practiceTimes[number];
export type ProfilePreferences = {
  name: string;
  heightCm: number | null;
  weightKg: number | null;
  goals: TrainingGoal[];
  experience: Experience;
  minutes: PracticeTime | null;
  voice: boolean;
  ghost: boolean;
  reducedMotion: boolean;
};
export type LocalProfile = ProfilePreferences & {id: string; version: 1};
export const blankProfile: ProfilePreferences = {
  name: "", heightCm: null, weightKg: null, goals: [], experience: "", minutes: null,
  voice: false, ghost: false, reducedMotion: false,
};

export const isLocalProfileId = (value: unknown): value is string =>
  typeof value === "string" && /^(?:local-[a-f0-9]{32}|[a-f0-9]{64})$/.test(value);

export function readProfile(value: unknown): LocalProfile | null {
  if (!value || typeof value !== "object") return null;
  const p = value as Partial<LocalProfile>;
  if (p.version !== 1 || !isLocalProfileId(p.id)) return null;
  const measurement = (n: unknown, min: number, max: number) =>
    typeof n === "number" && Number.isFinite(n) && n >= min && n <= max ? n : null;
  return {
    id: p.id, version: 1,
    name: typeof p.name === "string" ? p.name.trim().slice(0, 48) : "",
    heightCm: measurement(p.heightCm, 80, 250), weightKg: measurement(p.weightKg, 25, 350),
    goals: Array.isArray(p.goals) ? trainingGoals.filter(goal => p.goals?.includes(goal)) : [],
    experience: p.experience === "beginner" || p.experience === "regular" ? p.experience : "",
    minutes: practiceTimes.find(time => time === p.minutes) ?? null,
    voice: p.voice === true, ghost: p.ghost === true, reducedMotion: p.reducedMotion === true,
  };
}

export function newLocalProfile(preferences: ProfilePreferences): LocalProfile {
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
  return {...preferences, id: `local-${id}`, version: 1};
}

export type MeasurementUnit = "cm" | "m" | "ft" | "kg" | "lb" | "st";
export function toCanonical(unit: MeasurementUnit, first: number, second = 0) {
  switch (unit) {
    case "m": return first * 100;
    case "ft": return (first * 12 + second) * 2.54;
    case "lb": return first * 0.45359237;
    case "st": return (first * 14 + second) * 0.45359237;
    default: return first;
  }
}

export function measurementParts(unit: MeasurementUnit, canonical: number): [number, number?] {
  const total = canonical / toCanonical(unit, 1);
  const round = (n: number) => Number(n.toFixed(3));
  if (unit === "ft" || unit === "st") {
    const size = unit === "ft" ? 12 : 14;
    const smallUnits = round(total * size);
    return [Math.floor(smallUnits / size), round(smallUnits % size)];
  }
  return [round(total)];
}

export function dashboardFocus(profile: ProfilePreferences, lastExercise?: "pushup" | "squat") {
  const exercise = profile.goals.includes("Improve form") && lastExercise ? lastExercise
    : profile.goals.includes("Move more") ? "squat" : "pushup";
  const focus = profile.goals.includes("Improve form") ? "Review one form cue and practice slowly."
    : profile.goals.includes("Stay consistent") ? "Aim for a repeatable practice session. Review your streak in My performance."
    : profile.goals.includes("Track progress") ? "Save a workout and compare it with sessions using the same exercise and setup."
    : profile.goals.includes("Build strength") ? "Begin with a comfortable variation and build up gradually."
    : profile.goals.includes("Train at home") ? "Clear a small space and use a stable side-view camera."
    : "Choose a comfortable pace and review your measured movement.";
  return {exercise, focus, minutes: profile.minutes,
    intro: profile.experience === "beginner" ? "Start with the posture guide and a few comfortable repetitions." : ""};
}
