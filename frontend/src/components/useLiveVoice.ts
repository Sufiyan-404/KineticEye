import { useEffect, useRef, useState } from "react";
import { LiveSpeech, localVoices } from "../lib/liveSpeech";

export function useLiveVoice(initialEnabled = false) {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [available, setAvailable] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [voiceId, setVoiceId] = useState("");
  const [rate, setRate] = useState(1);
  const enabledRef = useRef(false);
  const requested = useRef(initialEnabled);
  const voiceRef = useRef<SpeechSynthesisVoice | undefined>(undefined);
  const rateRef = useRef(1);
  const synthesis = useRef<SpeechSynthesis | undefined>(undefined);
  const coach = useRef<LiveSpeech | null>(null);
  if (!coach.current) coach.current = new LiveSpeech({
    now: () => performance.now(),
    available: () => enabledRef.current && !!voiceRef.current,
    cancel: () => synthesis.current?.cancel(),
    speak: (text, done) => {
      const engine = synthesis.current;
      if (!engine || !voiceRef.current || engine.speaking || engine.pending) return false;
      try {
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.voice = voiceRef.current;
        utterance.lang = voiceRef.current.lang;
        utterance.rate = rateRef.current;
        utterance.onend = done;
        utterance.onerror = done;
        engine.speak(utterance);
        return true;
      } catch {
        return false;
      }
    },
  });
  const queue = coach.current;

  useEffect(() => {
    if (!("speechSynthesis" in window) || typeof SpeechSynthesisUtterance !== "function") return;
    const engine = window.speechSynthesis;
    synthesis.current = engine;
    setAvailable(true);
    const update = () => {
      const next = localVoices(engine.getVoices());
      setVoices(next);
      voiceRef.current = next.find(voice => voice.voiceURI === voiceRef.current?.voiceURI) ??
        next.find(voice => voice.lang.toLowerCase().startsWith("en")) ?? next[0];
      setVoiceId(voiceRef.current?.voiceURI ?? "");
      enabledRef.current = requested.current && !!voiceRef.current;
      setEnabled(enabledRef.current);
      if (!enabledRef.current) queue.clear();
    };
    update();
    engine.addEventListener("voiceschanged", update);
    return () => {
      engine.removeEventListener("voiceschanged", update);
      queue.clear();
      synthesis.current = undefined;
    };
  }, [queue]);

  return {
    available, voices, enabled, voiceId, rate, queue,
    toggle: (next: boolean) => {
      requested.current = next;
      enabledRef.current = next && !!voiceRef.current;
      setEnabled(enabledRef.current);
      if (!enabledRef.current) queue.clear();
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
