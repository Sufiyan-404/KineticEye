import { API_BASE, type Exercise } from "./analysisApi";
import type { buildEyeRequestContext } from "./eyeContext";

import { parseEyeAnswer, type EyeAnswer } from "./eyeResponse";
export type { EyeAnswer } from "./eyeResponse";

interface EyeRequest {
  mode: "chat" | "report";
  exercise: Exercise;
  question?: string;
  previous?: string[];
  context?: ReturnType<typeof buildEyeRequestContext>;
  hostedConsent: boolean;
}

export async function loadEyeStatus(signal: AbortSignal) {
  const response = await fetch(`${API_BASE}/eye/status`, {signal, cache: "no-store"});
  if (!response.ok) return false;
  return (await response.json())?.hostedAvailable === true;
}

export async function askEye(request: EyeRequest, signal: AbortSignal): Promise<EyeAnswer> {
  const response = await fetch(`${API_BASE}/eye/coach`, {
    method: "POST", headers: {"Content-Type": "application/json"},
    body: JSON.stringify(request), cache: "no-store", signal,
  });
  if (!response.ok) throw new Error("The Eye could not complete the request. Try again.");
  return parseEyeAnswer(await response.json());
}
