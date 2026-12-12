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
