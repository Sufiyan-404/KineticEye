export type CueKind = "ready" | "milestone" | "form" | "tracking" | "finish";
export type Cue = {key: string; kind: CueKind; text: string};
export const VOICE_POLICY = {
  gapMs: 1600,
  expiresMs: 3500,
  repeatMs: 12000,
  formStableMs: 850,
  milestone: 5,
  cooldownMs: {ready: 10000, milestone: 3200, form: 10000, tracking: 10000, finish: 0},
} as const;
const priority = {ready: 1, milestone: 2, form: 3, tracking: 4, finish: 5};

type SpeechTransport = {
  available: () => boolean;
  speak: (text: string, done: () => void) => boolean;
  cancel: () => void;
  now: () => number;
};

export class LiveSpeech {
  private pending: {cue: Cue; expires: number} | null = null;
  private playing: CueKind | null = null;
  private generation = 0;
  private last = -Infinity;
  private lastByKind = new Map<CueKind, number>();
  private lastByKey = new Map<string, number>();

  private transport: SpeechTransport;
  constructor(transport: SpeechTransport) {
    this.transport = transport;
  }

  offer(cue: Cue) {
    const now = this.transport.now();
    if (!this.transport.available() || !this.allowed(cue, now)) return;
    const current = this.pending;
    if (!current || current.expires <= now || priority[cue.kind] > priority[current.cue.kind]
        || (cue.kind === current.cue.kind && cue.key !== current.cue.key)) {
      this.pending = {cue, expires: now + VOICE_POLICY.expiresMs};
    }
    this.tick();
  }

  discard(kind: CueKind, interrupt = false) {
    if (this.pending?.cue.kind === kind) this.pending = null;
    if (interrupt && this.playing === kind) {
      this.playing = null;
      this.generation++;
      this.transport.cancel();
    }
  }

  tick() {
    const now = this.transport.now();
    const pending = this.pending;
    if (!pending) return;
    const {cue, expires} = pending;
    if (now >= expires || !this.allowed(cue, now)) {
      this.pending = null;
      return;
    }
    if (this.playing || now - this.last < VOICE_POLICY.gapMs) return;
    this.pending = null;
    this.playing = cue.kind;
    const generation = this.generation;
    const spoken = this.transport.speak(cue.text, () => {
      if (generation !== this.generation) return;
      this.playing = null;
      this.tick();
    });
    if (spoken) {
      this.last = now;
      this.lastByKind.set(cue.kind, now);
      for (const [key, time] of this.lastByKey) {
        if (now - time >= VOICE_POLICY.repeatMs) this.lastByKey.delete(key);
      }
      this.lastByKey.set(cue.key, now);
    } else {
      this.playing = null;
    }
  }

  clear() {
    const ownsSpeech = this.playing;
    this.playing = null;
    this.pending = null;
    this.generation++;
    this.last = -Infinity;
    this.lastByKind.clear();
    this.lastByKey.clear();
    if (ownsSpeech) this.transport.cancel();
  }

  private allowed(cue: Cue, now: number) {
    return now - (this.lastByKey.get(cue.key) ?? -Infinity) >= VOICE_POLICY.repeatMs
      && now - (this.lastByKind.get(cue.kind) ?? -Infinity) >= VOICE_POLICY.cooldownMs[cue.kind];
  }
}

export class WorkoutVoice {
  private queue: LiveSpeech;
  private previous = "";
  private milestone = 0;
  private correction: {key: string; since: number; offered: boolean} | null = null;

  constructor(queue: LiveSpeech) {
    this.queue = queue;
  }

  observe(state: string, count: number, correction: {key: string; text: string} | null, now: number) {
    const lost = state === "lost" || state === "tracking" || state === "framing";
    const wasLost = this.previous === "lost" || this.previous === "tracking" || this.previous === "framing";
    const measuring = state === "ready" || state === "active";
    if (state !== "ready") this.queue.discard("ready", true);
    if (!lost) this.queue.discard("tracking", true);
    if (!measuring) this.queue.discard("milestone");
    if (!correction || this.correction?.key !== correction.key) {
      this.queue.discard("form", !measuring);
      this.correction = correction ? {key: correction.key, since: now, offered: false} : null;
    }
    if (lost && !wasLost) {
      this.queue.offer({key: "tracking", kind: "tracking", text: "Tracking paused. Reframe your body."});
    }
    const held = this.correction;
    if (measuring && correction && held && !held.offered && now - held.since >= VOICE_POLICY.formStableMs) {
      held.offered = true;
      this.queue.offer({key: `form-${correction.key}`, kind: "form", text: correction.text});
    }
    const reached = Math.floor(count / VOICE_POLICY.milestone) * VOICE_POLICY.milestone;
    if (measuring && reached > this.milestone) {
      this.milestone = reached;
      this.queue.offer({key: `milestone-${reached}`, kind: "milestone", text: `${reached} repetitions.`});
    }
    if (state === "ready" && count === 0 && this.previous !== "ready" && this.previous !== "active") {
      this.queue.offer({key: "ready", kind: "ready", text: "Ready to begin."});
    }
    this.previous = state;
    this.queue.tick();
  }
}

export function localVoices<T extends {localService: boolean}>(voices: T[]) {
  return voices.filter(voice => voice.localService);
}
