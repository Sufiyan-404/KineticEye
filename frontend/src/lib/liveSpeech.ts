export type CueKind = "ready" | "milestone" | "form" | "tracking" | "finish" | "count" | "test";
export type Cue = {key: string; kind: CueKind; text: string};
export type VoiceChoices = {counts: boolean; feedback: boolean; encourage: boolean};
export const VOICE_POLICY = {
  gapMs: 1600,
  countLifetimeMs: 2200,
  maxCounts: 3,
  guidanceWaitMs: 1200,
  expiresMs: 3500,
  repeatMs: 12000,
  formStableMs: 850,
  milestone: 5,
  cooldownMs: {ready: 10000, milestone: 3200, form: 10000, tracking: 10000, finish: 0, count: 0, test: 0},
} as const;
const priority = {ready: 1, milestone: 2, form: 3, tracking: 4, count: 5, finish: 6, test: 6};

type SpeechTransport = {
  available: () => boolean;
  speak: (text: string, done: () => void) => boolean;
  cancel: () => void;
  now: () => number;
};

type Pending = {cue: Cue; expires: number};

export class LiveSpeech {
  private pending: Pending | null = null;
  private counts: Pending[] = [];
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
    if (!this.transport.available() || !this.allowed(cue, now)) return false;
    if (cue.kind === "count") {
      if (this.counts.some(item => item.cue.key === cue.key)) return false;
      this.counts.push({cue, expires: now + VOICE_POLICY.countLifetimeMs});
      if (this.counts.length > VOICE_POLICY.maxCounts) this.counts.shift();
    } else {
      const current = this.pending;
      if (current && current.expires > now && priority[cue.kind] < priority[current.cue.kind]) return false;
      this.pending = {cue, expires: now + VOICE_POLICY.expiresMs};
    }
    this.tick();
    return true;
  }

  discard(kind: CueKind, interrupt = false) {
    if (kind === "count") this.counts.length = 0;
    if (this.pending?.cue.kind === kind) this.pending = null;
    if (interrupt && this.playing === kind) {
      this.playing = null;
      this.generation++;
      this.transport.cancel();
    }
  }

  tick() {
    if (this.playing) return;
    const now = this.transport.now();
    while (this.counts.length && this.counts[0].expires <= now) this.counts.shift();
    if (this.pending && (this.pending.expires <= now || !this.allowed(this.pending.cue, now))) {
      this.pending = null;
    }
    // Numbers have their own short queue. Only the current guidance may wait behind them.
    const guidance = this.pending;
    const due = guidance && (guidance.cue.kind === "form" || guidance.cue.kind === "tracking")
      && guidance.expires - now <= VOICE_POLICY.expiresMs - VOICE_POLICY.guidanceWaitMs && now - this.last >= VOICE_POLICY.gapMs;
    const cue = due ? guidance.cue : this.counts[0]?.cue ?? guidance?.cue;
    if (!cue || !this.transport.available()) return;
    if (cue.kind !== "count" && now - this.last < VOICE_POLICY.gapMs) return;
    if (cue.kind === "count") this.counts.shift();
    else this.pending = null;
    this.playing = cue.kind;
    const generation = ++this.generation;
    const spoken = this.transport.speak(cue.text, () => {
      if (generation !== this.generation) return;
      this.playing = null;
      this.tick();
    });
    if (!spoken) {
      this.playing = null;
      return;
    }
    if (cue.kind !== "count") this.last = now;
    this.lastByKind.set(cue.kind, now);
    for (const [key, time] of this.lastByKey) {
      if (now - time >= VOICE_POLICY.repeatMs) this.lastByKey.delete(key);
    }
    this.lastByKey.set(cue.key, now);
  }

  clear() {
    const ownsSpeech = this.playing;
    this.playing = null;
    this.pending = null;
    this.counts.length = 0;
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
  private highest = 0;
  private correction: {key: string; since: number; offered: boolean} | null = null;
  private choices: () => VoiceChoices;

  constructor(queue: LiveSpeech, choices = () => ({counts: false, feedback: true, encourage: true})) {
    this.queue = queue;
    this.choices = choices;
  }

  observe(state: string, count: number, correction: {key: string; text: string} | null, now: number) {
    const {counts, feedback, encourage} = this.choices();
    const lost = ["lost", "tracking", "framing", "side", "ambiguous"].includes(state);
    const measuring = state === "ready" || state === "active";
    if (state !== "ready") this.queue.discard("ready", true);
    if (!lost) this.queue.discard("tracking", true);
    if (!measuring) this.queue.discard("milestone");

    // Only the server's monotonic total can trigger a number. Never reconstruct missed reps.
    if (Number.isSafeInteger(count) && count > this.highest) {
      this.highest = count;
      if (counts) this.queue.offer({kind: "count", key: "rep-" + count, text: String(count)});
      if (encourage && measuring && count % VOICE_POLICY.milestone === 0) {
        this.queue.offer({key: "milestone-" + count, kind: "milestone",
          text: "Good work."});
      }
    }
    if (feedback && lost && state !== this.previous) {
      this.queue.offer({key: "tracking", kind: "tracking",
        text: state === "side" ? "Turn side-on to the camera." : "Tracking paused. Reframe your body."});
    }
    const cue = !feedback ? null : state === "shallow" ?
      {key: "shallow", text: "Return to standing. Try a comfortable depth."} : measuring ? correction : null;
    if (this.correction?.key !== cue?.key) {
      this.queue.discard("form", !measuring);
      this.correction = cue ? {key: cue.key, since: now, offered: false} : null;
    }
    const held = this.correction;
    if (cue && held && !held.offered && now - held.since >= VOICE_POLICY.formStableMs) {
      held.offered = this.queue.offer({key: "form-" + cue.key, kind: "form", text: cue.text});
    }
    if (feedback && state === "ready" && count === 0 && this.previous !== "ready" && this.previous !== "active") {
      this.queue.offer({key: "ready", kind: "ready", text: "Ready to begin."});
    }
    this.previous = state;
    this.queue.tick();
  }
}

export function localVoices<T extends {localService: boolean}>(voices: T[]) {
  return voices.filter(voice => voice.localService);
}
