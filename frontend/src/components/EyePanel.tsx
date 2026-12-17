import { useEffect, useRef, useState } from "react";
import type { Exercise } from "../lib/analysisApi";
import { askEye, loadEyeProvider, type EyeAnswer } from "../lib/eyeApi";
import { buildEyeRequestContext, eyePreferences, previousQuestions } from "../lib/eyeContext";
import { geminiStatus, hasHostedConsent, type EyeProvider } from "../lib/eyeResponse";
import type { ProfilePreferences } from "../lib/localProfile";
import { exerciseName } from "../lib/workoutAnalytics";
import type { WorkoutRecord } from "../lib/workoutHistory";
import { WorkoutMetrics } from "./WorkoutMetrics";
import "./eyePanel.css";

const questions = ["How was my last workout?", "Why was my workout not counted?", "Compare my recent workouts.",
  "What should I focus on next?", "How can I improve my push-ups?", "How can I improve my squat technique?"];
type Message = {question: string; answer: EyeAnswer};

export function EyeAnswerCard({answer, title}: {answer: EyeAnswer; title?: string}) {
  const sections = [
    {name: "What went well", items: answer.positives},
    {name: "Measured observations", items: answer.observations},
    {name: "Practical guidance", items: answer.recommendations},
    {name: "Measurement limits", items: answer.limitations},
  ];
  return <article className="eye-answer">
    {title && <h3>{title}</h3>}
    <small className="eye-source">{answer.source === "hosted_ai"
      ? answer.provider === "gemini" ? "Gemini-assisted coaching" : "Hosted AI selected the guidance"
      : "Rule-based coaching"}</small>
    {answer.hostedStatus === "quota_exhausted" && <p>Hosted quota exhausted. Showing rule-based guidance.</p>}
    {answer.hostedStatus === "unavailable" && <p>Hosted provider unavailable. Showing rule-based guidance.</p>}
    {answer.hostedStatus === "consent_required" && <p>Consent is required for the current hosted provider.</p>}
    {answer.hostedStatus === "busy" && <p>Hosted provider busy. Showing rule-based guidance.</p>}
    <p>{answer.summary}</p>
    {sections.map(section => section.items.length > 0 && <div key={section.name}>
      <h4>{section.name}</h4><ul>{section.items.map((item, index) => <li key={index}>{item}</li>)}</ul>
    </div>)}
    {answer.comparison && <p>{answer.comparison}</p>}
    {answer.nextFocus && <p><b>Next focus</b> · {answer.nextFocus}</p>}
    {answer.references.length > 0 && <details><summary>Knowledge references</summary>
      <ul>{answer.references.map(entry => <li key={entry.id}><b>{entry.topic}</b> · <code>{entry.id}</code>
        <ul>{entry.sources.map(source => <li key={source.title}>{source.url
          ? <a href={source.url} target="_blank" rel="noreferrer">{source.title}</a> : source.title}</li>)}</ul>
      </li>)}</ul>
    </details>}
  </article>;
}

export function EyePanel({records, loading, historyError, onHistory, preferences, profile}: {
  records: WorkoutRecord[]; loading: boolean; historyError: boolean; onHistory: () => void; preferences: ProfilePreferences; profile: string;
}) {
  const [provider, setProvider] = useState<EyeProvider | null | undefined>(undefined);
  const [reason, setReason] = useState<string>();
  const [revision, refresh] = useState(0);
  const [consentChoice, setConsent] = useState<{profile: string; provider: EyeProvider} | null>(null);
  const consent = hasHostedConsent(consentChoice, profile, provider);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [exercise, setExercise] = useState<Exercise>("pushup");
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [report, setReport] = useState<EyeAnswer | null>(null);
  const [waiting, setWaiting] = useState<"chat" | "report" | null>(null);
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);

  const selected = selectedId === null ? records[0] : records.find(record => record.id === selectedId);
  useEffect(() => {
    const controller = new AbortController();
    void loadEyeProvider(controller.signal)
      .catch(() => ({provider: null, reason: "unreachable"}))
      .then(value => {
        if (controller.signal.aborted) return;
        setProvider(value.provider);
        setReason(value.reason);
        setConsent(current => current?.provider === value.provider ? current : null);
      });
    return () => controller.abort();
  }, [revision]);
  useEffect(() => {
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, []);
  const cancel = () => {
    pending.current?.abort();
    pending.current = null;
    setWaiting(null);
  };
  const clearChat = () => {
    cancel();
    setDraft("");
    setMessages([]);
    setError("");
  };
  useEffect(() => {
    if (selectedId && !selected) {
      clearChat();
      setSelectedId("");
      setReport(null);
    }
  }, [selectedId, selected]);

  const send = async (mode: "chat" | "report", question?: string) => {
    if (pending.current || (mode === "report" && !selected) || (mode === "chat" && !question?.trim())) return;
    const controller = new AbortController();
    pending.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 18_000);
    setWaiting(mode);
    setError("");
    const text = question?.trim().slice(0, 360);
    try {
      const answer = await askEye({mode, exercise: selected?.telemetry.exercise ?? exercise,
        question: text, previous: mode === "chat" ? previousQuestions(messages) : [],
        context: selected ? buildEyeRequestContext(selected, records) : undefined,
        preferences: eyePreferences(preferences), hostedConsent: !!provider && consent,
        hostedProvider: provider ?? undefined}, controller.signal);
      if (pending.current !== controller || controller.signal.aborted) return;
      if (provider && consent) refresh(value => value + 1);
      if (mode === "report") setReport(answer);
      else if (text) {
        setMessages(previous => [...previous, {question: text, answer}].slice(-6));
        setDraft("");
      }
    } catch {
      if (pending.current === controller) setError(controller.signal.aborted
        ? "The request timed out. Try again."
        : "The Eye could not complete the request. Your workout measurements are still available.");
    } finally {
      clearTimeout(timeout);
      if (pending.current === controller) {
        pending.current = null;
        setWaiting(null);
      }
    }
  };

  return <div className="eye-page eye-coach">
    <header className="app-title"><div><h1>The Eye</h1>
      <span>Coaching from measured workouts and curated exercise guidance.</span></div>
      <button type="button" className="review-back" onClick={onHistory}>Workout history</button>
    </header>
    <section className="eye-controls" aria-label="Coaching context">
      <label>Workout<select value={selected?.id ?? ""} onChange={event => {
        clearChat();
        setSelectedId(event.target.value);
        setReport(null);
      }}>
        <option value="">General coaching</option>
        {records.map(record => <option key={record.id} value={record.id}>{exerciseName[record.telemetry.exercise]} · {
          new Date(record.completedAt).toLocaleString()} · {record.source}{record.status === "partial" ? " · Partial" : ""}</option>)}
      </select></label>
      {!selected && <label>Exercise<select value={exercise} onChange={event => {
        clearChat();
        setExercise(event.target.value as Exercise);
      }}><option value="pushup">Push-up</option><option value="squat">Squat</option></select></label>}
      {(preferences.experience || preferences.goals.length > 0 || preferences.minutes !== null) &&
        <p>Using your saved training preferences.</p>}
      {loading && <p role="status">Loading workout history…</p>}
      {historyError && <p role="alert">Workout history is unavailable. General coaching is still available.</p>}
      {!loading && !historyError && !records.length && <p>No saved workouts yet. Ask a general exercise question.</p>}
      <p>{provider === undefined ? "Rule-based coaching · Checking hosted provider."
        : !provider ? "Rule-based coaching"
        : consent ? `${provider === "gemini" ? "Gemini" : "Groq"} enabled for this visit. Each answer shows its source.`
        : "Rule-based coaching · Hosted consent not granted."}</p>
      <div className="eye-consent">
        {provider !== "gemini" && <label><input type="checkbox" disabled /> Gemini-assisted coaching</label>}
        {provider !== undefined && <small>{geminiStatus(provider, reason)}</small>}
      </div>
      {provider && <div className="eye-consent">
        <label><input type="checkbox" checked={consent} onChange={event => {
          if (!event.target.checked) cancel();
          setConsent(event.target.checked ? {profile, provider} : null);
        }} /> Allow {provider === "gemini" ? "Google Gemini" : "Groq"} to select guidance on my next coaching actions</label>
        <small>The provider receives exercise and form categories, tracking limitations and selected training preferences.
          Questions, footage and exact measurements stay out of hosted requests. Workout summaries can still be sensitive.</small>
        {provider === "gemini" && <small>Google's unpaid-services terms may allow submitted content and responses to
          improve products and be reviewed by humans, subject to region and applicable terms.
          {" "}<a href="https://ai.google.dev/gemini-api/terms" target="_blank" rel="noreferrer">Google data-use terms</a>
        </small>}
      </div>}
      <small>Keep names and contact details out of chat.</small>
    </section>
    {waiting && <p role="status">Preparing {waiting === "report" ? "your report" : "a reply"}…{" "}
      <button type="button" className="review-back" onClick={cancel}>Cancel</button></p>}
    {error && <p role="alert" className="review-error">{error}</p>}
    <div className="eye-columns">
      <section aria-label="Post-workout report">
        <h2>Workout report</h2>
        {selected ? <>
          <p>{selected.telemetry.completed_repetitions} measured reps · {exerciseName[selected.telemetry.exercise]} · {selected.status}</p>
          <details><summary>Measured workout record</summary><WorkoutMetrics workout={selected.telemetry} /></details>
          <button type="button" className="review-back" disabled={waiting !== null} onClick={() => void send("report")}>Generate report</button>
          {report && <EyeAnswerCard answer={report} />}
        </> : <p>Select a saved workout to generate a report.</p>}
      </section>
      <section aria-label="Ask My Coach">
        <div className="eye-chat-heading"><h2>Ask My Coach</h2>
          <button type="button" className="review-back" onClick={clearChat}>Clear chat</button></div>
        <div className="eye-example-questions">{questions.map(question => <button type="button" className="review-back"
          key={question} disabled={waiting !== null} onClick={() => void send("chat", question)}>{question}</button>)}</div>
        <div aria-live="polite">{messages.map((message, index) =>
          <EyeAnswerCard key={index} title={message.question} answer={message.answer} />)}</div>
        <form onSubmit={event => { event.preventDefault(); void send("chat", draft); }}>
          <label>Your question<textarea rows={3} maxLength={360} value={draft}
            placeholder="Ask about technique, measured results or tracking."
            onChange={event => setDraft(event.target.value)} /></label>
          <button type="submit" className="review-back" disabled={!draft.trim() || waiting !== null}>Ask The Eye</button>
        </form>
      </section>
    </div>
  </div>;
}
