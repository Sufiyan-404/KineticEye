import { useEffect, useRef, useState } from "react";
import type { Exercise } from "../lib/analysisApi";
import { askEye, loadEyeStatus, type EyeAnswer } from "../lib/eyeApi";
import { buildEyeRequestContext, previousQuestions, trainingGoals, type Experience, type TrainingGoal } from "../lib/eyeContext";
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
    <small className="eye-source">{answer.source === "hosted_ai" ? "Hosted AI selected the guidance" : "Rule-based coaching"}</small>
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

export function EyePanel({records, loading, historyError, onHistory}: {
  records: WorkoutRecord[]; loading: boolean; historyError: boolean; onHistory: () => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [exercise, setExercise] = useState<Exercise>("pushup");
  const [experience, setExperience] = useState<Experience>("");
  const [goal, setGoal] = useState<TrainingGoal | "">("");
  const [hosted, setHosted] = useState(false);
  const [consent, setConsent] = useState(false);
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [report, setReport] = useState<EyeAnswer | null>(null);
  const [waiting, setWaiting] = useState<"chat" | "report" | null>(null);
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);

  const selected = selectedId === null ? records[0] : records.find(record => record.id === selectedId);
  useEffect(() => {
    const controller = new AbortController();
    loadEyeStatus(controller.signal).then(setHosted).catch(() => {});
    return () => {
      controller.abort();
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
        context: selected ? buildEyeRequestContext(selected, records, experience, goal) : undefined,
        hostedConsent: hosted && consent}, controller.signal);
      if (pending.current !== controller || controller.signal.aborted) return;
      if (mode === "report") setReport(answer);
      else if (text) {
        setMessages(previous => [...previous, {question: text, answer}].slice(-6));
        setDraft("");
      }
    } catch {
      if (pending.current === controller) setError(controller.signal.aborted
        ? "The request timed out. Try again or turn off hosted AI."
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
      {selected && <>
        <label>Experience<select value={experience} onChange={event => {
          setExperience(event.target.value as Experience);
          setReport(null);
        }} disabled={waiting !== null}><option value="">Optional</option>
          <option value="beginner">Beginner</option><option value="regular">Regular practice</option></select></label>
        <label>Training goal<select value={goal} onChange={event => {
          setGoal(event.target.value as TrainingGoal | "");
          setReport(null);
        }} disabled={waiting !== null}><option value="">Optional</option>
          {trainingGoals.map(value => <option key={value}>{value}</option>)}</select></label>
      </>}
      {loading && <p role="status">Loading workout history…</p>}
      {historyError && <p role="alert">Workout history is unavailable. General coaching is still available.</p>}
      {!loading && !historyError && !records.length && <p>No saved workouts yet. Ask a general exercise question.</p>}
      <p>{hosted ? "Rule-based coaching is the default." : "Rule-based coaching · Hosted AI is unavailable."}</p>
      {hosted && <label className="eye-consent">
        <input type="checkbox" checked={consent} onChange={event => {
          if (!event.target.checked) cancel();
          setConsent(event.target.checked);
        }} />
        Allow Groq to process my question, recent questions and the selected workout’s bounded measurements and comparable history.
      </label>}
      {hosted && <small>Keep names and contact details out of chat. No video, landmarks or profile identifiers are sent.</small>}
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
