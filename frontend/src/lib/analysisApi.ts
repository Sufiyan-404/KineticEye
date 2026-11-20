export interface RepetitionFeedback { repetition_number: number; start_frame: number; end_frame: number; minimum_elbow_angle: number | null; depth_status: string; observations: string[] }
export interface FormFeedback { summary: string[]; recommendations: string[]; repetitions: RepetitionFeedback[]; calibration_note?: string }
export interface AnalysisResult { frames_processed: number; frames_with_person: number; repetitions: number; analysis_status: string; form_feedback?: FormFeedback }
const API_BASE = (import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000").replace(/\/$/, "");
export async function analyzeVideo(file: File, signal?: AbortSignal): Promise<AnalysisResult> {
 const data = new FormData(); data.append("file",file);
 const response = await fetch(`${API_BASE}/analyze-video`,{method:"POST",body:data,signal});
 const json: unknown = await response.json().catch(()=>null);
 if(!response.ok){ const err = json as {error?:{message?:string}}|null; throw new Error(err?.error?.message || `Analysis failed (HTTP ${response.status})`); }
 if(!json || typeof json!=="object") throw new Error("Invalid server response");
 const value=json as Partial<AnalysisResult>;
 if (![value.frames_processed,value.frames_with_person,value.repetitions].every(v=>typeof v==="number") || typeof value.analysis_status!=="string") throw new Error("Unexpected analysis response fields");
 return value as AnalysisResult;
}
