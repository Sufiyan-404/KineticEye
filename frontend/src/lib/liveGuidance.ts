import type { Exercise } from "./analysisApi";
import type { OverlayPose, Rating, VisualFeedback } from "./liveOverlay";

export type Guidance = "waiting" | "framing" | "side" | "starting" | "ambiguous" |
  "tracking" | "lost" | "holding" | "ready" | "active" | "shallow" | "delayed";

const jointNames = {
  pushup: ["shoulder", "elbow", "wrist", "hip", "ankle"],
  squat: ["shoulder", "hip", "knee", "ankle"],
};

export function cameraGuidance(report: Pick<OverlayPose, "width" | "height" | "landmarks" | "visual_feedback"> & {
  detected: boolean; posture_status?: string; readiness?: string; phase: string;
}, exercise: Exercise, fresh: boolean): Guidance {
  if (!fresh) return "delayed";
  if (report.readiness === "tracking_lost") return "lost";
  if (!report.detected) return "waiting";
  if (report.posture_status === "unsupported_view") return "side";
  const side = report.visual_feedback?.side;
  if (side) {
    const points = jointNames[exercise].map(joint => report.landmarks[`${side}_${joint}`]);
    if (points.some(point => point && (point.x < report.width * .035 || point.y < report.height * .035
      || point.x > report.width * .965 || point.y > report.height * .965))) return "framing";
    if (points.some(point => !point)) return "tracking";
  }
  if (report.posture_status === "insufficient_tracking") return "tracking";
  if (report.phase === "SHALLOW") return "shallow";
  if (report.phase === "INVALID" || report.posture_status === "incorrect_posture") return "starting";
  if (report.posture_status === "ambiguous") return "ambiguous";
  if (report.readiness === "ready") return "ready";
  if (report.readiness === "active") return "active";
  if (report.readiness === "positioning" && report.phase === (exercise === "squat" ? "STANDING" : "TOP")) {
    return "holding";
  }
  if (report.readiness === "positioning") return "starting";
  return "waiting";
}

export function guidanceText(state: Guidance, joints: string, starting: string) {
  switch (state) {
    case "waiting": return "Acquiring pose. Keep your whole body in frame.";
    case "framing": return "Required joints are near the edge. Step back or reframe.";
    case "tracking": return `Person detected. Counting paused. Show your ${joints} from the side.`;
    case "holding": return "Starting position detected. Hold steady until ready.";
    case "lost": return "Tracking lost. Return to a stable starting position.";
    case "side": return "Counting paused. Turn side-on to the camera.";
    case "starting": return starting;
    case "ambiguous": return "Counting paused. Adjust your side view so the supporting joints are clear.";
    case "ready": return "Ready to begin.";
    case "active": return "Repetition analysis active.";
    case "shallow": return "Incomplete squat. Return to standing and try a comfortable depth.";
    case "delayed": return "Waiting for a fresh pose measurement.";
  }
}

export class StableSignal<T> {
  private candidate: {value: T; since: number} | null = null;
  value: T;
  constructor(value: T) {
    this.value = value;
  }

  update(value: T, now: number, delay: number) {
    if (value === this.value) {
      this.candidate = null;
    } else {
      if (this.candidate?.value !== value) this.candidate = {value, since: now};
      if (now - this.candidate.since >= delay) {
        this.value = value;
        this.candidate = null;
      }
    }
    return this.value;
  }
}

export function strongestCorrection(feedback?: VisualFeedback): {key: string; rating: Rating} | null {
  let selected: {key: string; rating: Rating} | null = null;
  for (const [key, rating] of Object.entries(feedback?.ratings ?? {})) {
    if (rating?.level === "significant") return {key, rating};
    if (rating?.level === "moderate" && !selected) selected = {key, rating};
  }
  return selected;
}
