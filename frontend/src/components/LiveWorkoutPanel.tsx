import { useCallback, useEffect, useRef, useState } from "react";

import { API_BASE, type Exercise, type WorkoutTelemetry } from "../lib/analysisApi";
import { ExerciseSelector, exerciseDetails } from "./ExerciseSelector";
import { WorkoutMetrics } from "./WorkoutMetrics";
import { captureDelay, captureSize, overlayLifetime, overlayScale, responseMatches } from "../lib/liveFrame";

type Point = { x: number; y: number };
type Analysis = {
  type: "analysis";
  frame_id?: number;
  width: number; height: number; detected: boolean;
  repetitions: number; phase: string;
  angles: Partial<Record<"elbow_angle" | "shoulder_angle" | "hip_angle" | "knee_angle" | "trunk_angle", number | null>>;
  workout?: WorkoutTelemetry;
  landmarks: Record<string, Point>;
  posture_status?: "valid" | "valid_with_observations" | "incorrect_posture" | "insufficient_tracking" | "ambiguous" | "unsupported_view";
  form_observations?: string[];
  readiness?: "positioning" | "ready" | "active" | "paused" | "tracking_lost";
};

function postureGuidance(report: Analysis, exercise: Exercise) {
  const details = exerciseDetails[exercise];
  if (report.readiness === "tracking_lost") return "Tracking lost. Counting paused until you return to a stable starting position.";
  if (report.posture_status === "insufficient_tracking") return `Counting paused. Keep your ${details.joints} visible from the side.`;
  if (report.posture_status === "unsupported_view") return "Counting paused. Turn side-on to the camera.";
  if (report.posture_status === "incorrect_posture") return `Counting paused. Position yourself for a side-view ${details.name.toLowerCase()}.`;
  if (report.phase === "INVALID" && exercise === "squat") return "Counting paused. Stand upright and keep your feet in place.";
  if (report.posture_status === "ambiguous") return "Counting paused. Adjust your side view so your full body is clear.";
  if (report.phase === "SHALLOW") return "Incomplete squat. Return to standing and try a comfortable depth.";
  if (report.readiness === "positioning") return `Counting paused. ${details.ready}`;
  if (report.readiness === "ready") return "Ready to begin.";
  if (report.readiness === "active") return "Repetition analysis active.";
  return null;
}
const BONES: [string, string][] = [
  ["left_shoulder","left_elbow"],["left_elbow","left_wrist"],
  ["right_shoulder","right_elbow"],["right_elbow","right_wrist"],
  ["left_shoulder","left_hip"],["left_hip","left_knee"],["left_knee","left_ankle"],
  ["right_shoulder","right_hip"],["right_hip","right_knee"],["right_knee","right_ankle"],
  ["left_shoulder","right_shoulder"],["left_hip","right_hip"],
];
const LIVE_URL = `${API_BASE.replace(/^http/, "ws")}/ws/live`;
const REPLY_TIMEOUT_MS = 15_000;
function clearOverlay(canvas: HTMLCanvasElement | null) {
  if (canvas) canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
}

function overlay(canvas: HTMLCanvasElement | null, report: Analysis, width: number, height: number) {
  if (!canvas) return;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext("2d"); if (!ctx) return;
  ctx.clearRect(0,0,canvas.width,canvas.height);
  const scale = overlayScale(width, height, report.width, report.height);
  ctx.save();
  ctx.scale(scale.x, scale.y);
  ctx.lineCap = "round";
  for (const [a,b] of BONES) {
    const p = report.landmarks[a], q = report.landmarks[b]; if (!p || !q) continue;
    ctx.beginPath(); ctx.moveTo(p.x,p.y); ctx.lineTo(q.x,q.y);
    ctx.strokeStyle = "rgba(68,240,181,.2)"; ctx.lineWidth = 10; ctx.stroke();
    ctx.strokeStyle = "#5af5bf"; ctx.lineWidth = 3; ctx.stroke();
  }
  for (const point of Object.values(report.landmarks)) {
    ctx.beginPath(); ctx.arc(point.x,point.y,4.5,0,Math.PI*2);
    ctx.fillStyle = "#05100c"; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = "#9bffda"; ctx.stroke();
  }
  ctx.restore();
}
const angle = (value: number | null | undefined) => value == null ? "—" : `${value.toFixed(1)}°`;

export function LiveWorkoutPanel({onBack, exercise, onExercise}: {
  onBack: () => void; exercise: Exercise; onExercise: (exercise: Exercise) => void;
}) {
  const details = exerciseDetails[exercise];
  const [workout, setWorkout] = useState<WorkoutTelemetry | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const capture = useRef<HTMLCanvasElement>(null);
  const stream = useRef<MediaStream|null>(null);
  const socket = useRef<WebSocket|null>(null);
  const interval = useRef<number|null>(null);
  const captureTimer = useRef<number | undefined>(undefined);
  const overlayTimer = useRef<number | undefined>(undefined);
  const pending = useRef<number | null>(null);
  const active = useRef<symbol | null>(null);
  const ready = useRef(false);
  const resetPending = useRef(false);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState("Not connected");
  const [error, setError] = useState("");
  const [analysis, setAnalysis] = useState<Analysis | null>(null);

  const stop = useCallback(() => {
    active.current = null;
    ready.current = false;
    pending.current = null;
    resetPending.current = false;
    setRunning(false);
    if (interval.current != null) clearInterval(interval.current);
    interval.current = null;
    clearTimeout(captureTimer.current);
    clearTimeout(overlayTimer.current);
    const ws = socket.current;
    socket.current = null;
    if (ws) {
      ws.onclose = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.close();
    }
    stream.current?.getTracks().forEach(track => track.stop());
    stream.current = null;
    if (video.current) video.current.srcObject = null;
    clearOverlay(canvas.current);
    setStatus("Disconnected");
  }, []);

  useEffect(() => () => stop(), [stop]);

  const start = async () => {
    if (active.current) return;
    setError("");
    setAnalysis(null);
    setWorkout(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Camera access requires localhost or HTTPS and a supported browser.");
      return;
    }
    const attempt = Symbol();
    const startedAt = performance.now();
    let sent: {id: number; at: number; width: number; height: number} | null = null;
    let nextId = 0;
    let tagged = false;
    let previousCapture = -Infinity;
    let previousVideoFrame = -1;
    let firstAnalysisAt: number | null = null;
    let firstPoseSeen = false;
    let analyzedFrames = 0;
    let lastMeasurementAt = startedAt;
    active.current = attempt;
    setRunning(true);
    setStatus("Opening camera…");
    try {
      const feed = await navigator.mediaDevices.getUserMedia({
        video: {width: {ideal: 640}, height: {ideal: 480}}, audio: false,
      });
      if (active.current !== attempt || !video.current) {
        feed.getTracks().forEach(track => track.stop());
        return;
      }
      stream.current = feed;
      video.current.srcObject = feed;
      await video.current.play();
      if (active.current !== attempt) return;
      if (import.meta.env.DEV) {
        console.debug("[KineticEye live] start to camera playback (ms)", performance.now() - startedAt);
      }
      const ws = new WebSocket(exercise === "squat" ? `${LIVE_URL}?exercise=squat` : LIVE_URL);
      socket.current = ws;
      pending.current = performance.now();
      setStatus("Connecting to pose engine…");

      const scheduleCapture = (delay = captureDelay(performance.now(), previousCapture)) => {
        clearTimeout(captureTimer.current);
        captureTimer.current = window.setTimeout(captureFrame, delay);
      };

      const captureFrame = () => {
        if (active.current !== attempt || !ready.current || pending.current != null ||
            resetPending.current || ws.readyState !== WebSocket.OPEN) return;
        const source = video.current;
        const frame = capture.current;
        if (!source || !frame || !source.videoWidth || !source.videoHeight) {
          scheduleCapture(16);
          return;
        }
        const videoFrame = source.getVideoPlaybackQuality?.().totalVideoFrames || source.currentTime;
        if (videoFrame === previousVideoFrame) {
          scheduleCapture(16);
          return;
        }
        const context = frame.getContext("2d");
        if (!context) return;
        const frameStarted = performance.now();
        const width = source.videoWidth;
        const height = source.videoHeight;
        const size = captureSize(width, height);
        if (frame.width !== size.width) frame.width = size.width;
        if (frame.height !== size.height) frame.height = size.height;
        context.drawImage(source, 0, 0, frame.width, frame.height);
        previousVideoFrame = videoFrame;
        previousCapture = frameStarted;
        pending.current = frameStarted;
        frame.toBlob(blob => {
          if (active.current !== attempt || pending.current !== frameStarted || resetPending.current) return;
          if (!blob || ws.readyState !== WebSocket.OPEN) {
            pending.current = null;
            scheduleCapture();
            return;
          }
          const id = ++nextId;
          sent = {id, at: performance.now(), width, height};
          // Older servers ignore this command and still accept the JPEG.
          ws.send(JSON.stringify({type: "frame", id}));
          ws.send(blob);
        }, "image/jpeg", .68);
      };

      ws.onmessage = event => {
        if (active.current !== attempt) return;
        let reply: Analysis | {type: string; message?: string; frame_id?: number};
        try { reply = JSON.parse(event.data); } catch { return; }
        if (reply.type === "ready") {
          ready.current = true;
          pending.current = null;
          setStatus("Connected · live tracking");
          scheduleCapture();
          if (import.meta.env.DEV) {
            console.debug("[KineticEye live] start to backend ready (ms)", performance.now() - startedAt);
          }
        } else if (reply.type === "analysis") {
          const capturedAt = pending.current;
          if (resetPending.current || capturedAt == null || sent == null ||
              !responseMatches(sent.id, reply.frame_id, tagged)) return;
          tagged ||= reply.frame_id !== undefined;
          const receivedAt = performance.now();
          const report = reply as Analysis;
          setError("");
          setAnalysis(report);
          if (report.workout) setWorkout(report.workout);
          const lifetime = overlayLifetime(capturedAt, receivedAt);
          const sourceMatches = video.current?.videoWidth === sent.width && video.current.videoHeight === sent.height;
          const drewPose = lifetime > 0 && sourceMatches && report.detected &&
            report.width > 0 && report.height > 0 && Object.keys(report.landmarks).length > 0;
          clearTimeout(overlayTimer.current);
          if (drewPose) {
            overlay(canvas.current, report, sent.width, sent.height);
            overlayTimer.current = window.setTimeout(() => clearOverlay(canvas.current), lifetime);
          } else {
            clearOverlay(canvas.current);
          }
          if (import.meta.env.DEV) {
            const overlayDrawnAt = performance.now();
            if (firstAnalysisAt == null) {
              firstAnalysisAt = receivedAt;
              console.debug("[KineticEye live] start to first analysis (ms)", receivedAt - startedAt);
            }
            if (!firstPoseSeen && drewPose) {
              firstPoseSeen = true;
              console.debug("[KineticEye live] start to first visible pose (ms)", receivedAt - startedAt);
            }
            analyzedFrames++;
            if (analyzedFrames === 1 || receivedAt - lastMeasurementAt >= 5000) {
              console.debug("[KineticEye live] frame timing", {
                captureAndEncodingMs: sent.at - capturedAt,
                roundTripMs: receivedAt - sent.at,
                captureToOverlayDrawMs: drewPose ? overlayDrawnAt - capturedAt : undefined,
                skeletonAgeMs: receivedAt - capturedAt,
                overlayDrawn: drewPose,
                analyzedFps: receivedAt > firstAnalysisAt
                  ? (analyzedFrames - 1) * 1000 / (receivedAt - firstAnalysisAt)
                  : undefined,
              });
              lastMeasurementAt = receivedAt;
            }
          }
          sent = null;
          pending.current = null;
          scheduleCapture();
        } else if (reply.type === "reset") {
          resetPending.current = false;
          setAnalysis(null);
          setWorkout(null);
          clearTimeout(overlayTimer.current);
          clearOverlay(canvas.current);
          sent = null;
          pending.current = null;
          scheduleCapture();
        } else if (reply.type === "error") {
          if (ready.current && (!sent || resetPending.current ||
              !responseMatches(sent.id, reply.frame_id, tagged))) return;
          setError(reply.message || "Live analysis error");
          if (!ready.current) stop();
          else {
            sent = null;
            pending.current = null;
            clearTimeout(overlayTimer.current);
            clearOverlay(canvas.current);
            scheduleCapture();
          }
        }
      };
      ws.onerror = () => {
        if (active.current === attempt) setError("Could not contact the configured pose server.");
      };
      ws.onclose = event => {
        if (active.current !== attempt) return;
        stop();
        setError(event.reason || "Connection closed. Start a new live session to continue.");
      };
      interval.current = window.setInterval(() => {
        if (pending.current != null && performance.now() - pending.current > REPLY_TIMEOUT_MS) {
          stop();
          setError("The pose server took too long to respond. Start a new live session.");
        }
      }, 250);
    } catch (cause) {
      if (active.current !== attempt) return;
      stop();
      setError(`Cannot start camera: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
  };

  const reset = () => {
    if (!ready.current || resetPending.current || socket.current?.readyState !== WebSocket.OPEN) return;
    resetPending.current = true;
    clearTimeout(captureTimer.current);
    clearTimeout(overlayTimer.current);
    clearOverlay(canvas.current);
    pending.current = performance.now();
    socket.current.send(JSON.stringify({type: "reset"}));
  };

  return <section className="review-analysis live-review">
    <style>{`
      .live-review { --accent:#69ecc0; --soft:#a6beb4; }
      .live-review .live-intro {max-width:1100px; display:grid;grid-template-columns:minmax(0,1.25fr) minmax(280px,.75fr);gap:18px;align-items:stretch;margin:22px 0 28px}
      .live-review .live-reference {position:relative;min-height:245px;border:1px solid rgba(96,226,179,.3);border-radius:22px;overflow:hidden;background:#0b1915}
      .live-review .live-reference img {width:100%;height:100%;position:absolute;inset:0;object-fit:cover;object-position:center 58%}
      .live-review .live-reference:after {content:"";position:absolute;inset:0;background:linear-gradient(0deg,rgba(3,12,9,.95),transparent 65%)}
      .live-review .live-reference-label {position:absolute;left:22px;right:20px;bottom:20px;z-index:1;display:grid;gap:6px}
      .live-review .live-reference-label span {color:var(--accent);letter-spacing:.13em;font-weight:750;font-size:.72rem}
      .live-review .live-reference-label strong {font-size:1.2rem;color:#f1fff8}
      .live-review .live-guide {border:1px solid rgba(106,223,170,.24);background:linear-gradient(145deg,#10251e,#0b1814);padding:21px 23px;border-radius:22px}
      .live-review .live-guide small {color:var(--accent);letter-spacing:.13em;font-weight:750}
      .live-review .live-guide h2 {font-size:1.18rem;margin:12px 0 15px;color:#f6fff9}
      .live-review .live-guide ol {list-style:none;margin:0;padding:0;display:grid;gap:12px}
      .live-review .live-guide li {display:flex;align-items:flex-start;gap:10px;color:#c1d6cc;font-size:.93rem;line-height:1.45}
      .live-review .live-guide li span {flex:0 0 auto;display:grid;place-items:center;width:25px;height:25px;border-radius:8px;background:rgba(92,232,182,.12);color:var(--accent);font-size:.76rem;font-weight:750}
      .live-review .live-section-head {display:flex;align-items:flex-end;justify-content:space-between;flex-wrap:wrap;gap:10px;max-width:1100px;margin:26px 0 11px}
      .live-review .live-section-head h2 {font-size:1.35rem;margin:0;color:#f0fff5}
      .live-review .live-section-head p {margin:0;color:var(--soft);font-size:.86rem}
      .live-review .live-camera {position:relative;width:100%;max-width:1100px;aspect-ratio:4/3;background:radial-gradient(circle at center,#11241b,#05110c 75%);border:1px solid #376650;border-radius:20px;overflow:hidden;margin:12px 0;box-shadow:0 25px 65px rgba(0,0,0,.2)}
      .live-review .live-camera video,.live-review .live-camera canvas {position:absolute;inset:0;width:100%;height:100%;object-fit:contain}
      .live-review .live-camera canvas {pointer-events:none}
      .live-review .live-camera[data-mirrored="true"] :is(video,canvas) {transform:scaleX(-1)}
      .live-review .live-empty {position:absolute;inset:0;display:grid;place-content:center;text-align:center;gap:10px;color:#b0c9bb;padding:30px;background:radial-gradient(circle,rgba(47,118,86,.12),transparent 65%)}
      .live-review .live-empty b {font-size:1.2rem;color:#f0fff7}
      .live-review .live-chip {position:absolute;top:17px;left:17px;padding:9px 13px;border:1px solid #396a54;background:#081a13e8;color:#67efb9;border-radius:10px;font-weight:700;font-size:.73rem;letter-spacing:.06em;backdrop-filter:blur(8px)}
      .live-review .live-corner {position:absolute;right:16px;bottom:16px;color:#a6cdbb;font-size:.7rem;letter-spacing:.14em;background:#061b13ad;padding:7px 10px;border-radius:7px}
      .live-review .live-actions {display:flex;gap:10px;flex-wrap:wrap;margin:18px 0}
      .live-review .live-actions button {padding:12px 19px;border-radius:11px;font-weight:700;cursor:pointer;background:#5ce8b6;color:#06130e;border:1px solid transparent}
      .live-review .live-actions button.secondary {background:#19342a;color:#cae9da;border-color:#41715b}
      .live-review .live-actions button:focus-visible {outline:3px solid #f5fff7;outline-offset:3px}
      .live-review .live-actions button:disabled {opacity:.45;cursor:not-allowed}
      .live-review .live-metrics {display:grid;grid-template-columns:repeat(auto-fit,minmax(155px,1fr));gap:12px;max-width:1100px}
      .live-review .live-metrics article {padding:19px;background:linear-gradient(145deg,#11271d,#0c1d17);border:1px solid #2b5644;border-radius:15px;display:flex;flex-direction:column;gap:9px}
      .live-review .live-metrics small {font-size:.72rem;letter-spacing:.09em;color:#a4c3b2}
      .live-review .live-metrics strong {font-size:1.65rem;color:#69edbc;font-variant-numeric:tabular-nums}
      .live-review .live-metrics article:first-child {background:linear-gradient(145deg,#194330,#0d261b);border-color:#479f74}
      .live-review .live-metrics article:first-child strong {font-size:2.1rem}
      .live-review .live-help {color:#a9c3b6;line-height:1.65;max-width:1100px}
      .live-review .live-footnote {max-width:1100px;border-top:1px solid rgba(97,159,122,.3);margin-top:24px;padding-top:16px}
      @media(max-width:760px){.live-review .live-intro{grid-template-columns:1fr}.live-review .live-reference{min-height:220px}.live-review .live-camera{border-radius:15px}.live-review .live-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}}
    `}</style>
    <header className="review-heading"><button type="button" className="review-back" onClick={onBack}>← Dashboard</button><span>LIVE CAMERA · REAL BACKEND</span></header>
    <p className="section-index">KINETICEYE / LIVE POSE ANALYSIS</p>
    <h1>Analyze your <em>live movement.</em></h1>
    <p className="review-subtitle">Your camera stays inside KineticEye while Python MediaPipe analyses your movement. Get real joint measurements and a live repetition count.</p>
    <ExerciseSelector exercise={exercise} onChange={onExercise} disabled={running} />
    <div className="live-intro">
      <div className="live-reference">
        <img src={details.image} alt={`${details.name} reference`} loading="lazy" />
        <div className="live-reference-label"><span>{details.name}</span><strong>{details.ready}</strong></div>
      </div>
      <aside className="live-guide" aria-label="Camera setup checklist">
        <small>BEFORE YOU START</small><h2>Set up your camera</h2>
        <ol><li><span>01</span>Position the camera to your side, not directly in front.</li><li><span>02</span>Keep your {details.joints} visible.</li><li><span>03</span>{details.ready} Move at a controlled pace.</li></ol>
      </aside>
    </div>
    <div className="live-section-head"><h2>Live tracking</h2><p>Browser camera · Python analysis</p></div>
    <div className="live-actions">
      {!running ? <button type="button" onClick={start}>Start live camera</button> : <button type="button" onClick={stop}>Stop camera</button>}
      <button type="button" className="secondary" disabled={!running} onClick={reset}>Reset repetitions</button>
    </div>
    <p role="status" className="live-help">{status}</p>
    {running && analysis && <p role="status" className="live-help">{postureGuidance(analysis, exercise)}</p>}
    {running && Boolean(analysis?.form_observations?.length) &&
      <p className="live-help">{analysis?.form_observations?.[0]}</p>}
    {error && <div role="alert" className="review-error">{error}</div>}
    <div className="live-camera">
      <video ref={video} autoPlay playsInline muted aria-label="Webcam preview"
        onResize={() => { clearTimeout(overlayTimer.current); clearOverlay(canvas.current); }} />
      <canvas ref={canvas} aria-hidden="true" />
      {!running && <div className="live-empty"><b>Ready when you are.</b><span>Start your camera to see the live skeleton and measurements.</span></div>}
      <span className="live-chip">{analysis?.angles[exercise === "squat" ? "knee_angle" : "elbow_angle"] != null ? "● JOINT TRACKED" :
        analysis?.detected ? "○ SHOW REQUIRED JOINTS" : "○ AWAITING POSE"}</span>
      <span className="live-corner" aria-hidden="true">KINETICEYE / TRACKING</span>
    </div>
    <canvas ref={capture} style={{display:"none"}} aria-hidden="true" />
    <div className="live-section-head"><h2>Movement telemetry</h2><p>Updates from the live pose engine</p></div>
    <div className="live-metrics">
      <article><small>REPETITIONS</small><strong>{analysis?.repetitions ?? 0}</strong></article>
      <article><small>MOVEMENT PHASE</small><strong>{analysis?.phase ?? "—"}</strong></article>
      <article><small>{exercise === "squat" ? "KNEE ANGLE" : "ELBOW ANGLE"}</small><strong>{angle(analysis?.angles[exercise === "squat" ? "knee_angle" : "elbow_angle"])}</strong></article>
      <article><small>{exercise === "squat" ? "TRUNK INCLINATION" : "SHOULDER ANGLE"}</small><strong>{angle(analysis?.angles[exercise === "squat" ? "trunk_angle" : "shoulder_angle"])}</strong></article>
      <article><small>HIP ANGLE</small><strong>{angle(analysis?.angles.hip_angle)}</strong></article>
    </div>
    {workout && <WorkoutMetrics workout={workout} />}
    <p className="live-help live-footnote">Counting uses provisional side-view thresholds. Shallow movements and frames with insufficient tracking can prevent a repetition from counting.</p>
  </section>;
}
