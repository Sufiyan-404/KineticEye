import { depthOutcome } from "../lib/measurementQuality";
import { CoachingPanel } from "./CoachingPanel";
import { useEffect, useRef, useState } from "react";
import { analyzeVideo, type AnalysisResult, type PoseEngineId, type Exercise } from "../lib/analysisApi";

import { PoseEngineSelector, poseEngineLabel } from "./PoseEngineSelector";
import { ExerciseSelector, exerciseDetails } from "./ExerciseSelector";
import { newWorkoutSession, type SaveWorkout, type WorkoutSession } from "../lib/workoutHistory";
import { WorkoutSaveStatus } from "./WorkoutSaveStatus";
import { useWorkoutSave } from "./useWorkoutHistory";
import { WorkoutMetrics } from "./WorkoutMetrics";

type FormFeedback = NonNullable<AnalysisResult["form_feedback"]>;
type Rep = FormFeedback["repetitions"][number];

// Classifies only explicitly reported rule results; it does not infer medical or fitness accuracy.
function hasRuleWarning(message: string): boolean {
  return /outside (?:the )?configured range|deviation detected|target not reached|did not meet|no complete .* cycle/i.test(message) &&
    !/no persistent deviation detected/i.test(message);
}

function repWarnings(rep: Rep): string[] {
  return depthOutcome(rep.depth_status, rep.minimum_elbow_angle) === "missed" ? [rep.depth_status] : [];
}

function repCalibrationObservations(rep: Rep): string[] {
  return rep.observations.filter(hasRuleWarning);
}

function issueKey(message: string): string {
  if (/shoulder/i.test(message)) return "shoulder";
  if (/body alignment|hip alignment|torso/i.test(message)) return "alignment";
  if (/depth|elbow angle/i.test(message)) return "depth";
  if (/no complete .* cycle/i.test(message)) return "cycle";
  return "other";
}

const TITLES: Record<string, string> = {
  shoulder: "Shoulder positioning",
  alignment: "Body alignment",
  depth: "Push-up depth",
  cycle: "Movement cycle",
  other: "Other observations",
};

function ResultFeedback({ feedback }: { feedback: FormFeedback }) {
  const reps = feedback.repetitions;
  const categoryWarnings = new Map<string, { messages: string[]; repNumbers: number[] }>();
  const addWarning = (message: string, repNumber?: number) => {
    const key = issueKey(message);
    const existing = categoryWarnings.get(key) ?? { messages: [], repNumbers: [] };
    if (repNumber === undefined && !existing.messages.includes(message)) existing.messages.push(message);
    if (repNumber !== undefined && !existing.repNumbers.includes(repNumber)) existing.repNumbers.push(repNumber);
    categoryWarnings.set(key, existing);
  };

  feedback.summary.filter(hasRuleWarning).forEach((message) => addWarning(message));
  reps.forEach((rep) => [...repWarnings(rep), ...repCalibrationObservations(rep)].forEach((message) => addWarning(message, rep.repetition_number)));
  const issues = [...categoryWarnings.entries()];
  const depthIssues = issues.filter(([key]) => key === "depth" || key === "cycle");
  const calibrationObservations = issues.filter(([key]) => key !== "depth" && key !== "cycle");
  const positiveSummary = feedback.summary.filter((message) => !hasRuleWarning(message));
  const uncategorizedRecommendations = feedback.recommendations.filter(
    (recommendation) => !issues.some(([key]) => issueKey(recommendation) === key),
  );

  return (
    <div className="review-feedback">
      <style>{`
        .review-feedback .review-issue-section { margin-top: 1.6rem; }
        .review-feedback .review-issue-stack { display: grid; gap: 12px; margin-top: 14px; }
        .review-feedback .review-issue-box { padding: 18px 20px; background: rgba(130, 30, 45, .13); border: 1px solid rgba(248, 95, 107, .58); border-radius: 14px; color: #f6e4e6; }
        .review-feedback .review-issue-head { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; margin-bottom: 10px; color: #ff969d; font-weight: 700; }
        .review-feedback .review-issue-box p { margin: 6px 0; line-height: 1.6; }
        .review-feedback .review-issue-box.is-calibration { background: rgba(137,104,42,.10); border-color: rgba(230,180,90,.55); color: #f2eadb; }
        .review-feedback .review-issue-box.is-calibration .review-issue-head { color: #f2c77e; }
        .review-feedback .review-issue-box.is-calibration .review-affected { color: #e6cfa7; }
        .review-feedback .review-issue-box.is-calibration .review-action { border-top-color: rgba(230,180,90,.24); }
        .review-feedback .review-issue-box.is-calibration .review-action strong { color: #f2c77e; }
        .review-feedback .review-issue-box .review-affected { color: #f4b5ba; font-size: .88rem; }
        .review-feedback .review-issue-box .review-action { border-top: 1px solid rgba(248, 95, 107, .25); margin-top: 12px; padding-top: 12px; }
        .review-feedback .review-issue-box .review-action strong { display: block; font-size: .8rem; letter-spacing: .06em; text-transform: uppercase; color: #ff9da4; margin-bottom: 5px; }
        .review-feedback .review-positive-box { padding: 15px 18px; border: 1px solid rgba(64, 227, 178, .35); border-radius: 12px; background: rgba(28, 95, 76, .09); margin-top: 10px; }
        .review-feedback .review-positive-box p { margin: 5px 0; line-height: 1.5; }
        .review-feedback .review-reps.review-reps-compact { display: grid; grid-template-columns: repeat(auto-fit,minmax(145px,1fr)); gap: 12px; margin-top: 14px; }
        .review-feedback .review-reps.review-reps-compact .review-rep-card { border: 1px solid rgba(64,227,178,.38); border-radius: 13px; padding: 0; background: rgba(15, 37, 31, .42); min-width: 0; }
        .review-feedback .review-reps.review-reps-compact .review-rep-card.is-warning { border-color: rgba(248,95,107,.65); background: rgba(130,30,45,.13); }
        .review-feedback .review-rep-card summary { display: flex; flex-direction: column; gap: 9px; padding: 16px 14px; cursor: pointer; list-style: none; }
        .review-feedback .review-rep-card summary::-webkit-details-marker { display:none; }
        .review-feedback .review-rep-card summary:focus-visible { outline: 2px solid #47e8b5; outline-offset: 2px; border-radius: 12px; }
        .review-feedback .review-rep-card .review-rep-title { font-weight: 700; color: #f1f7f6; }
        .review-feedback .review-rep-card .review-rep-indicator { color: #48e7bb; font-size: .83rem; font-weight: 600; }
        .review-feedback .review-reps.review-reps-compact .review-rep-card.is-neutral { border-color: #62756e; background: #172422; }
        .review-feedback .review-rep-card.is-neutral .review-rep-indicator { color: #c5d6d0; }
        .review-feedback .review-rep-card.is-warning .review-rep-indicator { color: #ff969d; }
        .review-feedback .review-rep-card .review-rep-angle { font-size: .86rem; color: #a2b2b1; }
        .review-feedback .review-rep-card .review-calibration-flag { font-size: .78rem; color: #e7c58c; }
        .review-feedback .review-rep-details { padding: 0 14px 14px; border-top: 1px solid rgba(155,175,173,.18); font-size: .84rem; line-height: 1.55; }
        .review-feedback .review-rep-details p { margin: 10px 0 0; }
        .review-feedback .review-rep-details .is-warning-text { color: #ffb6ba; }
        .review-feedback .review-rep-helper { color: #9aaead; font-size: .86rem; margin: 4px 0 14px; }
      `}</style>

      <h2>Exercise-form observations</h2>
      {positiveSummary.map((message, index) => (
        <div key={index} className="review-notice"><p>{message}</p></div>
      ))}

      {reps.length > 0 && (
        <>
          <h3>Repetitions 1–{reps.length}</h3>
          <p className="review-rep-helper">Each count needs a supported start, descent and return. Depth is a separate rule applied before rounding. Amber observations use provisional angle ranges. A depth pass alone cannot establish good form.</p>
          <div className="review-reps review-reps-compact">
            {reps.map((rep) => {
              const depth = depthOutcome(rep.depth_status, rep.minimum_elbow_angle);
              const calibrationNotes = repCalibrationObservations(rep);
              return (
                <details key={rep.repetition_number} className={`review-rep-card${depth === "missed" ? " is-warning" : depth === "unknown" ? " is-neutral" : ""}`}>
                  <summary>
                    <span className="review-rep-title">Rep {rep.repetition_number}</span>
                    <span className="review-rep-indicator">{depth === "unknown" ? "Depth unavailable" : depth === "missed" ? "⚠ Depth criterion missed" : "✓ Depth criterion met"}</span>
                    {calibrationNotes.length > 0 && <span className="review-calibration-flag">◇ Angle range for calibration</span>}
                    <span className="review-rep-angle">Min elbow: {rep.minimum_elbow_angle == null ? "Unavailable" : `${rep.minimum_elbow_angle.toFixed(2)}°`}</span>
                  </summary>
                  <div className="review-rep-details">
                    <p>Frames {rep.start_frame}–{rep.end_frame}</p>
                    <p className={hasRuleWarning(rep.depth_status) ? "is-warning-text" : ""}>{rep.depth_status}</p>
                    {rep.observations.map((message, index) => <p key={index}>{message}{hasRuleWarning(message) ? " (prototype range; not a verified form error)" : ""}</p>)}
                  </div>
                </details>
              );
            })}
          </div>
        </>
      )}

      <div className="review-issue-section">
        <h3>Feedback &amp; improvement suggestions</h3>
        {depthIssues.length === 0 && calibrationObservations.length === 0 && <p>No specific issues were flagged under the current rules.</p>}
        {depthIssues.length > 0 && <div className="review-issue-stack">
          {depthIssues.map(([key, issue]) => {
            const recommendations = feedback.recommendations.filter((message) => issueKey(message) === key);
            const affected = [...issue.repNumbers].sort((a, b) => a - b);
            return <section key={key} className="review-issue-box" aria-label={`${TITLES[key]} criterion warning`}>
              <div className="review-issue-head"><span aria-hidden="true">⚠</span><span>{TITLES[key]} — configured criterion not met</span></div>
              {issue.messages.map((message, index) => <p key={index}>{message}</p>)}
              {affected.length > 0 && <p className="review-affected">Affected repetitions: {affected.map(n => `Rep ${n}`).join(", ")}.</p>}
              {recommendations.map((message, index) => <div className="review-action" key={index}><strong>Suggested improvement</strong><p>{message}</p></div>)}
            </section>;
          })}
        </div>}
        {calibrationObservations.length > 0 && <>
          <p className="review-rep-helper">The following angle-range observations need calibration on more recordings. They are not confirmed exercise-form errors.</p>
          <div className="review-issue-stack">
            {calibrationObservations.map(([key, issue]) => {
              const recommendations = feedback.recommendations.filter((message) => issueKey(message) === key);
              const affected = [...issue.repNumbers].sort((a, b) => a - b);
              return <section key={key} className="review-issue-box is-calibration" aria-label={`${TITLES[key]} calibration observation`}>
                <div className="review-issue-head"><span aria-hidden="true">◇</span><span>{TITLES[key]} — calibration observation</span></div>
                {issue.messages.map((message, index) => <p key={index}>{message}</p>)}
                {affected.length > 0 && <p className="review-affected">Observed in {affected.length} of {reps.length} counted repetitions. This does not establish incorrect form.</p>}
                {recommendations.map((message, index) => <div className="review-action" key={index}><strong>Optional technique cue</strong><p>{message}</p></div>)}
              </section>;
            })}
          </div>
        </>}
        {uncategorizedRecommendations.map((message, index) => (
          <div key={index} className="review-issue-box is-calibration" style={{ marginTop: 12 }}><div className="review-issue-head">Additional suggestion</div><p>{message}</p></div>
        ))}
      </div>
      {feedback.calibration_note && <p className="review-status">{feedback.calibration_note}</p>}
    </div>
  );
}

export function VideoAnalysisPanel({ onBack, exercise, onExercise, saveWorkout }: {
  saveWorkout: SaveWorkout; onBack: () => void; exercise: Exercise; onExercise: (exercise: Exercise) => void;
}) {
  const details = exerciseDetails[exercise];
  const [engine, setEngine] = useState<PoseEngineId>("mediapipe");
  const [file, setFile] = useState<File | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState("");
  const saving = useWorkoutSave(saveWorkout);
  const session = useRef<WorkoutSession | null>(null);
  const [unsaved, setUnsaved] = useState("");
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => {
    const controller = abort.current;
    abort.current = null;
    session.current?.end("cancelled");
    controller?.abort();
  }, []);

  const upload = async () => {
    if (!file || abort.current) return;
    setError(""); setResult(null); setLoading(true);
    setUnsaved("");
    saving.clear();
    setProgress("Preparing upload…");
    const controller = new AbortController();
    abort.current = controller;
    const attempt = newWorkoutSession(exercise, "recorded");
    session.current = attempt;
    attempt.start();
    try {
      const completed = await analyzeVideo(file, controller.signal, setProgress, exercise, engine);
      if (abort.current !== controller || controller.signal.aborted) return;
      if (completed.form_feedback?.workout?.exercise !== exercise) {
        throw new Error("Could not verify the exercise. Restart both apps on the same version and analyze the video again.");
      }
      setResult(completed);
      const record = attempt.finishUpload(completed, controller.signal);
      if (record) void saving.submit(record);
      else setUnsaved("This result did not include compatible workout telemetry. Session unsaved.");
    } catch (e) {
      attempt.end(controller.signal.aborted ? "cancelled" : "failed");
      if (abort.current === controller) {
        if (controller.signal.aborted) setUnsaved("Upload cancelled. Session unsaved.");
        else setError(e instanceof Error ? e.message : "Analysis failed");
      }
    } finally {
      if (abort.current === controller) {
        abort.current = null;
        setLoading(false);
      }
    }
  };

  const choose = (f?: File) => {
    setResult(null); setError(""); setUnsaved(""); saving.clear();
    if (!f) {
      if (fileInput.current) fileInput.current.value = "";
      setFile(null);
      return;
    }
    if (!f.name.toLowerCase().endsWith(".mp4")) { setError("Please select an MP4 recording."); setFile(null); return; }
    if (f.size > 100 * 1024 * 1024) { setError("The video must be no more than 100 MB."); setFile(null); return; }
    setFile(f);
  };

  return (
    <section className="review-analysis">
      <header className="review-heading"><button type="button" onClick={onBack} className="review-back">← Dashboard</button><span>RECORDED VIDEO · REAL BACKEND</span></header>
      <p className="section-index">KINETICEYE / POSE ANALYSIS</p>
      <h1>Analyze your <em>movement.</em></h1>
      <p className="review-subtitle">Upload a side-view MP4 video. KineticEye sends it to the FastAPI pose-analysis pipeline and returns measured results, not mock counts.</p>
      <style>{`
        .review-analysis .review-form-guide {display:grid;grid-template-columns:minmax(0,1.15fr) minmax(240px,.85fr);gap:15px;margin:22px 0 25px;max-width:1080px}
        .review-analysis .review-form-image {position:relative;min-height:200px;overflow:hidden;border-radius:17px;border:1px solid rgba(90,226,175,.35);background:#0b1915}
        .review-analysis .review-form-image img {width:100%;height:100%;object-fit:cover;object-position:center 58%;position:absolute;inset:0}
        .review-analysis .review-form-image:after {content:"";position:absolute;inset:0;background:linear-gradient(0deg,rgba(3,12,9,.93),transparent 68%)}
        .review-analysis .review-form-image span {position:absolute;bottom:17px;left:20px;right:20px;color:#d5fff0;font-weight:700;z-index:1}
        .review-analysis .review-form-guide aside {background:#11261c;border:1px solid #285440;border-radius:17px;padding:18px 21px;color:#c6dfd1;line-height:1.6}
        .review-analysis .review-form-guide aside strong {display:block;color:#67e8b7;margin-bottom:7px}
        .review-analysis .review-form-guide aside p {margin:0 0 8px}
        @media(max-width:700px){.review-analysis .review-form-guide{grid-template-columns:1fr}}
      `}</style>
      <ExerciseSelector exercise={exercise} onChange={onExercise} disabled={loading} />
      <PoseEngineSelector value={engine} onChange={setEngine} disabled={loading} />
      <div className="review-form-guide">
        <div className="review-form-image"><img src={details.image} alt={`${details.name} reference`} loading="lazy" /><span>{details.name} · side-view reference</span></div>
        <aside><strong>For clearer video analysis</strong><p>Start recording before the first descent. {details.ready} Keep your {details.joints} visible from the side.</p><p>Use controlled movements and complete the last return before stopping. An opening movement without a recognized start may be excluded.</p></aside>
      </div>
      <div className="review-upload">
        <label htmlFor="review-video" className="review-picker"><strong>{file ? file.name : `Choose ${details.name.toLowerCase()} recording`}</strong><small>MP4 · up to 100 MB · side view preferred</small></label>
        <input ref={fileInput} id="review-video" type="file" accept=".mp4,video/mp4" disabled={loading} onChange={(e) => choose(e.target.files?.[0])} />
        <button type="button" className="review-primary" disabled={!file || loading} onClick={upload}>{loading ? "Analyzing video…" : "Run real analysis →"}</button>
        {loading && <button type="button" className="review-back" onClick={() => abort.current?.abort()}>Cancel upload</button>}
      </div>
      {loading && <div role="status" className="review-notice">{progress}</div>}
      {error && <div role="alert" className="review-error">{error}</div>}
      {unsaved && <p role="status" className="review-notice">{unsaved}</p>}
      <WorkoutSaveStatus status={saving.status} retry={saving.retry} />
      {result && (
        <div className="review-results" aria-live="polite">
          <h2>Workout analysis</h2>
          <p>{poseEngineLabel(result.form_feedback?.workout?.pose_engine, result.form_feedback?.workout?.pose_device)}</p>
          {result.form_feedback?.workout?.start_notice && <p className="review-notice">{result.form_feedback.workout.start_notice}</p>}
          {!!result.form_feedback?.workout?.display_rotation_degrees &&
            <p>Video display rotation applied · {result.form_feedback.workout.display_rotation_degrees}°</p>}
          <div className="review-stats">
            <article><small>FRAMES ANALYZED</small><strong>{result.frames_processed}</strong></article>
            <article><small>PERSON DETECTED</small><strong>{result.frames_with_person}</strong></article>
            <article><small>{details.plural.toUpperCase()} COUNTED</small><strong>{result.repetitions}</strong></article>
          </div>
          <p className="review-status">Analysis status: {result.analysis_status.replace(/_/g, " ")}. Thresholds are provisional and require validation on additional recordings.</p>
          {result.form_feedback?.workout && <WorkoutMetrics workout={result.form_feedback.workout} />}
          {result.form_feedback ? (exercise === "pushup" ? <ResultFeedback feedback={result.form_feedback} /> : (
            <div className="review-notice"><strong>Squat assessment</strong>
              {result.form_feedback.summary.map(item => <p key={item}>{item}</p>)}
              {result.form_feedback.calibration_note && <p>{result.form_feedback.calibration_note}</p>}
            </div>
          )) : (
            <div className="review-notice"><strong>Form feedback not yet returned by this API.</strong><p>The backend provided real counts and frames. Add the optional review-feedback backend update to display measured posture observations; this interface does not invent feedback.</p></div>
          )}
          {exercise === "pushup" && result.coaching_token && <CoachingPanel key={result.coaching_token} token={result.coaching_token}
            hosted={result.hosted_coaching_enabled === true} />}
          <button className="review-secondary" onClick={() => choose(undefined)}>Analyze another video</button>
        </div>
      )}
      <p className="review-disclaimer">Prototype feedback is based on joint-angle rules, not a medically validated assessment. This is recorded-video analysis, not live camera tracking.</p>
    </section>
  );
}
