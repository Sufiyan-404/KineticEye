import { useEffect, useRef, useState } from "react";
import { LiveSpeech, localVoices, type VoiceChoices } from "../lib/liveSpeech";

const muted = {counts: false, feedback: false, encourage: false};

function initialChoices(key: string, enabled: boolean): VoiceChoices {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (saved) return {counts: saved.counts === true, feedback: saved.feedback === true, encourage: saved.encourage === true};
  } catch { /* Storage is optional. */ }
  return {...muted, counts: enabled, feedback: enabled};
}

export function useLiveVoice(initialEnabled: boolean, profile: string) {
  const storageKey = "kineticeye.liveVoice." + profile;
  const [settings, setSettings] = useState(() => initialChoices(storageKey, initialEnabled));
  const choices = useRef(settings);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [available, setAvailable] = useState(false);
  const [failed, setFailed] = useState(false);
  const [voiceId, setVoiceId] = useState("");
  const [rate, setRate] = useState(1);
  const voiceRef = useRef<SpeechSynthesisVoice | undefined>(undefined);
  const rateRef = useRef(1);
  const synthesis = useRef<SpeechSynthesis | undefined>(undefined);
  const cleanup = useRef<(() => void) | null>(null);
  const coach = useRef<LiveSpeech | null>(null);
  if (!coach.current) coach.current = new LiveSpeech({
    now: () => performance.now(),
    available: () => !!voiceRef.current,
    cancel: () => cleanup.current?.(),
    speak: (text, done) => {
      const engine = synthesis.current;
      if (!engine || !voiceRef.current) return false;
      try {
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.voice = voiceRef.current;
        utterance.lang = voiceRef.current.lang;
        utterance.rate = rateRef.current;
        // Some engines never signal completion. Release only our current utterance.
        const release = (cancel: boolean) => {
          clearTimeout(timer);
          utterance.onend = utterance.onerror = null;
          cleanup.current = null;
          if (cancel) engine.cancel();
        };
        const finish = (error: boolean) => {
          release(error);
          setFailed(error);
          done();
        };
        const timer = window.setTimeout(() => finish(true), 6500);
        cleanup.current = () => release(true);
        utterance.onend = () => finish(false);
        utterance.onerror = () => finish(true);
        engine.speak(utterance);
        return true;
      } catch {
        cleanup.current?.();
        setFailed(true);
        return false;
      }
    },
  });
  const queue = coach.current;

  useEffect(() => {
    const engine = window.speechSynthesis;
    if (!engine || typeof SpeechSynthesisUtterance !== "function") return;
    synthesis.current = engine;
    setAvailable(true);
    const update = () => {
      const next = localVoices(engine.getVoices()).filter(voice => /^en(-|_|$)/i.test(voice.lang));
      setVoices(next);
      voiceRef.current = next.find(voice => voice.voiceURI === voiceRef.current?.voiceURI) ?? next[0];
      setVoiceId(voiceRef.current?.voiceURI ?? "");
      if (!voiceRef.current) queue.clear();
    };
    update();
    const retries = [250, 1000, 3000].map(ms => window.setTimeout(() => {
      if (!voiceRef.current) update();
    }, ms));
    engine.addEventListener("voiceschanged", update);
    return () => {
      retries.forEach(timer => clearTimeout(timer));
      engine.removeEventListener("voiceschanged", update);
      queue.clear();
      synthesis.current = undefined;
    };
  }, [queue]);

  const change = (next: VoiceChoices) => {
    choices.current = next;
    setSettings(next);
    queue.clear();
    try { sessionStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Keep in memory. */ }
  };
  return {
    available, voices, settings, failed, voiceId, rate, queue,
    choices: () => choices.current,
    toggle: (name: keyof VoiceChoices) => change({...settings, [name]: !settings[name]}),
    mute: () => change(muted),
    test: () => {
      queue.clear();
      queue.offer({key: "test", kind: "test", text: "Voice test. One, two."});
    },
    selectVoice: (id: string) => {
      voiceRef.current = voices.find(voice => voice.voiceURI === id && voice.localService);
      setVoiceId(id);
      queue.clear();
    },
    selectRate: (value: number) => {
      rateRef.current = value;
      setRate(value);
    },
  };
}
