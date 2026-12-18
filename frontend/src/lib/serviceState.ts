export function cameraErrorMessage(error: unknown) {
  const name = error && typeof error === "object" && "name" in error ? error.name : "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return "Camera access was denied. Allow the camera in Chrome’s site settings and try again, or use a prerecorded demo.";
    case "NotFoundError":
    case "OverconstrainedError":
      return "No compatible camera was found. Connect a camera or use a prerecorded demo.";
    case "NotReadableError":
    case "AbortError":
      return "The camera could not open. Close other apps using it, then retry, or use a prerecorded demo.";
    default:
      return "The camera could not start. Check the device and browser permissions, or use a prerecorded demo.";
  }
}

export async function checkServiceHealth(url: string, signal: AbortSignal, fetchHealth = fetch) {
  try {
    const response = await fetchHealth(`${url}/health`, {signal, cache: "no-store"});
    if (!response.ok) return false;
    const payload: unknown = await response.json();
    return payload !== null && typeof payload === "object" && "status" in payload && payload.status === "healthy";
  } catch {
    return false;
  }
}

export function uploadFailureMessage(status: number, payload: unknown) {
  if (status === 0) return "Could not reach the analysis backend. Check the local service or let a sleeping hosted backend wake, then retry.";
  if (status === 502 || status === 503 || status === 504) {
    const detail = uploadDetail(payload);
    return detail || "The backend may be starting or busy. Check the service and retry, or open a cached demo result.";
  }
  return uploadDetail(payload) || `Analysis failed (HTTP ${status}).`;
}

function uploadDetail(payload: unknown) {
  const message = (payload as {error?: {message?: unknown}} | null)?.error?.message;
  return typeof message === "string" && message.trim() ? message : "";
}
