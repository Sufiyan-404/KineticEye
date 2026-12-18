import { usableForFeedback, type MeasurementConfidence } from "./measurementQuality.ts";
import type { CorrectionArrow, GhostReference, ReferencePhase } from "./ghostTrainer";
import type { Exercise } from "./analysisApi";

export type Point = {x: number; y: number};
export type RatingLevel = "within" | "moderate" | "significant";
export type Rating = {level: RatingLevel; text: string};
export type VisualFeedback = {side: "left" | "right"; ratings: Record<string, Rating | undefined>};
export type OverlayPose = {
  width: number;
  height: number;
  landmarks: Record<string, Point>;
  angles: Record<string, number | null | undefined>;
  visual_feedback?: VisualFeedback;
  reference_phase?: ReferencePhase | null;
  measurement_confidence?: MeasurementConfidence;
};

export const feedbackColors = {
  neutral: "#a1adb0", within: "#5af5bf", moderate: "#f5ca65", significant: "#ff858b",
};
const severity = {neutral: 0, within: 1, moderate: 2, significant: 3} as const;
type Level = keyof typeof severity;
const skeleton = [
  ["shoulder", "elbow"], ["elbow", "wrist"], ["shoulder", "hip"],
  ["hip", "knee"], ["knee", "ankle"],
] as const;
const jointMetrics = {
  pushup: {elbow: ["elbow_angle"], shoulder: ["shoulder_angle"], hip: ["hip_angle"]},
  squat: {shoulder: ["trunk_angle"], hip: ["hip_angle", "depth"], knee: ["knee_angle"]},
} satisfies Record<Exercise, Record<string, string[]>>;
const segmentMetrics = {
  pushup: {"shoulder/elbow": ["shoulder_angle"], "elbow/wrist": ["elbow_angle"], "shoulder/hip": ["hip_angle"]},
  squat: {"shoulder/hip": ["trunk_angle"], "hip/knee": ["hip_angle", "depth"], "knee/ankle": ["knee_angle"]},
} satisfies Record<Exercise, Record<string, string[]>>;

function level(feedback: VisualFeedback | undefined, names: string[] | undefined): Level {
  let best: Level = "neutral";
  for (const name of names ?? []) {
    const candidate = feedback?.ratings[name]?.level;
    if (candidate && severity[candidate] > severity[best]) best = candidate;
  }
  return best;
}

export function arcGeometry(start: Point | undefined, center: Point | undefined, end: Point | undefined) {
  if (!start || !center || !end) return null;
  const first = Math.hypot(start.x - center.x, start.y - center.y);
  const second = Math.hypot(end.x - center.x, end.y - center.y);
  if (!Number.isFinite(first) || !Number.isFinite(second) || Math.min(first, second) < 5) return null;
  const from = Math.atan2(start.y - center.y, start.x - center.x);
  const delta = Math.atan2(end.y - center.y, end.x - center.x) - from;
  const sweep = Math.atan2(Math.sin(delta), Math.cos(delta));
  const radius = Math.min(27, Math.min(first, second) * .53);
  const mid = from + sweep / 2;
  return {
    from, to: from + sweep, counterclockwise: sweep < 0, radius,
    label: {x: center.x + Math.cos(mid) * (radius + 17), y: center.y + Math.sin(mid) * (radius + 17)},
  };
}

const arcJoints = {
  pushup: [["elbow_angle", "shoulder", "elbow", "wrist"], ["hip_angle", "shoulder", "hip", "ankle"]],
  squat: [["knee_angle", "hip", "knee", "ankle"], ["hip_angle", "shoulder", "hip", "knee"]],
} as const;

export function overlayPlan(pose: OverlayPose, exercise: Exercise) {
  const lines: {start: Point; end: Point; level: Level}[] = [];
  const joints: {point: Point; level: Level}[] = [];
  const feedback = usableForFeedback(pose.measurement_confidence) ? pose.visual_feedback : undefined;
  const segments: Record<string, string[] | undefined> = segmentMetrics[exercise];
  const metrics: Record<string, string[] | undefined> = jointMetrics[exercise];
  for (const side of ["left", "right"]) {
    const active = feedback?.side === side ? feedback : undefined;
    for (const [from, to] of skeleton) {
      const start = pose.landmarks[`${side}_${from}`];
      const end = pose.landmarks[`${side}_${to}`];
      if (start && end) lines.push({start, end, level: level(active, segments[`${from}/${to}`])});
    }
    for (const joint of ["shoulder", "elbow", "wrist", "hip", "knee", "ankle"]) {
      const point = pose.landmarks[`${side}_${joint}`];
      if (point) joints.push({point, level: level(active, metrics[joint])});
    }
  }
  for (const joint of ["shoulder", "hip"]) {
    const start = pose.landmarks[`left_${joint}`];
    const end = pose.landmarks[`right_${joint}`];
    if (start && end) lines.push({start, end, level: "neutral"});
  }
  const arcs = [];
  if (feedback) {
    for (const [key, first, vertex, last] of arcJoints[exercise]) {
      const value = pose.angles[key];
      const center = pose.landmarks[`${feedback.side}_${vertex}`];
      const geometry = arcGeometry(pose.landmarks[`${feedback.side}_${first}`], center,
                                   pose.landmarks[`${feedback.side}_${last}`]);
      if (typeof value === "number" && Number.isFinite(value) && center && geometry) {
        arcs.push({...geometry, center, value, level: level(feedback, [key])});
      }
    }
  }
  return {lines, joints, arcs};
}

export function clearOverlay(canvas: HTMLCanvasElement | null) {
  if (canvas) canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
}

export function drawOverlay(
  canvas: HTMLCanvasElement | null, pose: OverlayPose, exercise: Exercise,
  width: number, height: number, scale: Point, mirrored: boolean,
  reference?: GhostReference | null, arrow?: CorrectionArrow | null,
) {
  if (!canvas) return;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const {lines, joints, arcs} = overlayPlan(pose, exercise);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.scale(scale.x, scale.y);
  ctx.lineCap = "round";
  if (reference) {
    ctx.lineWidth = 5;
    ctx.setLineDash([6, 5]);
    ctx.strokeStyle = "#9bd2ff";
    for (const [from, to] of skeleton) {
      const start = reference.points[from], end = reference.points[to];
      if (!start || !end) continue;
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      ctx.lineTo(end.x, end.y);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }
  ctx.lineWidth = 3;
  for (const {start, end, level: rating} of lines) {
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(end.x, end.y);
    ctx.strokeStyle = feedbackColors[rating];
    ctx.stroke();
  }
  ctx.lineWidth = 2;
  for (const {point, level: rating} of joints) {
    ctx.beginPath();
    ctx.arc(point.x, point.y, 4, 0, Math.PI * 2);
    ctx.fillStyle = "#0b1510";
    ctx.fill();
    ctx.strokeStyle = feedbackColors[rating];
    ctx.stroke();
  }
  ctx.font = "600 15px system-ui";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const arc of arcs) {
    ctx.beginPath();
    ctx.arc(arc.center.x, arc.center.y, arc.radius, arc.from, arc.to, arc.counterclockwise);
    ctx.strokeStyle = feedbackColors[arc.level];
    ctx.stroke();
    ctx.save();
    const labelX = Math.max(23, Math.min(pose.width - 23, arc.label.x));
    const labelY = Math.max(10, Math.min(pose.height - 10, arc.label.y));
    ctx.translate(labelX, labelY);
    if (mirrored) ctx.scale(-1, 1); // Undo CSS mirroring for glyphs only.
    ctx.lineWidth = 4;
    ctx.strokeStyle = "#091710";
    ctx.fillStyle = "#f5fff8";
    const label = `${Math.round(arc.value)}°`;
    ctx.strokeText(label, 0, 0);
    ctx.fillText(label, 0, 0);
    ctx.restore();
  }
  if (arrow) {
    const {from, to} = arrow;
    const sign = Math.sign(to.y - from.y);
    ctx.strokeStyle = "#f5ca65";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.moveTo(to.x - 5, to.y - sign * 5);
    ctx.lineTo(to.x, to.y);
    ctx.lineTo(to.x + 5, to.y - sign * 5);
    ctx.stroke();
  }
  ctx.restore();
}
