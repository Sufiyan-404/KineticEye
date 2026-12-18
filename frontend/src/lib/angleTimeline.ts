import type { Exercise } from "./analysisApi";

export const angleJoints = {
  pushup: ["elbow_angle", "hip_angle"],
  squat: ["knee_angle", "hip_angle", "trunk_angle"],
} as const;
export type AngleJoint = typeof angleJoints[Exercise][number];
export const angleNames: Record<AngleJoint, string> = {
  elbow_angle: "Elbow", hip_angle: "Hip", knee_angle: "Knee", trunk_angle: "Trunk inclination",
};
export type AnglePoint = {time: number; valid: boolean; angles: Partial<Record<AngleJoint, number>>; breaks?: AngleJoint[]};
export type AngleBoundary = {number: number; start: number; end: number};
export type AngleTimeline = {version: 1; sample_hz: number; truncated: boolean; samples: AnglePoint[]; boundaries: AngleBoundary[];
  evicted_samples?: number; boundaries_truncated?: boolean};
export const MAX_ANGLE_POINTS = 900;
const value = (input: unknown, upper: number): input is number =>
  typeof input === "number" && Number.isFinite(input) && input >= 0 && input <= upper;

export function cleanAngleTimeline(input: unknown, exercise: Exercise, repetitions: number): AngleTimeline | undefined {
  const data = input as Partial<AngleTimeline> | null;
  if (!data || data.version !== 1 || !Number.isInteger(data.sample_hz) || !value(data.sample_hz, 10) ||
      data.sample_hz === 0 || !Array.isArray(data.samples) || !data.samples.length) return undefined;
  const keys: readonly AngleJoint[] = angleJoints[exercise];
  const samples: AnglePoint[] = [];
  for (const sample of data.samples.slice(-MAX_ANGLE_POINTS)) {
    if (!sample || !value(sample.time, 86400) || sample.time <= (samples[samples.length - 1]?.time ?? -1) ||
        typeof sample.valid !== "boolean") return undefined;
    const angles: AnglePoint["angles"] = {};
    if (sample.valid) for (const key of keys) {
      const point = sample.angles?.[key];
      if (value(point, 180)) angles[key] = point;
    }
    const breaks = Array.isArray(sample.breaks) ? keys.filter(key => sample.breaks?.includes(key)) : [];
    samples.push({time: sample.time, valid: Object.keys(angles).length > 0, angles,
      ...(breaks.length ? {breaks} : {})});
  }
  const boundaries = Array.isArray(data.boundaries) ? data.boundaries.slice(-50).flatMap(boundary =>
    boundary && Number.isInteger(boundary.number) && value(boundary.number, repetitions) && boundary.number > 0 &&
    value(boundary.start, 86400) && value(boundary.end, 86400) && boundary.end > boundary.start
      ? [{number: boundary.number, start: boundary.start, end: boundary.end}] : []) : [];
  return {version: 1, sample_hz: data.sample_hz, truncated: data.truncated === true || data.samples.length > MAX_ANGLE_POINTS,
    samples, boundaries,
    ...(Number.isSafeInteger(data.evicted_samples) && (data.evicted_samples ?? 0) >= 0
      ? {evicted_samples: data.evicted_samples} : {}),
    ...(data.boundaries_truncated === true ? {boundaries_truncated: true} : {})};
}

export function angleRuns(samples: AnglePoint[], joint: AngleJoint) {
  const runs: {time: number; angle: number}[][] = [];
  let current: {time: number; angle: number}[] | null = null;
  for (const sample of samples) {
    const angle = sample.angles[joint];
    if (!sample.valid || angle === undefined) {
      current = null;
      continue;
    }
    if (!current || sample.breaks?.includes(joint)) {
      current = [];
      runs.push(current);
    }
    current.push({time: sample.time, angle});
  }
  return runs;
}
