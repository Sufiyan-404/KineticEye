import type { MovementQuality } from "./measurementQuality";
import type { AngleTimeline } from "./angleTimeline";
import { uploadFailureMessage } from "./serviceState";

export type PoseEngineId = "mediapipe" | "yolo";

export type Exercise = "pushup" | "squat";

export interface WorkoutTelemetry {
  schema_version: 1;
  exercise: Exercise;
  pose_engine?: string | null;
  pose_device?: string | null;
  pose_config?: string | null;
  start_notice?: string;
  display_rotation_degrees?: number;
  measurement_limitations?: string[];
  completed_repetitions: number;
  session_duration_seconds: number | null;
  estimated_time_under_tension_seconds: number;
  form_score: number | null;
  scoring_coverage: number | null;
  tempo_cv: number | null;
  primary_joint_range_cv: number | null;
  form_score_change_points: number | null;
  angle_range_degrees: Record<string, number>;
  angle_series?: AngleTimeline;
  tracking: {coverage: number | null; eligible_coverage?: number | null};
  movement_quality?: MovementQuality;
  bilateral_status?: "unsupported_side_view";
  repetitions_omitted: number;
  repetitions: {
    number: number;
    duration_seconds: number;
    eccentric_seconds: number | null;
    concentric_seconds: number | null;
    angle_range_degrees: Record<string, number>;
    minimum_primary_angle_degrees?: number;
    minimum_hip_angle_degrees?: number;
    maximum_trunk_angle_degrees?: number;
    projected_depth_above_knee_ratio?: number;
    tracking_coverage?: number;
    form_observations: string[];
  }[];
  form_observations: string[];
}

export interface RepetitionFeedback {
  repetition_number: number;
  start_frame: number;
  end_frame: number;
  minimum_elbow_angle: number | null;
  depth_status: string;
  observations: string[];
}

export interface FormFeedback {
  summary: string[];
  recommendations: string[];
  repetitions: RepetitionFeedback[];
  calibration_note?: string;
  workout?: WorkoutTelemetry;
}

export interface AnalysisResult {
  frames_processed: number;
  frames_with_person: number;
  repetitions: number;
  analysis_status: string;
  form_feedback?: FormFeedback;
  coaching_token?: string;
  hosted_coaching_enabled?: boolean;
}

export type Experience = "beginner" | "regular";

export interface CoachingResult {
  source: "rule_based" | "ai_assisted";
  summary: string;
  cues: string[];
}

export const API_BASE = (import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000").replace(/\/$/, "");

function serverError(payload: unknown, message: string) {
  const body = payload as {error?: {message?: string}} | null;
  return new Error(body?.error?.message || message);
}

export function analyzeVideo(file: File, signal: AbortSignal, onProgress: (message: string) => void,
  exercise: Exercise = "pushup", engine: PoseEngineId = "mediapipe"): Promise<AnalysisResult> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("Analysis cancelled", "AbortError"));
      return;
    }
    const xhr = new XMLHttpRequest();
    const analysisId = crypto.randomUUID?.();
    let interval: number | undefined;
    let finished = false;
    let polling = false;
    const progressRequest = new AbortController();
    const abort = () => xhr.abort();

    const finish = () => {
      finished = true;
      clearInterval(interval);
      progressRequest.abort();
      signal.removeEventListener("abort", abort);
    };

    const poll = async () => {
      if (polling || finished) return;
      polling = true;
      try {
        const response = await fetch(`${API_BASE}/analysis-progress/${analysisId}`, {
          cache: "no-store", signal: progressRequest.signal,
        });
        if (!response.ok) return;
        const state = await response.json();
        if (finished || state.stage !== "analyzing" || typeof state.frames_decoded !== "number") return;
        const total = state.estimated_frames;
        onProgress(total >= state.frames_decoded
          ? `Reading frame ${state.frames_decoded} of about ${total}…`
          : `Read ${state.frames_decoded} frames…`);
      } catch {
        // Progress is optional. The upload request still returns the result.
      } finally {
        polling = false;
      }
    };

    xhr.open("POST", `${API_BASE}/analyze-video?${new URLSearchParams({exercise, engine})}`);
    xhr.responseType = "json";
    xhr.timeout = 360_000;
    if (analysisId) xhr.setRequestHeader("X-Analysis-ID", analysisId);
    xhr.upload.onprogress = event => {
      if (event.lengthComputable) onProgress(`Uploading… ${Math.floor(event.loaded / event.total * 100)}%`);
    };
    xhr.upload.onload = () => {
      onProgress("Upload complete. Preparing video analysis…");
      if (analysisId) interval = window.setInterval(poll, 1_000);
    };
    xhr.onload = () => {
      finish();
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(new Error(uploadFailureMessage(xhr.status, xhr.response)));
        return;
      }
      const result = xhr.response as Partial<AnalysisResult> | null;
      if (!result || typeof result.analysis_status !== "string" ||
          ![result.frames_processed, result.frames_with_person, result.repetitions].every(Number.isFinite)) {
        reject(new Error("Unexpected analysis response."));
        return;
      }
      resolve(result as AnalysisResult);
    };
    xhr.onerror = () => { finish(); reject(new Error(uploadFailureMessage(0, null))); };
    xhr.ontimeout = () => { finish(); reject(new Error("Analysis timed out. Check backend readiness and retry with a shorter clip, or open a cached demo result.")); };
    xhr.onabort = () => { finish(); reject(new DOMException("Analysis cancelled", "AbortError")); };
    signal.addEventListener("abort", abort, {once: true});
    const body = new FormData();
    body.append("file", file);
    xhr.send(body);
  });
}

export async function getCoaching(token: string, experience: Experience, signal: AbortSignal): Promise<CoachingResult> {
  const response = await fetch(`${API_BASE}/coaching`, {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify({token, experience}),
    signal,
  });
  const value = await response.json().catch(() => null) as Partial<CoachingResult> | null;
  if (!response.ok) throw serverError(value, "Coaching is unavailable.");
  if (!value || (value.source !== "ai_assisted" && value.source !== "rule_based") ||
      typeof value.summary !== "string" || !Array.isArray(value.cues) ||
      !value.cues.every(cue => typeof cue === "string")) {
    throw new Error("Unexpected coaching response.");
  }
  return value as CoachingResult;
}
