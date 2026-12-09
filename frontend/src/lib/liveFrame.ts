export const FRAME_INTERVAL_MS = 67;
export const MAX_OVERLAY_AGE_MS = 250;

export function captureSize(width: number, height: number) {
  const scale = Math.min(1, 640 / width, 480 / height);
  return {width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale))};
}

export function captureDelay(now: number, previousCapture: number) {
  return Math.max(0, FRAME_INTERVAL_MS - (now - previousCapture));
}

export function responseMatches(expected: number, received: number | undefined, tagged: boolean) {
  return received === expected || (received === undefined && !tagged);
}

export function overlayLifetime(capturedAt: number, now: number) {
  return Math.max(0, MAX_OVERLAY_AGE_MS - (now - capturedAt));
}

// Match the video element's intrinsic aspect ratio, compensating only for
// JPEG resize rounding. CSS applies the same contain-fit and any mirroring.
export function overlayScale(videoWidth: number, videoHeight: number, jpegWidth: number, jpegHeight: number) {
  return {x: videoWidth / jpegWidth, y: videoHeight / jpegHeight};
}
