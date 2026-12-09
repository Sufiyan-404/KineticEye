import { useEffect, useRef, useState } from "react";
import { getCoaching, type CoachingResult, type Experience } from "../lib/analysisApi";

export function CoachingPanel({token, hosted}: {token: string; hosted: boolean}) {
  const [experience, setExperience] = useState<Experience>("beginner");
  const [result, setResult] = useState<CoachingResult | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  async function request() {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setError("");
    setResult(null);
    setLoading(true);
    try {
      setResult(await getCoaching(token, experience, controller.signal));
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(cause instanceof Error ? cause.message : "Coaching is unavailable.");
      }
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  return <section className="review-form-guide">
    <aside>
      <h3>Workout coaching</h3>
      <label>Experience level{" "}
        <select value={experience} disabled={loading} onChange={event => {
          setExperience(event.target.value as Experience);
          setResult(null);
        }}>
          <option value="beginner">New to push-ups</option>
          <option value="regular">I train regularly</option>
        </select>
      </label>
      {hosted && <p>Requesting coaching may send workout counts, form flags and the level you choose to OpenAI.</p>}
      <button type="button" className="review-primary" onClick={request} disabled={loading}>
        {loading ? "Preparing coaching…" : "Get workout coaching"}
      </button>
      {error && <p role="alert">{error}</p>}
      {result && <div aria-live="polite">
        <strong>{result.source === "ai_assisted" ? "AI-prioritized coaching" : "Rule-based coaching"}</strong>
        <p>{result.summary}</p>
        <ul>{result.cues.map(cue => <li key={cue}>{cue}</li>)}</ul>
      </div>}
    </aside>
  </section>;
}
