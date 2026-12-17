interface Reference {
  id: string;
  topic: string;
  sources: {title: string; url: string | null}[];
}

export type EyeProvider = "gemini" | "groq";
export type HostedStatus = "assisted" | "consent_required" | "unavailable" | "quota_exhausted" | "busy";

export interface EyeAnswer {
  provider?: EyeProvider | null;
  hostedStatus?: HostedStatus;
  source: "rule_based" | "hosted_ai";
  summary: string;
  positives: string[];
  observations: string[];
  recommendations: string[];
  nextFocus: string | null;
  comparison: string | null;
  limitations: string[];
  references: Reference[];
}

function textList(value: unknown) {
  return Array.isArray(value) && value.length <= 12 &&
    value.every(item => typeof item === "string" && item.length <= 800);
}

function reference(value: Reference) {
  return value && typeof value.id === "string" && typeof value.topic === "string" &&
    Array.isArray(value.sources) && value.sources.every(source => source && typeof source.title === "string" &&
      (source.url === null || (typeof source.url === "string" && /^https:\/\/[^\s]+$/i.test(source.url))));
}

export function parseEyeAnswer(input: unknown): EyeAnswer {
  const value = input as Partial<EyeAnswer> | null;
  if (!value || (value.source !== "hosted_ai" && value.source !== "rule_based") ||
      (value.provider != null && !["gemini", "groq"].includes(value.provider)) ||
      (value.hostedStatus !== undefined &&
        !["assisted", "consent_required", "unavailable", "quota_exhausted", "busy"].includes(value.hostedStatus)) ||
      typeof value.summary !== "string" || value.summary.length > 800 ||
      ![value.positives, value.observations, value.recommendations, value.limitations].every(textList) ||
      [value.nextFocus, value.comparison].some(item => item !== null && (typeof item !== "string" || item.length > 800)) ||
      !Array.isArray(value.references) || value.references.length > 4 || !value.references.every(reference)) {
    throw new Error("The Eye returned an unexpected response.");
  }
  return value as EyeAnswer;
}

export function hasHostedConsent(
  consent: {profile: string; provider: EyeProvider} | null, profile: string, provider: EyeProvider | null | undefined,
) {
  return !!consent && consent.profile === profile && consent.provider === provider;
}

export function geminiStatus(provider: EyeProvider | null, reason?: string) {
  if (provider === "groq") return "Gemini is off. This backend uses Groq.";
  switch (reason) {
    case "disabled": return "Hosted coaching is disabled on the backend.";
    case "free_tier_unconfirmed": return "Gemini free-tier use has not been confirmed.";
    case "missing_key": return "Gemini API key missing on the backend.";
    case "invalid_credential_configuration": return "Invalid Gemini credential configuration.";
    case "unsupported_model": return "Unsupported Gemini model configuration.";
    case "invalid_limits": case "budget_disabled": return "Check the backend's Gemini budget settings.";
    case "authentication_rejected": return "Gemini rejected the credential. Check the backend key.";
    case "permission_rejected": return "Gemini denied access. Check project permissions.";
    case "verified": return "Last backend Gemini request succeeded.";
    case "network": return "Last Gemini request failed to connect or timed out.";
    case "quota": return "Last Gemini request hit a quota or rate limit.";
    case "unavailable": return "Last Gemini request unavailable or response unusable.";
    case "unreachable": return "Could not check the coaching backend.";
    default: return provider === "gemini" ? "Gemini configured. No verified request yet."
      : "Gemini unavailable. Check the backend configuration.";
  }
}
