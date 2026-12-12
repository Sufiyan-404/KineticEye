import { useEffect, useRef, useState } from "react";
import pushup from "../demoData/stationary-pushup.json";
import squat from "../demoData/stationary-squat.json";
import { analyzeVideo, type Exercise } from "../lib/analysisApi";
import { DEMO_CACHE_LIMIT, DEMO_LABELS, DemoAttempt, demoResult, demoWorkout, readDemoFile, readDemoPackage,
  validateDemoClip, type DemoPackage, type DemoResult } from "../lib/demoMode";
import { askEye, type EyeAnswer } from "../lib/eyeApi";
import { buildEyeRequestContext } from "../lib/eyeContext";
import { exerciseName } from "../lib/workoutAnalytics";
import { EyeAnswerCard } from "./EyePanel";
import { ServiceHealth } from "./ServiceHealth";
import { WorkoutMetrics } from "./WorkoutMetrics";
import "./demoPanel.css";

const examples = {pushup, squat};

export function DemoPanel({onLive, onRecorded}: {onLive: () => void; onRecorded: () => void}) {
  const [mode, setMode] = useState<keyof typeof DEMO_LABELS>(() =>
    new URLSearchParams(window.location.search).get("view") === "cached" ? "cached" : "fresh");
  const [exercise, setExercise] = useState<Exercise>("pushup");
  const [clip, setClip] = useState<File | null>(null);
  const [playback, setPlayback] = useState("");
  const [playbackError, setPlaybackError] = useState(false);
  const [result, setResult] = useState<DemoResult | null>(null);
  const [report, setReport] = useState<EyeAnswer | null>(null);
  const [imported, setImported] = useState<DemoPackage | null | undefined>(undefined);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const job = useRef(new DemoAttempt());

  useEffect(() => {
    const attempts = job.current;
    return () => attempts.cancel();
  }, []);
  useEffect(() => {
    setPlaybackError(false);
    if (!clip) {
      setPlayback("");
      return;
    }
    const url = URL.createObjectURL(clip);
    setPlayback(url);
    return () => URL.revokeObjectURL(url);
  }, [clip]);

  const reset = () => {
    job.current.cancel();
    setResult(null);
    setReport(null);
    setProgress("");
    setError("");
    setNotice("");
  };
  const selectClip = (file: File | null) => {
    reset();
    setClip(null);
    if (!file) return;
    try {
      validateDemoClip(file);
      setClip(file);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not use this clip.");
    }
  };
  const selectMode = (next: keyof typeof DEMO_LABELS) => {
    reset();
    setMode(next);
  };
  const selectExercise = (next: Exercise) => {
    reset();
    setExercise(next);
    setImported(undefined);
  };
  const run = async () => {
    if (!clip || progress) return;
    reset();
    const attempt = job.current.start();
    setProgress("Preparing recorded analysis…");
    try {
      const response = await analyzeVideo(clip, attempt.signal, line => {
        if (job.current.active(attempt)) setProgress(line);
      }, exercise);
      if (job.current.active(attempt)) setResult(demoResult(exercise, "Authorized demonstration MP4", response));
    } catch (problem) {
      if (job.current.active(attempt)) {
        setError(problem instanceof Error ? problem.message : "Could not analyze this clip.");
      }
    } finally {
      if (job.current.finish(attempt)) setProgress("");
    }
  };
  const generateReport = async () => {
    if (!result || progress) return;
    const attempt = job.current.start();
    setProgress("Preparing rule-based report…");
    setError("");
    const timeout = window.setTimeout(() => attempt.abort(), 12_000);
    try {
      const context = buildEyeRequestContext(demoWorkout(result), []);
      const answer = await askEye({mode: "report", exercise, context, hostedConsent: false}, attempt.signal);
      if (!job.current.active(attempt)) return;
      if (answer.source !== "rule_based") throw new Error("Unexpected report source.");
      setReport(answer);
    } catch {
      if (job.current.finish(attempt)) {
        setError("The local rule-based report is unavailable. Check the backend and try again.");
        setProgress("");
      }
    } finally {
      clearTimeout(timeout);
      if (job.current.finish(attempt)) setProgress("");
    }
  };
  const importPackage = async (file: File) => {
    reset();
    setImported(null);
    const attempt = job.current.start();
    setProgress("Reading cached demonstration package…");
    try {
      const value = await readDemoFile(file);
      if (job.current.active(attempt)) {
        setExercise(value.exercise);
        setImported(value);
      }
    } catch (problem) {
      if (job.current.active(attempt)) setError(problem instanceof Error ? problem.message : "Could not open the package.");
    } finally {
      if (job.current.finish(attempt)) setProgress("");
    }
  };
  const exportPackage = () => {
    if (!result || !report) return;
    const data = readDemoPackage({...result, version: 1, provenance: "recorded-analysis", report});
    const json = (value: DemoPackage) => new Blob([JSON.stringify(value)], {type: "application/json"});
    let blob = json(data);
    if (blob.size > DEMO_CACHE_LIMIT && data.telemetry.angle_series) {
      const {angle_series: _series, ...compact} = data.telemetry;
      blob = json({...data, telemetry: compact});
      setNotice("Exported measured totals and report. The angle series exceeded the demo package size limit.");
    }
    if (blob.size > DEMO_CACHE_LIMIT) {
      setError("This result exceeds the demo package size limit. Try a shorter authorized clip.");
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `kineticeye-demo-${exercise}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  let cached: DemoPackage | null = null;
  let cacheError = false;
  if (mode === "cached") {
    try { cached = imported === undefined ? readDemoPackage(examples[exercise]) : imported; }
    catch { cacheError = true; }
  }
  const shown = mode === "cached" ? cached : result;

  return <section className="review-analysis demo-panel">
    <header className="app-title"><div><h1>Competition demo</h1>
      <span>Analyze a prerecorded clip or show a previously analyzed result.</span></div></header>
    <nav aria-label="Analysis options" className="demo-actions">
      <button type="button" className="review-back" onClick={onLive}>Live webcam</button>
      <button type="button" className="review-back" onClick={onRecorded}>Personal video upload</button>
    </nav>
    <div className="demo-actions" aria-label="Demonstration mode">
      <button type="button" className="review-back" aria-pressed={mode === "fresh"}
        onClick={() => selectMode("fresh")}>Prerecorded demonstration</button>
      <button type="button" className="review-back" aria-pressed={mode === "cached"}
        onClick={() => selectMode("cached")}>Cached demo results</button>
    </div>
    <p>Demo activity stays separate from personal workout history and uses rule-based coaching.</p>
    <label>Exercise <select value={exercise} onChange={event => selectExercise(event.target.value as Exercise)}>
      <option value="pushup">Push-up</option><option value="squat">Squat</option>
    </select></label>
    {mode === "fresh" ? <div className="demo-card">
      <p>Use a short side-view MP4 with consent. Fresh analysis sends the clip to the configured backend. Nothing is saved to personal history.</p>
      <label>Authorized MP4 <input type="file" accept=".mp4,video/mp4" onChange={event => {
        selectClip(event.target.files?.[0] ?? null);
      }} /></label>
      {playback && <figure><video src={playback} controls playsInline onError={() => setPlaybackError(true)} />
        <figcaption>Original clip playback.</figcaption></figure>}
      {playbackError && <p role="alert">Chrome could not play this clip. Try an H.264 MP4; the backend may support a different codec.</p>}
      <div className="demo-actions">
        <button type="button" className="review-primary" disabled={!clip || Boolean(progress)}
          onClick={() => void run()}>Analyze recording</button>
        <button type="button" className="review-back" onClick={() => selectMode("cached")}>Use cached results</button>
      </div>
      <ServiceHealth />
    </div> : <div className="demo-card">
      <p>Read-only display of saved measurements. Loading these results makes no analysis or coaching request.</p>
      <label>Open demonstration package (JSON) <input type="file" accept=".json,application/json"
        onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void importPackage(file);
        }} /></label>
      {imported !== undefined && <button type="button" className="review-back" onClick={() => {
        reset();
        setImported(undefined);
      }}>Show bundled stationary result</button>}
      {cacheError && <p role="alert">The bundled result is unavailable. Open a validated demonstration package or analyze a clip.</p>}
    </div>}
    {progress && <div role="status" className="review-notice">{progress}{" "}
      <button type="button" className="review-back" onClick={() => {
        job.current.cancel();
        setProgress("");
        setNotice("Cancelled. Personal workout history was not changed.");
      }}>Cancel</button></div>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert" className="review-error">{error}</p>}
    {shown && <section className="demo-card demo-result" aria-label={DEMO_LABELS[mode]}>
      <h2>{DEMO_LABELS[mode]}</h2>
      <p>{shown.sourceDescription} · {new Date(shown.analyzedAt).toLocaleString()} · {shown.telemetry.pose_engine} / {shown.telemetry.pose_device}</p>
      {mode === "cached" && <p>{imported ? "Imported package. Measurements and provenance are supplied by its author." :
        "Stationary synthetic fixture. This control contains no complete exercise repetitions."}</p>}
      <p><b>{shown.telemetry.completed_repetitions} completed {exerciseName[shown.exercise].toLowerCase()} reps</b>
        {" "}· Pose tracked in {shown.framesWithPose} of {shown.frames} analyzed frames</p>
      {!shown.framesWithPose && <p role="status">No pose was detected. Try a side-view clip with the full body visible.</p>}
      {shown.framesWithPose > 0 && shown.telemetry.tracking.coverage !== null && shown.telemetry.tracking.coverage < .6 &&
        <p>Tracking coverage was limited. Check the camera view and keep the required joints visible.</p>}
      <WorkoutMetrics workout={shown.telemetry} />
      {(shown.telemetry.measurement_limitations ?? []).map(text => <p key={text}>{text}</p>)}
      {mode === "fresh" && <div className="demo-actions">
        <button type="button" className="review-back" disabled={Boolean(progress)}
          onClick={() => void generateReport()}>Generate The Eye rule-based report</button>
        {report && <button type="button" className="review-back" onClick={exportPackage}>Export demo result (JSON)</button>}
      </div>}
      {cached && <EyeAnswerCard answer={cached.report} title="Cached rule-based report" />}
      {mode === "fresh" && report && <EyeAnswerCard answer={report} title="The Eye rule-based report" />}
    </section>}
  </section>;
}
