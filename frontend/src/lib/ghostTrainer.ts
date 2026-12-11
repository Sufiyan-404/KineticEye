import { usableForFeedback } from "./measurementQuality.ts";
import type { Exercise } from "./analysisApi";
import type { OverlayPose, Point } from "./liveOverlay";

export const referencePhases = ["start", "lowering", "bottom", "rising"] as const;
export type ReferencePhase = typeof referencePhases[number];
type Joint = "shoulder" | "elbow" | "wrist" | "hip" | "knee" | "ankle";
export type GhostReference = {side: "left" | "right"; phase: ReferencePhase; points: Partial<Record<Joint, Point>>};
export type CorrectionArrow = {from: Point; to: Point};

// Gentle 2D illustration settings, deliberately independent from the counting rules.
export const referenceSettings = {
  pushupArmReach: {start: .97, lowering: .86, bottom: .74, rising: .86},
  squatPitch: {start: [3, 3, 4], lowering: [13, 32, 19], bottom: [22, 53, 30], rising: [13, 32, 19]},
} satisfies {pushupArmReach: Record<ReferencePhase, number>; squatPitch: Record<ReferencePhase, [number, number, number]>};

const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);
const interpolate = (a: Point, b: Point, amount: number): Point =>
  ({x: a.x + (b.x - a.x) * amount, y: a.y + (b.y - a.y) * amount});
const inside = (point: Point | undefined, pose: OverlayPose): point is Point => Boolean(point &&
  Number.isFinite(point.x) && Number.isFinite(point.y) && point.x >= 0 && point.y >= 0 &&
  point.x <= pose.width && point.y <= pose.height);

function intersections(a: Point, b: Point, first: number, second: number) {
  const gap = distance(a, b);
  if (gap < 5 || gap > first + second || gap < Math.abs(first - second)) return null;
  const along = (first ** 2 - second ** 2 + gap ** 2) / (2 * gap);
  const height = Math.sqrt(Math.max(0, first ** 2 - along ** 2));
  const center = interpolate(a, b, along / gap);
  const ox = -(b.y - a.y) / gap * height;
  const oy = (b.x - a.x) / gap * height;
  return [{x: center.x + ox, y: center.y + oy}, {x: center.x - ox, y: center.y - oy}] as const;
}

export function ghostReference(pose: OverlayPose, exercise: Exercise, fresh: boolean,
  settings = referenceSettings): GhostReference | null {
  const phase = pose.reference_phase;
  const side = pose.visual_feedback?.side;
  if (!fresh || !usableForFeedback(pose.measurement_confidence) || !phase || !referencePhases.includes(phase) || (side !== "left" && side !== "right")) return null;
  const get = (joint: string) => pose.landmarks[`${side}_${joint}`];
  const shoulder = get("shoulder"), hip = get("hip"), knee = get("knee"), ankle = get("ankle");
  if (!inside(shoulder, pose) || !inside(hip, pose) || !inside(knee, pose) || !inside(ankle, pose)) return null;
  const torso = distance(shoulder, hip), thigh = distance(hip, knee), shin = distance(knee, ankle);
  if (Math.min(torso, thigh, shin) < 8 || Math.max(torso, thigh, shin) > Math.min(pose.width, pose.height) * .8) return null;
  let points: GhostReference["points"];
  if (exercise === "pushup") {
    const elbow = get("elbow"), wrist = get("wrist");
    if (!inside(elbow, pose) || !inside(wrist, pose) ||
        Math.abs(wrist.x - ankle.x) < Math.max(18, Math.abs(wrist.y - ankle.y) * 2)) return null;
    const upper = distance(shoulder, elbow), lower = distance(elbow, wrist);
    if (Math.min(upper, lower) < 8) return null;
    const choices = intersections(ankle, wrist, torso + thigh + shin, (upper + lower) * settings.pushupArmReach[phase]);
    if (!choices) return null;
    const refShoulder = choices[0].y <= choices[1].y ? choices[0] : choices[1];
    const elbows = intersections(refShoulder, wrist, upper, lower);
    if (!elbows || refShoulder.y >= Math.min(ankle.y, wrist.y)) return null;
    const towardWrist = Math.sign(wrist.x - ankle.x);
    const refElbow = (elbows[0].x - elbows[1].x) * towardWrist < 0 ? elbows[0] : elbows[1];
    const body = torso + thigh + shin;
    points = {ankle, wrist, knee: interpolate(ankle, refShoulder, shin / body),
      hip: interpolate(ankle, refShoulder, (shin + thigh) / body), elbow: refElbow, shoulder: refShoulder};
  } else {
    const heel = get("heel"), toe = get("foot_index");
    if (!inside(heel, pose) || !inside(toe, pose) ||
        Math.abs(toe.x - heel.x) < Math.max(6, Math.abs(toe.y - heel.y))) return null;
    const forward = Math.sign(toe.x - heel.x);
    const [shinPitch, thighPitch, torsoPitch] = settings.squatPitch[phase];
    const rise = (point: Point, length: number, pitch: number): Point => {
      const radians = pitch * Math.PI / 180;
      return {x: point.x + forward * length * Math.sin(radians), y: point.y - length * Math.cos(radians)};
    };
    const refKnee = rise(ankle, shin, shinPitch);
    const refHip = rise(refKnee, thigh, -thighPitch);
    points = {ankle, knee: refKnee, hip: refHip, shoulder: rise(refHip, torso, torsoPitch)};
  }
  return Object.values(points).every(point => inside(point, pose)) ? {side, phase, points} : null;
}

export function alignmentArrow(pose: OverlayPose, exercise: Exercise, fresh: boolean): CorrectionArrow | null {
  const side = pose.visual_feedback?.side;
  const rating = pose.visual_feedback?.ratings.hip_angle;
  if (!fresh || !usableForFeedback(pose.measurement_confidence) || exercise !== "pushup" || !pose.reference_phase || !side ||
      !rating || rating.level === "within" || !Number.isFinite(pose.angles.hip_angle)) return null;
  const shoulder = pose.landmarks[`${side}_shoulder`], hip = pose.landmarks[`${side}_hip`],
    ankle = pose.landmarks[`${side}_ankle`];
  if (!inside(shoulder, pose) || !inside(hip, pose) || !inside(ankle, pose) ||
      Math.abs(ankle.x - shoulder.x) < Math.max(30, Math.abs(ankle.y - shoulder.y) * 2)) return null;
  const along = (hip.x - shoulder.x) / (ankle.x - shoulder.x);
  if (along < .15 || along > .85) return null;
  const deviation = interpolate(shoulder, ankle, along).y - hip.y;
  if (Math.abs(deviation) < 8) return null;
  return {from: hip, to: {x: hip.x, y: hip.y + Math.sign(deviation) * Math.min(Math.abs(deviation), 24)}};
}
