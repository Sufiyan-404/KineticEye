export const confidenceText = {
  reliable: "Reliable side-view measurement",
  provisional: "Provisional measurement · improve framing or return to the starting position",
  missing_landmarks: "Missing required landmarks",
  insufficient_tracking: "Insufficient tracking confidence",
  unsupported_view: "Unsupported camera view · turn side-on",
  incomplete_cycle: "Incomplete cycle · return to the starting position",
} as const;

export type MeasurementConfidence = keyof typeof confidenceText;
export type TrendStatus = "available" | "insufficient_repetitions" | "incomparable_measurements";
type Metric = {count: number; mean: number | null; sd: number | null};
export const qualityMetrics = ["duration", "lowering", "rising", "depth", "trunk"] as const;
export type MovementQuality = {
  trend_status: TrendStatus;
  completed_rep_metrics: Partial<Record<typeof qualityMetrics[number], Metric>>;
};

export function usableForFeedback(status?: MeasurementConfidence) {
  return status === undefined || status === "reliable";
}

export function cleanMovementQuality(input: unknown, reps: number): MovementQuality | undefined {
  const quality = input as Partial<MovementQuality> | null;
  if (!quality || (quality.trend_status !== "available" && quality.trend_status !== "insufficient_repetitions" &&
      quality.trend_status !== "incomparable_measurements")) return undefined;
  const entries = qualityMetrics.flatMap(key => {
    const item = quality.completed_rep_metrics?.[key];
    if (!item || !Number.isSafeInteger(item.count) || item.count < 0 || item.count > reps) return [];
    const valid = (entry: unknown): entry is number => typeof entry === "number" && Number.isFinite(entry) &&
      entry >= (key === "depth" ? -1 : 0) && entry <= 86400;
    return [[key, {count: item.count, mean: item.count && valid(item.mean) ? item.mean : null,
      sd: item.count > 1 && valid(item.sd) && item.sd >= 0 ? item.sd : null}]];
  });
  return {trend_status: quality.trend_status, completed_rep_metrics: Object.fromEntries(entries)};
}

// The server applies the rule before display rounding. Never infer a pass from silence.
export function depthOutcome(status: string, minimum: number | null) {
  if (!Number.isFinite(minimum)) return "unknown";
  if (/^depth target met under the configured /i.test(status)) return "met";
  if (/depth target not reached|did not meet.*depth|did not meet.*90|target not reached/i.test(status)) return "missed";
  return "unknown";
}
