import { API_BASE, type Exercise } from "./analysisApi";
import type { buildEyeRequestContext, eyePreferences } from "./eyeContext";

import { parseEyeAnswer, type EyeAnswer, type EyeProvider } from "./eyeResponse";
export type { EyeAnswer } from "./eyeResponse";

interface EyeRequest {
  mode: "chat" | "report";
  exercise: Exercise;
  question?: string;
  previous?: string[];
  context?: ReturnType<typeof buildEyeRequestContext>;
  hostedConsent: boolean;
  hostedProvider?: EyeProvider;
  preferences?: ReturnType<typeof eyePreferences>;
}

export async function askEye(request: EyeRequest, signal: AbortSignal): Promise<EyeAnswer> {
  const response = await fetch(`${API_BASE}/eye/coach`, {
    method: "POST", headers: {"Content-Type": "application/json"},
    body: JSON.stringify(request), cache: "no-store", signal,
  });
  if (!response.ok) throw new Error("The Eye could not complete the request. Try again.");
  return parseEyeAnswer(await response.json());
}

export async function loadEyeProvider(signal: AbortSignal): Promise<{provider: EyeProvider | null; reason?: string}> {
  const response = await fetch(`${API_BASE}/eye/status?details=true`, {signal, cache: "no-store"});
  if (!response.ok) throw new Error();
  const status = await response.json();
  const provider = status?.hostedAvailable === true && (status.provider === "gemini" || status.provider === "groq")
    ? status.provider : null;
  const rejected = provider === "gemini" &&
    (status.reason === "authentication_rejected" || status.reason === "permission_rejected");
  return {provider: rejected ? null : provider, reason: status?.reason};
}
