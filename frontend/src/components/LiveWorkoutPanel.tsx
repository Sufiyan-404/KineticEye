import { confidenceText, usableForFeedback, type MeasurementConfidence } from "../lib/measurementQuality";
import { alignmentArrow, ghostReference } from "../lib/ghostTrainer";
import { practiceComparison, practiceDrills, shouldSaveWorkout, suggestedPractice, type PracticeDrill } from "../lib/correctivePractice";
import type { WorkoutRecord } from "../lib/workoutHistory";
import { preparationCameraOpening } from "../lib/preparationCamera";
import { cameraErrorMessage } from "../lib/serviceState";
import { useCallback, useEffect, useRef, useState } from "react";

import { API_BASE, type Exercise, type PoseEngineId, type WorkoutTelemetry } from "../lib/analysisApi";
import { PoseEngineSelector, poseEngineLabel } from "./PoseEngineSelector";
import { ExerciseSelector, exerciseDetails } from "./ExerciseSelector";
import { WorkoutMetrics } from "./WorkoutMetrics";
import { cameraStalled, CapturePacer, captureDelay, captureSize, overlayLifetime, overlayScale, responseMatches, watchCameraTracks } from "../lib/liveFrame";

import { clearOverlay, drawOverlay, type OverlayPose } from "../lib/liveOverlay";
import { cameraGuidance, guidanceText, StableSignal, strongestCorrection, type Guidance } from "../lib/liveGuidance";
import { WorkoutVoice } from "../lib/liveSpeech";
import { useLiveVoice } from "./useLiveVoice";
import { newWorkoutSession, type SaveWorkout, type WorkoutSession } from "../lib/workoutHistory";
import { WorkoutSaveStatus } from "./WorkoutSaveStatus";
import { useWorkoutSave } from "./useWorkoutHistory";

type Analysis = OverlayPose & {
  type: "analysis";
  pose_engine?: string;
  pose_device?: string;
  frame_id?: number;
  detected: boolean;
  repetitions: number;
  phase: string;
  workout?: WorkoutTelemetry;
  posture_status?: string;
  readiness?: string;
  server_timing_ms?: {inference: number; processing: number};
};

type Readout = Pick<Analysis, "repetitions" | "phase" | "angles" | "detected"> & {
  guidance: Guidance;
  observations: string[];
  targeted: string | null;
  confidence?: MeasurementConfidence;
};

const LIVE_URL = `${API_BASE.replace(/^http/, "ws")}/ws/live`;
const REPLY_TIMEOUT_MS = 15_000;
const READOUT_INTERVAL_MS = 250;

const angle = (value: number | null | undefined) => value == null ? "—" : `${value.toFixed(1)}°`;

export function LiveWorkoutPanel({onBack, exercise, onExercise, saveWorkout, cameraDeviceId, initialGhost = false, initialVoice = false, voiceProfile = "guest", beginner = false}: {
  cameraDeviceId?: string; initialGhost?: boolean; initialVoice?: boolean; voiceProfile?: string; beginner?: boolean;
  saveWorkout: SaveWorkout; onBack: () => void; exercise: Exercise; onExercise: (exercise: Exercise) => void;
}) {
  const details = exerciseDetails[exercise];
  const [engine, setEngine] = useState<PoseEngineId>("mediapipe");
  const [workout, setWorkout] = useState<WorkoutTelemetry | null>(null);
  const session = useRef<WorkoutSession | null>(null);
  const latestTelemetry = useRef<WorkoutTelemetry | null>(null);
  const [partial, setPartial] = useState<{session: WorkoutSession; telemetry: WorkoutTelemetry; endedAt: number} | null>(null);
  const [finished, setFinished] = useState(false);
  const [drillId, setDrillId] = useState("");
  const selectedDrill = practiceDrills[exercise].find(drill => drill.id === drillId) ?? null;
  const activeDrill = useRef<PracticeDrill | null>(null);
  const [practiceSummary, setPracticeSummary] = useState<{drill: PracticeDrill; record: WorkoutRecord} | null>(null);
  const [showGhost, setShowGhost] = useState(initialGhost);
  const ghostEnabled = useRef(initialGhost);
  const [showCorrections, setShowCorrections] = useState(false);
  const correctionsEnabled = useRef(false);
  const [unsaved, setUnsaved] = useState("");
  const saving = useWorkoutSave(saveWorkout);
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const capture = useRef<HTMLCanvasElement>(null);
  const stream = useRef<MediaStream|null>(null);
  const unwatchCamera = useRef<(() => void) | null>(null);
  const socket = useRef<WebSocket|null>(null);
  const interval = useRef<number|null>(null);
  const captureTimer = useRef<number | undefined>(undefined);
  const overlayTimer = useRef<number | undefined>(undefined);
  const pending = useRef<number | null>(null);
  const active = useRef<symbol | null>(null);
  const ready = useRef(false);
  const resetPending = useRef(false);
  const finishPending = useRef(false);
  const finishTimer = useRef<number | undefined>(undefined);
  const [finishing, setFinishing] = useState(false);
  const [running, setRunning] = useState(false);
  const [connectedEngine, setConnectedEngine] = useState<string>();
  const noSquatReference = exercise === "squat" && (connectedEngine ?? engine) === "yolo";
  const [status, setStatus] = useState("Not connected");
  const [error, setError] = useState("");
  const [analysis, setAnalysis] = useState<Readout | null>(null);
  const [mirrored, setMirrored] = useState(false);
  const mirror = useRef(false);
  const voice = useLiveVoice(initialVoice, voiceProfile);
  const voiceQueue = voice.queue;

  const stop = useCallback((reason: "cancelled" | "failed" = "cancelled") => {
    const previous = session.current;
    const telemetry = latestTelemetry.current;
    previous?.end(reason);
    if (reason === "failed" && activeDrill.current === null && previous && telemetry?.session_duration_seconds != null) {
      setPartial({session: previous, telemetry, endedAt: Date.now()});
    }
    session.current = null;
    activeDrill.current = null;
    latestTelemetry.current = null;
    voiceQueue.clear();
    active.current = null;
    ready.current = false;
    pending.current = null;
    resetPending.current = false;
    finishPending.current = false;
    clearTimeout(finishTimer.current);
    setFinishing(false);
    setRunning(false);
    setAnalysis(null);
    setWorkout(null);
    setConnectedEngine(undefined);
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
    unwatchCamera.current?.();
    unwatchCamera.current = null;
    stream.current?.getTracks().forEach(track => track.stop());
    stream.current = null;
    if (video.current) video.current.srcObject = null;
    clearOverlay(canvas.current);
    setStatus("Disconnected");
  }, [voiceQueue]);

  useEffect(() => () => stop(), [stop]);

  const finish = () => {
    const ws = socket.current;
    if (finishPending.current) return;
    if (!ready.current || resetPending.current || ws?.readyState !== WebSocket.OPEN) {
      stop();
      setUnsaved("Session ended without saved workout telemetry.");
      return;
    }
    finishPending.current = true;
    setFinishing(true);
    setAnalysis(null);
    setStatus("Finalizing workout…");
    clearTimeout(captureTimer.current);
    clearTimeout(overlayTimer.current);
    clearOverlay(canvas.current);
    voiceQueue.clear();
    unwatchCamera.current?.();
    unwatchCamera.current = null;
    stream.current?.getTracks().forEach(track => track.stop());
    stream.current = null;
    if (video.current) video.current.srcObject = null;
    const failed = () => {
      stop("failed");
      setError("Could not finalize the workout with the pose server.");
    };
    finishTimer.current = window.setTimeout(failed, REPLY_TIMEOUT_MS);
    try { ws.send(JSON.stringify({type: "finish"})); }
    catch { failed(); }
  };

  const start = async () => {
    if (active.current) return;
    voiceQueue.clear();
    setPartial(null);
    setFinished(false);
    setPracticeSummary(null);
    setUnsaved("");
    saving.clear();
    setError("");
    setAnalysis(null);
    setWorkout(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Camera access requires localhost or HTTPS in a supported browser. You can also open a prerecorded demo.");
      return;
    }
    if (preparationCameraOpening()) {
      setError("Finish the camera permission prompt from setup, then try again.");
      return;
    }
    session.current = newWorkoutSession(exercise, "live");
    const practice = selectedDrill;
    activeDrill.current = practice;
    const attempt = Symbol();
    const startedAt = performance.now();
    let sent: {id: number; at: number; width: number; height: number; sourceFrames?: number} | null = null;
    let nextId = 0;
    let tagged = false;
    const pacer = new CapturePacer();
    let previousCapture = -Infinity;
    let previousVideoFrame = -1;
    let lastCameraFrameAt = startedAt;
    let firstAnalysisAt: number | null = null;
    let firstPoseSeen = false;
    let analyzedFrames = 0;
    let lastMeasurementAt = startedAt;
    let visualCue = new StableSignal<string | null>(null);
    let announcements = new WorkoutVoice(voiceQueue, voice.choices);
    let hadPose = false;
    let lastReadoutAt = -Infinity;
    let lastReadout: Readout | null = null;
    active.current = attempt;
    setRunning(true);
    setStatus("Opening camera…");
    const cameraLost = () => {
      if (active.current !== attempt || finishPending.current) return;
      stop("failed");
      setAnalysis(null);
      setError("The camera stopped producing frames. Reconnect it or use a prerecorded demo.");
    };
    try {
      const feed = await navigator.mediaDevices.getUserMedia({
        video: {width: {ideal: 640}, height: {ideal: 480}, deviceId: cameraDeviceId ? {exact: cameraDeviceId} : undefined},
        audio: false,
      });
      if (active.current !== attempt || !video.current) {
        feed.getTracks().forEach(track => track.stop());
        return;
      }
      stream.current = feed;
      unwatchCamera.current = watchCameraTracks(feed.getVideoTracks(), cameraLost);
      video.current.srcObject = feed;
      await video.current.play();
      if (active.current !== attempt) return;
      if (import.meta.env.DEV) {
        console.debug("[KineticEye live] start to camera playback (ms)", performance.now() - startedAt);
      }
      const url = new URL(LIVE_URL, window.location.href);
      if (exercise === "squat") url.searchParams.set("exercise", exercise);
      url.searchParams.set("engine", engine);
      if (import.meta.env.DEV) url.searchParams.set("timing", "1");
      const ws = new WebSocket(url);
      socket.current = ws;
      pending.current = performance.now();
      setStatus("Connecting to pose engine…");

      const scheduleCapture = (delay = captureDelay(performance.now(), previousCapture, pacer.interval)) => {
        clearTimeout(captureTimer.current);
        captureTimer.current = window.setTimeout(captureFrame, delay);
      };

      const captureFrame = () => {
        if (active.current !== attempt || !ready.current || pending.current != null ||
            resetPending.current || finishPending.current || ws.readyState !== WebSocket.OPEN) return;
        const source = video.current;
        const frame = capture.current;
        if (!source || !frame || !source.videoWidth || !source.videoHeight) {
          scheduleCapture(16);
          return;
        }
        const quality = source.getVideoPlaybackQuality?.();
        const sourceFrames = quality && quality.totalVideoFrames - quality.droppedVideoFrames;
        const videoFrame = sourceFrames || source.currentTime;
        if (videoFrame === previousVideoFrame) {
          scheduleCapture(16);
          return;
        }
        const context = frame.getContext("2d");
        if (!context) return;
        const frameStarted = performance.now();
        lastCameraFrameAt = frameStarted;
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
          if (active.current !== attempt || pending.current !== frameStarted || resetPending.current || finishPending.current) return;
          if (!blob || ws.readyState !== WebSocket.OPEN) {
            pacer.reset();
            pending.current = null;
            scheduleCapture();
            return;
          }
          const id = ++nextId;
          sent = {id, at: performance.now(), width, height, sourceFrames};
          // Older servers ignore this command and still accept the JPEG.
          ws.send(JSON.stringify({type: "frame", id}));
          ws.send(blob);
        }, "image/jpeg", .68);
      };

      ws.onmessage = event => {
        if (active.current !== attempt) return;
        let reply: Analysis | {type: string; message?: string; frame_id?: number; workout?: WorkoutTelemetry; fatal?: boolean;
          pose_engine?: string; pose_device?: string; supports_finish?: boolean};
        try { reply = JSON.parse(event.data); } catch { return; }
        if (reply.type === "error" && "fatal" in reply && reply.fatal) {
          stop("failed");
          setAnalysis(null);
          setError(reply.message || "Pose engine stopped. Start a new session.");
          return;
        }
        if (reply.type === "finished" && finishPending.current) {
          const record = session.current?.finish(reply.workout);
          stop();
          if (record) {
            const count = record.telemetry.completed_repetitions;
            setFinished(true);
            setWorkout(record.telemetry);
            if (shouldSaveWorkout(practice)) void saving.submit(record);
            else if (practice) setPracticeSummary({drill: practice, record});
            if (Object.values(voice.choices()).some(Boolean)) voiceQueue.offer({key: "finish", kind: "finish",
              text: `Workout complete. You performed ${count} ${count === 1 ? "repetition" : "repetitions"}.`});
          } else setUnsaved("Session ended without saved workout telemetry.");
        } else if (finishPending.current) {
          // One JPEG may already be queued ahead of the finish command.
          if (reply.type === "analysis" && sent && responseMatches(sent.id, reply.frame_id, tagged) && reply.workout) {
            latestTelemetry.current = reply.workout;
          }
        } else if (reply.type === "ready") {
          if (reply.supports_finish !== true) {
            stop("failed");
            setError("This server cannot finalize live workouts. Restart both apps on the same version and reload.");
            return;
          }
          ready.current = true;
          lastCameraFrameAt = performance.now();
          session.current?.start();
          pending.current = null;
          setConnectedEngine(reply.pose_engine);
          const actual = poseEngineLabel(reply.pose_engine, reply.pose_device);
          setStatus(reply.pose_engine && reply.pose_engine !== engine
            ? `Fallback connected · ${actual}` : `Connected · ${actual}`);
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
          if (report.workout) latestTelemetry.current = report.workout;
          const lifetime = overlayLifetime(capturedAt, receivedAt);
          const sourceMatches = video.current?.videoWidth === sent.width && video.current.videoHeight === sent.height;
          const fresh = lifetime > 0 && sourceMatches;
          let rawGuidance = cameraGuidance(report, exercise, fresh);
          if (rawGuidance === "ready" || rawGuidance === "active") hadPose = true;
          if (rawGuidance === "waiting" && hadPose) rawGuidance = "lost";
          const working = rawGuidance === "ready" || rawGuidance === "active";
          const confident = fresh && report.detected && usableForFeedback(report.measurement_confidence);
          const correction = working && confident ? strongestCorrection(report.visual_feedback) : null;
          const targeted = practice && confident ? report.visual_feedback?.ratings[practice.signal] : correction?.rating;
          const target = working && fresh && (correctionsEnabled.current || practice) && targeted &&
            targeted.level !== "within" ? practice?.signal ?? correction?.key ?? null : null;
          if (!target) visualCue = new StableSignal<string | null>(null);
          const stableCue = visualCue.update(target, receivedAt, 260);
          const cueText = target && stableCue === target ? targeted?.text ?? null : null;
          announcements.observe(rawGuidance, report.repetitions, correction && {
            key: correction.key, text: correction.rating.text,
          }, receivedAt);
          if (report.workout) setWorkout(report.workout);
          if (receivedAt - lastReadoutAt >= READOUT_INTERVAL_MS ||
              lastReadout?.repetitions !== report.repetitions || lastReadout.guidance !== rawGuidance ||
              (fresh && (lastReadout.confidence !== report.measurement_confidence || lastReadout.detected !== report.detected)) ||
              lastReadout.targeted !== cueText) {
            const observations = confident ? [...new Set(
              Object.values(report.visual_feedback?.ratings ?? {}).flatMap(rating => (
                rating && rating.level !== "within"
                  ? [`${rating.level === "significant" ? "Significant" : "Moderate"}: ${rating.text}`] : []
              )),
            )].slice(0, 3) : [];
            lastReadout = {repetitions: report.repetitions, phase: fresh ? report.phase : "—",
              detected: fresh && report.detected, angles: confident ? report.angles : {}, guidance: rawGuidance, observations,
              targeted: cueText, confidence: fresh ? report.measurement_confidence : undefined};
            lastReadoutAt = receivedAt;
            setAnalysis(lastReadout);
          }
          const drewPose = fresh && report.detected &&
            report.width > 0 && report.height > 0 && Object.keys(report.landmarks).length > 0;
          clearTimeout(overlayTimer.current);
          const drawStarted = performance.now();
          if (drewPose) {
            const reference = ghostEnabled.current && working ? ghostReference(report, exercise, fresh) : null;
            const arrow = cueText && stableCue === "hip_angle" ? alignmentArrow(report, exercise, fresh) : null;
            drawOverlay(canvas.current, report, exercise, sent.width, sent.height,
              overlayScale(sent.width, sent.height, report.width, report.height), mirror.current, reference, arrow);
          } else {
            clearOverlay(canvas.current);
          }
          if (fresh) {
            overlayTimer.current = window.setTimeout(() => {
              clearOverlay(canvas.current);
              visualCue = new StableSignal<string | null>(null);
              announcements.observe("delayed", report.repetitions, null, performance.now());
              lastReadout = {repetitions: report.repetitions, guidance: "delayed", detected: false,
                phase: "—", targeted: null, angles: {}, observations: []};
              setAnalysis(lastReadout);
            }, overlayLifetime(capturedAt, performance.now()));
          }
          const overlayDrawnAt = performance.now();
          if (fresh && report.detected) pacer.observe(capturedAt, sent.sourceFrames, overlayDrawnAt - capturedAt);
          else pacer.reset();
          if (import.meta.env.DEV) {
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
                captureIntervalMs: pacer.interval,
                captureAndEncodingMs: sent.at - capturedAt,
                roundTripMs: receivedAt - sent.at,
                serverInferenceMs: report.server_timing_ms?.inference,
                serverProcessingMs: report.server_timing_ms?.processing,
                roundTripOutsideProcessingMs: report.server_timing_ms
                  ? Math.max(0, receivedAt - sent.at - report.server_timing_ms.processing) : undefined,
                captureToOverlayDrawMs: drewPose ? overlayDrawnAt - capturedAt : undefined,
                skeletonAgeMs: receivedAt - capturedAt,
                overlayDrawn: drewPose,
                overlayDrawMs: drewPose ? overlayDrawnAt - drawStarted : undefined,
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
          if (!resetPending.current) return;
          pacer.reset();
          resetPending.current = false;
          session.current = newWorkoutSession(exercise, "live");
          session.current.start();
          setError("");
          visualCue = new StableSignal<string | null>(null);
          announcements = new WorkoutVoice(voiceQueue, voice.choices);
          hadPose = false;
          lastReadout = null;
          lastReadoutAt = -Infinity;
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
          pacer.reset();
          setError(reply.message || "Live analysis error");
          if (!ready.current) stop("failed");
          else {
            sent = null;
            pending.current = null;
            clearTimeout(overlayTimer.current);
            clearOverlay(canvas.current);
            lastReadout = null;
            setAnalysis(null);
            visualCue = new StableSignal<string | null>(null);
            announcements.observe("lost", 0, null, performance.now());
            scheduleCapture();
          }
        }
      };
      ws.onerror = () => {
        if (active.current === attempt) setError("Could not contact the configured pose server.");
      };
      ws.onclose = event => {
        if (active.current !== attempt) return;
        stop("failed");
        setError(event.reason ? `Connection closed: ${event.reason} Start a new session or use a prerecorded demo.` :
          "Connection closed. Check the backend, then start a new session or use a prerecorded demo.");
      };
      interval.current = window.setInterval(() => {
        if (!finishPending.current && pending.current != null && performance.now() - pending.current > REPLY_TIMEOUT_MS) {
          stop("failed");
          setError("The pose server took too long to respond. Check backend readiness and restart live tracking, or use a prerecorded demo.");
        } else if (ready.current && !finishPending.current &&
                   cameraStalled(performance.now(), lastCameraFrameAt, pending.current !== null)) {
          cameraLost();
        }
      }, 250);
    } catch (cause) {
      if (active.current !== attempt) return;
      stop("failed");
      setError(cameraErrorMessage(cause));
    }
  };

  const reset = () => {
    if (!ready.current || resetPending.current || finishPending.current || socket.current?.readyState !== WebSocket.OPEN) return;
    resetPending.current = true;
    session.current?.end("cancelled");
    session.current = null;
    latestTelemetry.current = null;
    setWorkout(null);
    setAnalysis(null);
    voiceQueue.clear();
    clearTimeout(captureTimer.current);
    clearTimeout(overlayTimer.current);
    clearOverlay(canvas.current);
    pending.current = performance.now();
    socket.current.send(JSON.stringify({type: "reset"}));
  };

  const suggestion = finished && !practiceSummary && workout ? suggestedPractice(workout) : null;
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
      .live-review .live-coaching-controls {display:flex;flex-wrap:wrap;gap:10px 18px;border:1px solid #2b5644;border-radius:12px;padding:10px 14px;color:#d0e9da}
      .live-review .live-coaching-controls select {background:#11261c;color:#f5fff8;border:1px solid #41715b;border-radius:5px;padding:4px}
      .live-review .live-legend {display:flex;gap:6px 18px;flex-wrap:wrap;list-style:none;padding:0;color:#d0e9da;font-size:.86rem}
      .live-review .live-legend li::before {content:"●";margin-right:6px;color:#a1adb0}
      .live-review .live-legend [data-rating=within]::before {color:#5af5bf}
      .live-review .live-legend [data-rating=moderate]::before {color:#f5ca65}
      .live-review .live-legend [data-rating=significant]::before {color:#ff858b}
      .live-review .live-legend [data-rating=reference]::before {content:"┄";color:#9bd2ff}
      .live-review .live-footnote {max-width:1100px;border-top:1px solid rgba(97,159,122,.3);margin-top:24px;padding-top:16px}
      @media(max-width:760px){.live-review .live-intro{grid-template-columns:1fr}.live-review .live-reference{min-height:220px}.live-review .live-camera{border-radius:15px}.live-review .live-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}}
    `}</style>
    <header className="review-heading"><button type="button" className="review-back" onClick={onBack}>← Dashboard</button><span>LIVE CAMERA · REAL BACKEND</span></header>
    <p className="section-index">KINETICEYE / LIVE POSE ANALYSIS</p>
    <h1>Analyze your <em>live movement.</em></h1>
    <p className="review-subtitle">When you start a session, sampled camera frames go to the configured local or hosted analysis backend. Get real joint measurements and a live repetition count.</p>
    <ExerciseSelector exercise={exercise} onChange={onExercise} disabled={running} />
    <PoseEngineSelector value={engine} onChange={setEngine} disabled={running} />
    <div className="live-intro">
      <div className="live-reference">
        <img src={details.image} alt={`${details.name} reference`} loading="lazy" />
        <div className="live-reference-label"><span>{details.name}</span><strong>{details.ready}</strong></div>
      </div>
      <aside className="live-guide" aria-label="Camera setup checklist">
        <small>BEFORE YOU START</small><h2>Set up your camera</h2>
        <ol><li><span>01</span>Position the camera to your side, not directly in front.</li><li><span>02</span>Keep your {details.joints} visible.</li><li><span>03</span>{details.ready} Wait for “Ready to begin” before lowering.</li></ol>
      </aside>
    </div>
    <fieldset className="live-coaching-controls">
      <legend>Session focus</legend>
      {beginner && <p>Try a few slow repetitions first. If a saved workout identifies a recurring issue, choose its matching corrective drill.</p>}
      <label>Corrective practice <select value={drillId} disabled={running} onChange={event => setDrillId(event.target.value)}>
        <option value="">Regular workout</option>
        {practiceDrills[exercise].map(drill => <option key={drill.id} value={drill.id}>{drill.label}</option>)}
      </select></label>
      {selectedDrill && <p>{selectedDrill.cue} Stop if you feel significant pain. Practice is unsaved unless you choose to save it.</p>}
    </fieldset>
    <div className="live-section-head"><h2>Live tracking</h2><p>Browser camera · Python analysis</p></div>
    <div className="live-actions">
      {!running ? <button type="button" onClick={start}>{selectedDrill ? "Start corrective practice" : "Start live camera"}</button> : <button type="button" disabled={finishing} onClick={finish}>{finishing ? "Finalizing…" : "Stop camera"}</button>}
      <button type="button" className="secondary" disabled={!running || finishing} onClick={reset}>Reset repetitions</button>
    </div>
    <WorkoutSaveStatus status={saving.status} retry={saving.retry} />
    {unsaved && <p role="status" className="review-notice">{unsaved}</p>}
    {partial && <div className="review-notice">
      Connection ended early. These measurements are unsaved.
      {" "}<button type="button" className="review-back" onClick={() => {
        const record = partial.session.finish(partial.telemetry, {partial: true, at: partial.endedAt});
        if (record) {
          setPartial(null);
          setFinished(true);
          setWorkout(record.telemetry);
          setUnsaved("Partial session · measurements end at the last analyzed frame.");
          void saving.submit(record);
        }
      }}>Save partial workout</button>
    </div>}
    <fieldset className="live-coaching-controls">
      <legend>Coaching preferences</legend>
      <label><input type="checkbox" disabled={noSquatReference} checked={showGhost && !noSquatReference} onChange={event => {
        ghostEnabled.current = event.target.checked;
        setShowGhost(ghostEnabled.current);
        clearOverlay(canvas.current);
      }} /> Ghost Trainer reference</label>
      <label><input type="checkbox" checked={showCorrections} onChange={event => {
        correctionsEnabled.current = event.target.checked;
        setShowCorrections(correctionsEnabled.current);
        clearOverlay(canvas.current);
      }} /> Targeted correction guidance</label>
      <label><input type="checkbox" checked={mirrored} onChange={event => {
        mirror.current = event.target.checked;
        setMirrored(mirror.current);
        clearOverlay(canvas.current);
      }} /> Mirror preview</label>
      {(["counts", "feedback", "encourage"] as const).map(name =>
        <label key={name}><input type="checkbox" checked={voice.settings[name]} disabled={!voice.voices.length}
          onChange={() => voice.toggle(name)} /> {{counts: "Voice repetition counting",
            feedback: "Voice posture feedback", encourage: "Encouragement"}[name]}</label>)}
      <button type="button" className="secondary" onClick={voice.mute}>Mute all</button>
      <button type="button" className="secondary" disabled={running || !voice.voices.length}
        onClick={voice.test}>Test voice</button>
      {voice.failed && <small role="status">Speech failed. Check system audio and try Test voice before starting.</small>}
      {!!voice.voices.length && <>
        <label>Voice <select value={voice.voiceId} onChange={event => voice.selectVoice(event.target.value)}>
          {voice.voices.map(item => <option key={item.voiceURI} value={item.voiceURI}>{item.name} ({item.lang})</option>)}
        </select></label>
        <label>Speech rate <select value={voice.rate} onChange={event => voice.selectRate(Number(event.target.value))}>
          <option value={0.85}>Slow</option><option value={1}>Normal</option><option value={1.15}>Fast</option>
        </select></label>
      </>}
      {!voice.voices.length && <small>{voice.available
        ? "A local English system voice is unavailable. Text coaching is available."
        : "Speech is unavailable in this browser. Text coaching is available."}</small>}
    </fieldset>
    <p role="status" className="live-help">{finished && workout
      ? `Session snapshot · ${poseEngineLabel(workout.pose_engine, workout.pose_device)}`
      : status}</p>
    {(noSquatReference || showGhost) && <p className="live-help">{noSquatReference
      ? "YOLO squat reference unavailable. The Ghost Trainer needs heel and toe landmarks."
      : "The dashed blue reference is illustrative. It appears when the relevant joints and side-view phase are reliable."}</p>}
    {running && analysis && <p role="status" className="live-help">{guidanceText(analysis.guidance, details.joints, details.ready)}</p>}
    {running && analysis?.confidence && <p className="live-help">{confidenceText[analysis.confidence]}</p>}
    {running && (analysis?.observations.length ?? 0) > 0 &&
      <p className="live-help">{analysis?.observations.join(" ")}</p>}
    {running && (showCorrections || selectedDrill) && analysis?.targeted &&
      <p className="live-help"><b>Targeted correction</b> · {analysis.targeted}</p>}
    {error && <div role="alert" className="review-error">{error}</div>}
    <div className="live-camera" data-mirrored={mirrored}>
      <video ref={video} autoPlay playsInline muted aria-label="Webcam preview"
        onResize={() => clearOverlay(canvas.current)} />
      <canvas ref={canvas} aria-hidden="true" />
      {!running && <div className="live-empty"><b>Ready when you are.</b><span>Start your camera to see the live skeleton and measurements.</span></div>}
      {running && <span className="live-chip">{analysis?.angles[exercise === "squat" ? "knee_angle" : "elbow_angle"] != null ? "● JOINT TRACKED" :
        analysis?.detected ? "○ SHOW REQUIRED JOINTS" : "○ AWAITING POSE"}</span>}
      <span className="live-corner" aria-hidden="true">KINETICEYE / TRACKING</span>
    </div>
    <ul className="live-legend" aria-label="Skeleton feedback legend">
      <li data-rating="within">Within range</li><li data-rating="moderate">Moderate deviation</li>
      <li data-rating="significant">Significant deviation</li><li data-rating="neutral">Unrated or uncertain</li>
    </ul>
    <canvas ref={capture} style={{display:"none"}} aria-hidden="true" />
    <div className="live-section-head"><h2>Movement telemetry</h2><p>{finished ? "Session snapshot · provisional scoring" : "Live provisional measurements"}</p></div>
    <div className="live-metrics">
      <article><small>REPETITIONS</small><strong>{(finished ? workout?.completed_repetitions : analysis?.repetitions) ?? "—"}</strong></article>
      <article><small>MOVEMENT PHASE</small><strong>{analysis?.phase ?? "—"}</strong></article>
      <article><small>{exercise === "squat" ? "KNEE ANGLE" : "ELBOW ANGLE"}</small><strong>{angle(analysis?.angles[exercise === "squat" ? "knee_angle" : "elbow_angle"])}</strong></article>
      <article><small>{exercise === "squat" ? "TRUNK INCLINATION" : "SHOULDER ANGLE"}</small><strong>{angle(analysis?.angles[exercise === "squat" ? "trunk_angle" : "shoulder_angle"])}</strong></article>
      <article><small>HIP ANGLE</small><strong>{angle(analysis?.angles.hip_angle)}</strong></article>
    </div>
    {practiceSummary && <PracticeResult entry={practiceSummary} saveStatus={saving.status} save={() => {
      if (shouldSaveWorkout(practiceSummary.drill, true)) void saving.submit(practiceSummary.record);
    }} />}
    {suggestion && suggestion.id !== drillId && <div className="review-notice">
      <p>Measured observations suggest a practice focus of {suggestion.label.toLowerCase()}.</p>
      <button type="button" className="review-back" onClick={() => setDrillId(suggestion.id)}>Choose this corrective practice</button>
    </div>}
    {workout && <WorkoutMetrics workout={workout} />}
    <p className="live-help live-footnote">Counting uses provisional side-view thresholds. Shallow movements and frames with insufficient tracking can prevent a repetition from counting.</p>
  </section>;
}

function PracticeResult({entry, saveStatus, save}: {
  entry: {drill: PracticeDrill; record: WorkoutRecord};
  saveStatus: ReturnType<typeof useWorkoutSave>["status"];
  save: () => void;
}) {
  const {drill, record} = entry;
  const count = record.telemetry.completed_repetitions;
  const comparison = practiceComparison(record.telemetry, drill);
  return <section className="review-notice" aria-label="Corrective practice summary">
    <h3>{drill.label} practice summary</h3>
    <p>{count} measured {count === 1 ? "repetition" : "repetitions"}. {saveStatus === "saved" ? "Saved to workout history." : "Practice is not in your workout history."}</p>
    {comparison ? <p>{drill.measurement} changed from {comparison.before.toFixed(1)} to {comparison.after.toFixed(1)} {drill.unit}.
      {" "}This compares the first two and last two retained comparable repetitions and does not establish overall improvement.</p>
      : <p>At least four completed repetitions with sufficient tracking and the selected measurement are needed for a comparison.</p>}
    {saveStatus === "idle" && <button type="button" className="review-back" onClick={save}>Save practice as a workout</button>}
  </section>;
}
