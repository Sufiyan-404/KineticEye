export const FRAME_INTERVAL_MS = 67;
export const MAX_OVERLAY_AGE_MS = 250;

export function captureSize(width: number, height: number) {
  const scale = Math.min(1, 640 / width, 480 / height);
  return {width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale))};
}

// Pace only the next capture. The caller still waits for the outstanding reply.
const FAST_INTERVAL_MS = 44;
const WINDOW_FRAMES = 12;

export class CapturePacer {
  interval = FRAME_INTERVAL_MS;
  private start: {at: number; frames: number} | null = null;
  private samples = 0;
  private elapsed = 0;

  reset() {
    this.interval = FRAME_INTERVAL_MS;
    this.start = null;
    this.samples = this.elapsed = 0;
  }

  observe(capturedAt: number, sourceFrames: number | undefined, costMs: number) {
    // Fall back immediately on a stall, missing camera counters or discontinuity.
    if (!sourceFrames || costMs >= FRAME_INTERVAL_MS ||
        (this.start && (sourceFrames <= this.start.frames || capturedAt <= this.start.at))) {
      this.reset();
      return;
    }
    if (!this.start) {
      this.start = {at: capturedAt, frames: sourceFrames};
      return;
    }
    this.elapsed += costMs;
    if (++this.samples < WINDOW_FRAMES) return;

    const cameraFps = (sourceFrames - this.start.frames) * 1000 / (capturedAt - this.start.at);
    // Leave headroom to enter fast mode and avoid toggling at the boundary.
    const budget = this.interval === FAST_INTERVAL_MS ? FAST_INTERVAL_MS : 38;
    const fast = cameraFps >= 20 && this.elapsed / this.samples <= budget;
    this.reset();
    this.start = {at: capturedAt, frames: sourceFrames};
    if (fast) this.interval = FAST_INTERVAL_MS;
  }
}

export function captureDelay(now: number, previousCapture: number, interval = FRAME_INTERVAL_MS) {
  return Math.max(0, interval - (now - previousCapture));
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

export const CAMERA_STALL_MS = 5_000;

export function cameraStalled(now: number, lastFrame: number, awaitingServer: boolean) {
  return !awaitingServer && now - lastFrame >= CAMERA_STALL_MS;
}

export function watchCameraTracks(tracks: Pick<MediaStreamTrack, "readyState" | "addEventListener" | "removeEventListener">[],
  onEnded: () => void) {
  let active = true;
  const dispose = () => {
    active = false;
    for (const track of tracks) track.removeEventListener("ended", ended);
  };
  const ended = () => {
    if (!active) return;
    dispose();
    onEnded();
  };
  for (const track of tracks) track.addEventListener("ended", ended);
  if (!tracks.length || tracks.some(track => track.readyState === "ended")) queueMicrotask(ended);
  return dispose;
}
