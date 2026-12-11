import { DemoPanel } from "./components/DemoPanel";
import { EyePanel } from "./components/EyePanel";
import { DashboardHistory, WorkoutPerformance } from "./components/WorkoutHistory";
import { useWorkoutHistory } from "./components/useWorkoutHistory";
import { demoProfileKey, isWorkoutProfile } from "./lib/workoutHistory";
import type { Exercise } from "./lib/analysisApi";
import { VideoAnalysisPanel } from "./components/VideoAnalysisPanel";
import { LiveWorkoutPanel } from "./components/LiveWorkoutPanel";
import { ExerciseSelector, exerciseDetails } from "./components/ExerciseSelector";
import { initialPreparationCamera, PreparationCamera, type PreparationCameraState } from "./lib/preparationCamera";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  DEMO_TOP_ANGLE,
  POSE_BONES,
  POSE_JOINTS,
  almondContours,
  applyPose,
  clamp,
  demoAngle,
  easeIn,
  easeInOut,
  easeOut,
  jointArc,
  jumpToScene,
  lerp,
  mixPoint,
  mixPoints,
  motionState,
  pushupPose,
  range,
  resample,
  sampleCurve,
  sceneProgress,
  subscribeScene,
  toPath,
  transformPoints,
  useSceneDirector,
  type Point,
  type Pose,
  type SceneTops,
} from "./motion";

type Screen =
  | "landing"
  | "auth"
  | "profile"
  | "onboarding"
  | "dashboard"
  | "analytics"
  | "library"
  | "prepare"
  | "workout"
  | "summary"
  | "eye"
  | "settings"
  | "recorded"
  | "live"
  | "demo";

type IconName =
  | "arrow"
  | "chart"
  | "check"
  | "chevron"
  | "clock"
  | "eye"
  | "grid"
  | "home"
  | "pause"
  | "play"
  | "search"
  | "settings"
  | "spark"
  | "user";

const PHOTO = "/images/pushup-form-reference.webp";

function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  const paths: Record<IconName, React.ReactNode> = {
    arrow: <><path d="M5 12h14M14 7l5 5-5 5" /></>,
    chart: <><path d="M4 19V9m6 10V5m6 14v-7m4 7H2" /></>,
    check: <path d="m5 12 4 4L19 6" />,
    chevron: <path d="m9 18 6-6-6-6" />,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    eye: <><path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z" /><circle cx="12" cy="12" r="2.5" /></>,
    grid: <><rect x="4" y="4" width="6" height="6" rx="1" /><rect x="14" y="4" width="6" height="6" rx="1" /><rect x="4" y="14" width="6" height="6" rx="1" /><rect x="14" y="14" width="6" height="6" rx="1" /></>,
    home: <><path d="m3 11 9-7 9 7" /><path d="M5 10v10h14V10M9 20v-6h6v6" /></>,
    pause: <><path d="M8 6v12M16 6v12" /></>,
    play: <path d="m8 5 11 7-11 7V5Z" />,
    search: <><circle cx="11" cy="11" r="7" /><path d="m16 16 4 4" /></>,
    settings: <><circle cx="12" cy="12" r="3" /><path d="M19 13.5v-3l-2-.6-.7-1.7 1-1.8-2.1-2.1-1.8 1-1.7-.7-.6-2h-3l-.6 2-1.7.7-1.8-1-2.1 2.1 1 1.8-.7 1.7-2 .6v3l2 .6.7 1.7-1 1.8L4 19.7l1.8-1 1.7.7.6 2h3l.6-2 1.7-.7 1.8 1 2.1-2.1-1-1.8.7-1.7 2-.6Z" /></>,
    spark: <><path d="m12 2 1.5 6.5L20 10l-6.5 1.5L12 18l-1.5-6.5L4 10l6.5-1.5L12 2Z" /><path d="m19 16 .6 2.4L22 19l-2.4.6L19 22l-.6-2.4L16 19l2.4-.6L19 16Z" /></>,
    user: <><circle cx="12" cy="8" r="4" /><path d="M4 21c.8-4.2 3.4-6 8-6s7.2 1.8 8 6" /></>,
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

function Mark({ small = false }: { small?: boolean }) {
  return (
    <span className={`mark ${small ? "mark-small" : ""}`} aria-hidden="true">
      <svg viewBox="0 0 100 60">
        <path className="mark-lid" d="M3 30C17 12 34 10 50 17C66 10 83 12 97 30C83 48 66 50 50 43C34 50 17 48 3 30Z" />
        <path className="mark-row" d="M8 30H92" />
        <circle className="mark-core" cx="50" cy="30" r="9.5" />
        <circle className="mark-pupil" cx="50" cy="30" r="3" />
      </svg>
    </span>
  );
}

function KineticCursor() {
  const dotRef = useRef<HTMLSpanElement>(null);
  const ringRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (!finePointer.matches || reducedMotion.matches) return;

    let pointerX = window.innerWidth / 2;
    let pointerY = window.innerHeight / 2;
    let ringX = pointerX;
    let ringY = pointerY;
    let frame = 0;
    const onMove = (event: PointerEvent) => {
      pointerX = event.clientX;
      pointerY = event.clientY;
      dotRef.current?.style.setProperty("transform", `translate3d(${pointerX}px, ${pointerY}px, 0)`);
      const target = event.target as Element | null;
      ringRef.current?.classList.toggle(
        "cursor-hover",
        Boolean(target?.closest("button, a, [role='button'], select")),
      );
      ringRef.current?.classList.toggle(
        "cursor-text",
        Boolean(target?.closest("input, textarea, [contenteditable='true']")),
      );
      ringRef.current?.classList.toggle(
        "cursor-scan",
        Boolean(target?.closest("[data-cursor='scan']") && !target?.closest("button, a, [role='button'], select, input")),
      );
    };
    const onDown = () => ringRef.current?.classList.add("cursor-pressed");
    const onUp = () => ringRef.current?.classList.remove("cursor-pressed");
    const draw = () => {
      ringX += (pointerX - ringX) * 0.16;
      ringY += (pointerY - ringY) * 0.16;
      ringRef.current?.style.setProperty("transform", `translate3d(${ringX}px, ${ringY}px, 0)`);
      frame = window.requestAnimationFrame(draw);
    };

    document.documentElement.classList.add("kinetic-cursor");
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("pointerup", onUp);
    frame = window.requestAnimationFrame(draw);
    return () => {
      document.documentElement.classList.remove("kinetic-cursor");
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointerup", onUp);
      window.cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div className="kinetic-cursor-ui" aria-hidden="true">
      <span ref={ringRef} className="cursor-ring" />
      <span ref={dotRef} className="cursor-dot" />
    </div>
  );
}

function CinematicText({
  text,
  as = "h1",
  className = "",
  accentFrom,
  delay = 100,
}: {
  text: string;
  as?: "div" | "h1" | "h2";
  className?: string;
  accentFrom?: number;
  delay?: number;
}) {
  const elementRef = useRef<HTMLElement>(null);
  const [started, setStarted] = useState(false);
  const [count, setCount] = useState(0);
  const Tag = as;

  useEffect(() => {
    const element = elementRef.current;
    if (!element) return;
    if (!("IntersectionObserver" in window)) {
      setStarted(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      setStarted(true);
      observer.disconnect();
    }, { rootMargin: "0px 0px -12% 0px", threshold: 0.2 });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!started) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setCount(text.length);
      return;
    }
    setCount(0);
    let index = 0;
    let timer = 0;
    const typeNext = () => {
      index += 1;
      setCount(index);
      if (index < text.length) {
        timer = window.setTimeout(typeNext, 34 + (index * 13) % 32);
      }
    };
    timer = window.setTimeout(typeNext, delay);
    return () => window.clearTimeout(timer);
  }, [delay, started, text]);

  const visible = text.slice(0, count);
  const split = accentFrom === undefined ? visible.length : Math.min(accentFrom, visible.length);
  return (
    <Tag ref={elementRef as React.Ref<never>} className={`cinematic-type ${className}`} aria-label={text}>
      <span className="cinematic-type-content" aria-hidden="true">
        <span>{visible.slice(0, split)}</span>
        {visible.length > split && <span className="typed-accent">{visible.slice(split)}</span>}
        <i className={count === text.length ? "typing-cursor is-complete" : "typing-cursor"} />
      </span>
    </Tag>
  );
}

/* ---------- Landing: the KineticEye scroll sequence ---------- */

/** Shared framing for the awaken → perception handoff, so the closing iris ring lands exactly. */
function perceptionFrame(width: number, height: number) {
  const wide = width / Math.max(1, height) > 1.05;
  const vbW = wide ? 1600 : 900;
  const vbH = wide ? 900 : 1400;
  const scale = Math.min(width / vbW, height / vbH);
  // Wide layouts are centred; tall layouts sit at the bottom of the stage to leave room for captions.
  const centerY = wide ? height / 2 : height - (vbH * scale) / 2;
  return { wide, vbW, vbH, scale, centerY };
}

function PoseRig({ pose, arcRadius = 22, className = "" }: { pose: Pose; arcRadius?: number; className?: string }) {
  return (
    <g className={`pose-rig ${className}`}>
      {POSE_BONES.map(([a, b]) => {
        const p1 = pose[a] as Point;
        const p2 = pose[b] as Point;
        return <line key={`${a}-${b}`} data-bone={`${a}-${b}`} className="pose-bone" x1={p1[0]} y1={p1[1]} x2={p2[0]} y2={p2[1]} pathLength={1} />;
      })}
      <circle data-joint="head" className="pose-head" cx={pose.head[0]} cy={pose.head[1]} r={15} />
      <path data-arc="elbow" className="pose-arc" d={jointArc(pose.elbow, pose.shoulder, pose.wrist, arcRadius)} />
      {POSE_JOINTS.map((joint) => <circle key={joint} data-joint={joint} className="pose-joint" cx={pose[joint][0]} cy={pose[joint][1]} r={4.5} />)}
    </g>
  );
}

const eyePath = (width: number, height: number) => {
  const path = new Path2D();
  path.moveTo(width * .025, height * .5);
  path.bezierCurveTo(width * .17, height * .08, width * .36, height * .055, width * .5, height * .22);
  path.bezierCurveTo(width * .64, height * .055, width * .83, height * .08, width * .975, height * .5);
  path.bezierCurveTo(width * .83, height * .92, width * .64, height * .945, width * .5, height * .78);
  path.bezierCurveTo(width * .36, height * .945, width * .17, height * .92, width * .025, height * .5);
  path.closePath();
  return path;
};

function HeroEye({ onStart, activating }: { onStart: () => void; activating: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const anchorRef = useRef<HTMLDivElement>(null);
  const readoutRef = useRef<HTMLSpanElement>(null);
  const controlRef = useRef({ activating: false, engaged: false, request: () => {} });
  controlRef.current.activating = activating;

  useEffect(() => {
    if (activating) controlRef.current.request();
  }, [activating]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const anchor = anchorRef.current;
    const stage = canvas?.parentElement;
    const context = canvas?.getContext("2d");
    if (!canvas || !anchor || !stage || !context) return;
    const control = controlRef.current;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const light = window.matchMedia("(max-width: 720px)").matches || (navigator.hardwareConcurrency || 8) <= 4;
    const rows = light ? 15 : 19;
    const columns = light ? 27 : 39;
    const samplesX = light ? 44 : 64;
    const samplesY = light ? 24 : 34;
    const middleRow = (rows - 1) / 2;
    const middleColumn = (columns - 1) / 2;
    const eye = { x: 0, y: 0, w: 1, h: 1 };
    const pointer = { x: 0, y: 0, tx: 0, ty: 0, s: 0, ts: 0 };
    const bootStart = performance.now();
    let width = 1;
    let height = 1;
    let ratio = 1;
    let progress = 0;
    let frame = 0;
    let running = false;
    let blinkStart = -1;
    let close = 0;
    let blinkTimer = 0;
    let touchRelease = 0;
    let readout = "";

    const request = () => {
      if (running) return;
      running = true;
      frame = window.requestAnimationFrame(draw);
    };
    control.request = request;

    const draw = (now: number) => {
      running = false;
      const boot = reduced ? 1 : clamp((now - bootStart - 420) / 1500);
      let blink = 0;
      if (blinkStart >= 0) {
        const t = (now - blinkStart) / 380;
        if (t >= 1) blinkStart = -1;
        else blink = Math.pow(Math.sin(Math.PI * t), 1.3);
      }
      if (control.activating) close += (1 - close) * .15;
      const ease = reduced ? 1 : .13;
      pointer.x += (pointer.tx - pointer.x) * ease;
      pointer.y += (pointer.ty - pointer.y) * ease;
      pointer.s += (pointer.ts - pointer.s) * (reduced ? 1 : .1);

      const push = easeIn(progress);
      const zoom = 1 + push * 3.4;
      const lens = easeInOut(range(progress, .04, .85));
      const dark = easeInOut(range(progress, .7, .985));
      const squash = 1 - Math.max(blink, close) * .965;
      const w = eye.w;
      const h = eye.h;
      const cx0 = eye.x + w / 2;
      const cy0 = eye.y + h / 2;
      const cx = lerp(cx0, width / 2, push);
      const frameTarget = perceptionFrame(width, height);
      const cy = lerp(cy0, frameTarget.centerY, push);
      const local = { x: (pointer.x - cx) / zoom + w / 2, y: (pointer.y - cy) / (zoom * squash) + h / 2 };
      const radius = Math.min(w, h * 2.1) * .22;
      const strength = pointer.s * (1 - range(progress, .3, .75));
      const lineScale = (1 + (zoom - 1) * .3) / zoom;

      const warp = (x: number, y: number): [number, number, number] => {
        const dx = x - w / 2;
        const dy = y - h / 2;
        const r = Math.min(1, Math.hypot(dx / (w / 2), dy / (h / 2)));
        const bulge = 1 + lens * .32 * (1 - r * r);
        const bx = w / 2 + dx * bulge;
        const by = h / 2 + dy * bulge;
        const px = local.x - bx;
        const py = local.y - by;
        const distance = Math.hypot(px, py);
        const influence = distance < radius ? Math.pow(1 - distance / radius, 2) * strength : 0;
        return [bx + px * influence * .42, by + py * influence * .42, influence];
      };

      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);
      const covered = dark > .995;
      if (!covered) {
      context.save();
      context.translate(cx, cy);
      context.scale(zoom, zoom * squash);
      context.translate(-w / 2, -h / 2);
      const path = eyePath(w, h);
      const surface = context.createRadialGradient(w * .48, h * .43, 0, w * .5, h * .5, w * .52);
      surface.addColorStop(0, "#142422");
      surface.addColorStop(.48, "#0b1415");
      surface.addColorStop(1, "#030607");
      context.globalAlpha = .35 + boot * .65;
      context.fillStyle = surface;
      context.fill(path);
      context.globalAlpha = 1;
      context.save();
      context.clip(path);

      for (let row = 0; row < rows; row += 1) {
        const ratioY = row / (rows - 1);
        const reveal = clamp(boot * 1.7 - Math.abs(ratioY - .5) * 1.5);
        if (reveal <= 0) continue;
        const bright = row === middleRow || Math.abs(row - middleRow) === 3;
        context.beginPath();
        for (let i = 0; i < samplesX; i += 1) {
          const t = i / (samplesX - 1);
          const contour = Math.sin(t * Math.PI);
          const [x, y] = warp(t * w, h * (.13 + ratioY * .74) + (ratioY - .5) * contour * 18);
          if (i === 0) context.moveTo(x, y);
          else context.lineTo(x, y);
        }
        context.strokeStyle = bright ? `rgba(66,245,197,${(.5 + lens * .25) * reveal})` : `rgba(140,168,164,${(.2 + lens * .08) * reveal})`;
        context.lineWidth = (bright ? 1.15 : .7) * lineScale;
        context.stroke();
      }
      for (let column = 0; column < columns; column += 1) {
        const ratioX = column / (columns - 1);
        const reveal = clamp(boot * 1.7 - Math.abs(ratioX - .5) * 1.5);
        if (reveal <= 0) continue;
        const bright = column === middleColumn || Math.abs(column - middleColumn) === 6;
        context.beginPath();
        for (let i = 0; i < samplesY; i += 1) {
          const t = i / (samplesY - 1);
          const contour = Math.sin(t * Math.PI);
          const [x, y] = warp(w * (.035 + ratioX * .93) + (ratioX - .5) * contour * 25, t * h);
          if (i === 0) context.moveTo(x, y);
          else context.lineTo(x, y);
        }
        context.strokeStyle = bright ? `rgba(83,217,255,${.32 * reveal})` : `rgba(140,168,164,${.17 * reveal})`;
        context.lineWidth = (bright ? 1 : .65) * lineScale;
        context.stroke();
      }
      for (let row = 2; row < rows - 2; row += 3) {
        for (let column = 2; column < columns - 2; column += 4) {
          const reveal = clamp(boot * 1.4 - .3);
          if (reveal <= 0) continue;
          const [x, y, influence] = warp(w * (.035 + column / (columns - 1) * .93), h * (.13 + row / (rows - 1) * .74));
          context.beginPath();
          context.arc(x, y, (1.2 + influence * 2.4) * lineScale * 1.2, 0, Math.PI * 2);
          context.fillStyle = influence > .12 ? `rgba(78,255,207,${.38 + influence * .6})` : `rgba(130,160,156,${.3 * reveal})`;
          context.fill();
        }
      }
      const core = context.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, h * .28);
      core.addColorStop(0, `rgba(1,4,5,${.72 + lens * .25})`);
      core.addColorStop(.38, "rgba(5,18,18,.66)");
      core.addColorStop(.72, `rgba(20,106,91,${.3 + lens * .2})`);
      core.addColorStop(1, "rgba(66,245,197,0)");
      context.fillStyle = core;
      context.beginPath();
      context.arc(w / 2, h / 2, h * .28, 0, Math.PI * 2);
      context.fill();
      [.19, .235, .28].forEach((size, index) => {
        context.beginPath();
        context.arc(w / 2, h / 2, h * size * (.6 + boot * .4), 0, Math.PI * 2);
        context.strokeStyle = index === 1 ? `rgba(66,245,197,${(.5 + lens * .4) * boot})` : `rgba(83,217,255,${.2 * boot})`;
        context.lineWidth = (index === 1 ? 1.4 : .8) * lineScale;
        context.stroke();
      });
      context.restore();
      // Glow is a wide translucent stroke rather than shadowBlur, which is very costly on a zoomed path.
      if (boot < 1) context.setLineDash([w * 2.8 * easeOut(boot), w * 3]);
      context.strokeStyle = "rgba(66,245,197,.16)";
      context.lineWidth = 7 * lineScale;
      context.stroke(path);
      context.strokeStyle = "rgba(77,255,210,.8)";
      context.lineWidth = 1.6 * lineScale;
      context.stroke(path);
      context.restore();
      }

      if (dark > 0) {
        // The camera passes through the optical core: everything darkens except the iris ring and centre row,
        // which become the first frame of the perception engine.
        const { scale } = frameTarget;
        context.fillStyle = `rgba(5,8,8,${dark})`;
        context.fillRect(0, 0, width, height);
        const ringR = lerp(h * .235 * zoom, 150 * scale, easeInOut(range(progress, .78, 1)));
        context.beginPath();
        context.arc(cx, cy, ringR, 0, Math.PI * 2);
        context.strokeStyle = `rgba(66,245,197,${.35 + dark * .5})`;
        context.lineWidth = 1.4;
        context.stroke();
        context.beginPath();
        context.moveTo(0, cy);
        context.lineTo(width, cy);
        context.strokeStyle = `rgba(66,245,197,${dark * .75})`;
        context.lineWidth = 1.6;
        context.stroke();
      }

      anchor.style.transform = `translate3d(${((width / 2 - cx0) * push).toFixed(1)}px, ${((frameTarget.centerY - cy0) * push).toFixed(1)}px, 0) scale(${zoom.toFixed(3)})`;
      anchor.style.opacity = String(1 - range(progress, 0, .2));
      anchor.style.visibility = progress > .24 ? "hidden" : "";
      const nextReadout = strength > .02
        ? `X ${clamp(local.x / w).toFixed(3)} · Y ${clamp(local.y / h).toFixed(3)}`
        : "SURVEILLANCE / READY";
      if (nextReadout !== readout && readoutRef.current) {
        readout = nextReadout;
        readoutRef.current.textContent = nextReadout;
      }

      const settling =
        Math.abs(pointer.tx - pointer.x) > .08 ||
        Math.abs(pointer.ty - pointer.y) > .08 ||
        Math.abs(pointer.ts - pointer.s) > .004;
      if (!reduced && (boot < 1 || blinkStart >= 0 || (control.activating && close < .995) || settling)) request();
    };

    const resize = () => {
      width = Math.max(1, stage.clientWidth);
      height = Math.max(1, stage.clientHeight);
      ratio = Math.min(window.devicePixelRatio || 1, light ? 1.25 : 1.6);
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      eye.x = anchor.offsetLeft;
      eye.y = anchor.offsetTop;
      eye.w = Math.max(1, anchor.offsetWidth);
      eye.h = Math.max(1, anchor.offsetHeight);
      if (!pointer.s) {
        pointer.x = pointer.tx = eye.x + eye.w / 2;
        pointer.y = pointer.ty = eye.y + eye.h / 2;
      }
      request();
    };
    const scheduleBlink = () => {
      blinkTimer = window.setTimeout(() => {
        if (!control.engaged && !control.activating && progress < .04 && document.visibilityState === "visible") {
          blinkStart = performance.now();
          request();
        }
        scheduleBlink();
      }, 4800 + Math.random() * 2800);
    };
    const updatePointer = (event: PointerEvent) => {
      if (progress > .6) return;
      const bounds = stage.getBoundingClientRect();
      pointer.tx = event.clientX - bounds.left;
      pointer.ty = event.clientY - bounds.top;
      pointer.ts = 1;
      request();
    };
    const releasePointer = (event: PointerEvent) => {
      window.clearTimeout(touchRelease);
      const release = () => {
        pointer.ts = 0;
        request();
      };
      if (event.pointerType === "touch") touchRelease = window.setTimeout(release, 520);
      else release();
    };

    const observer = new ResizeObserver(resize);
    observer.observe(stage);
    let parked = false;
    const unsubscribe = subscribeScene("awaken", (value) => {
      progress = value;
      // Once the camera has passed through the iris the canvas is fully covered: release its layer.
      const park = value >= .999;
      if (park !== parked) {
        parked = park;
        canvas.style.visibility = park ? "hidden" : "";
      }
      if (!park) request();
    });
    resize();
    if (!reduced) scheduleBlink();
    stage.addEventListener("pointermove", updatePointer, { passive: true });
    stage.addEventListener("pointerdown", updatePointer, { passive: true });
    stage.addEventListener("pointerleave", releasePointer);
    stage.addEventListener("pointerup", releasePointer);
    return () => {
      observer.disconnect();
      unsubscribe();
      stage.removeEventListener("pointermove", updatePointer);
      stage.removeEventListener("pointerdown", updatePointer);
      stage.removeEventListener("pointerleave", releasePointer);
      stage.removeEventListener("pointerup", releasePointer);
      window.clearTimeout(blinkTimer);
      window.clearTimeout(touchRelease);
      window.cancelAnimationFrame(frame);
      control.request = () => {};
    };
  }, []);

  const engage = (value: boolean) => () => {
    controlRef.current.engaged = value;
  };

  return (
    <>
      <canvas ref={canvasRef} className="surveillance-grid" aria-hidden="true" />
      <div ref={anchorRef} className={`eye-anchor ${activating ? "is-activating" : ""}`} data-cursor="scan">
        <button
          className="pupil-start"
          onClick={onStart}
          onPointerEnter={engage(true)}
          onPointerLeave={engage(false)}
          onFocus={engage(true)}
          onBlur={engage(false)}
          disabled={activating}
          aria-label="Start your KineticEye journey"
        >
          <span>Start your<br />journey</span>
          <Icon name="arrow" size={17} />
        </button>
        <span className="eye-coordinate eye-coordinate-left">OPTICAL GRID / ACTIVE</span>
        <span ref={readoutRef} className="eye-coordinate eye-coordinate-right">SURVEILLANCE / READY</span>
        <div className="activation-tunnel" aria-hidden="true"><i /><i /><i /></div>
      </div>
    </>
  );
}

function AwakenScene({ onStart, onExplore, activating }: { onStart: () => void; onExplore: () => void; activating: boolean }) {
  return (
    <section className="scene scene-awaken" id="top" data-scene="awaken" data-pin data-static="0" data-chapter="awaken" aria-label="KineticEye introduction">
      <div className="scene-stage awaken-stage">
        <HeroEye onStart={onStart} activating={activating} />
        <div className="awaken-top">
          <div className="awaken-top-inner">
            <p className="awaken-kicker"><span>Motion intelligence system</span><i /><span>Optical core 01</span></p>
            <CinematicText text="KineticEye" as="div" className="hero-brand" accentFrom={7} delay={180} />
          </div>
        </div>
        <div className="awaken-bottom">
          <div className="awaken-bottom-inner">
            <h1 className="decoded"><span><span>Your movement.</span></span><span><span><em>Decoded.</em></span></span></h1>
            <p className="awaken-copy">KineticEye is designed to follow your joints, count each repetition and measure the angles behind your form—turning every set into feedback you can act on.</p>
            <div className="hero-actions">
              <Button onClick={onStart} icon="arrow" disabled={activating}>Start your journey</Button>
              <Button variant="secondary" onClick={onExplore}>Explore the technology</Button>
            </div>
          </div>
        </div>
        <div className="scroll-cue" aria-hidden="true"><span>Scroll to decode</span><i /></div>
      </div>
    </section>
  );
}

function perceptionGeometry(wide: boolean) {
  const vbW = wide ? 1600 : 900;
  const vbH = wide ? 900 : 1400;
  const cx = vbW / 2;
  const cy = vbH / 2;
  const pose = pushupPose(.62);
  const base = wide ? { tx: 454, ty: 202, s: 1.25 } : { tx: -91, ty: 301, s: 1.45 };
  const moved = wide ? { tx: 91, ty: 412, s: .72 } : { tx: 77, ty: 202, s: 1 };
  const horizon = wide ? 668 : 836;
  const rowTargets = wide ? [150, 250, 350, horizon, 712, 780, 880] : [240, 360, 480, horizon, 880, 950, 1060];
  const rows = rowTargets.map((target, i) => {
    const k = i - 3;
    return {
      a: sampleCurve((t) => [-60 + t * (vbW + 120), cy + k * (wide ? 78 : 96) + k * Math.sin(t * Math.PI) * 26], 40),
      b: sampleCurve((t) => [-60 + t * (vbW + 120), target], 40),
    };
  });
  const columns = Array.from({ length: 9 }, (_, i) => {
    const k = i - 4;
    return {
      a: sampleCurve((t) => [cx + k * (wide ? 170 : 110) + k * Math.sin(t * Math.PI) * 24, -40 + t * (vbH + 80)], 30),
      b: sampleCurve((t) => [lerp(cx + k * (wide ? 60 : 40), cx + k * (wide ? 300 : 170), t), lerp(horizon, vbH + 40, t)], 30),
    };
  });
  const graph = wide
    ? { x0: 740, x1: 1420, top: 340, bottom: 590, axis: 612, timeline: 655 }
    : { x0: 90, x1: 810, top: 750, bottom: 980, axis: 1000, timeline: 1045 };
  const yFor = (angle: number) => graph.bottom - ((angle - 85) / 75) * (graph.bottom - graph.top);
  const graphPoint = (u: number): Point => [lerp(graph.x0, graph.x1, u), yFor(demoAngle(u))];
  const curve = sampleCurve(graphPoint, 220);
  const markerU = [0, .125, .375, .625, .875, 1];
  return {
    wide,
    vbW,
    vbH,
    cx,
    cy,
    pose,
    base,
    moved,
    rows,
    columns,
    graph,
    yFor,
    graphPoint,
    sigA: resample(sampleCurve((t) => [-40 + t * (vbW + 80), cy], 20)),
    sigB: resample([pose.toe, pose.ankle, pose.knee, pose.hip, pose.shoulder, pose.elbow, pose.wrist]),
    sigC: resample(curve),
    area: `${toPath(curve)}L${graph.x1} ${graph.axis}L${graph.x0} ${graph.axis}Z`,
    markersC: markerU.map(graphPoint),
    labelSize: wide ? 9.5 : 15,
    textSize: wide ? 12 : 21,
    frame: wide ? [70, 112, 1530, 850] : [30, 70, 870, 1340],
  };
}

const JOINT_LABELS: Record<(typeof POSE_JOINTS)[number], [number, number, string]> = {
  ankle: [-36, 30, "ANKLE"],
  knee: [-26, -16, "KNEE"],
  hip: [-14, -22, "HIP"],
  shoulder: [-60, -24, "SHOULDER"],
  elbow: [-78, 10, "ELBOW"],
  wrist: [14, 22, "WRIST"],
};

function PerceptionScene() {
  const stageRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [wide, setWide] = useState(() => window.innerWidth / Math.max(1, window.innerHeight) > 1.05);
  const geo = useMemo(() => perceptionGeometry(wide), [wide]);

  useEffect(() => {
    const onResize = () => setWide(perceptionFrame(window.innerWidth, window.innerHeight).wide);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    const svg = svgRef.current;
    const stage = stageRef.current;
    if (!svg || !stage) return;
    const all = <T extends Element>(selector: string) => Array.from(svg.querySelectorAll<T>(selector));
    const one = <T extends Element>(selector: string) => svg.querySelector<T>(selector);
    const rows = all<SVGPathElement>("[data-row]");
    const columns = all<SVGPathElement>("[data-col]");
    const env = one<SVGGElement>("[data-k='env']");
    const ring = one<SVGCircleElement>("[data-k='ring']");
    const rig = one<SVGGElement>("[data-k='rig']");
    const bones = rig ? Array.from(rig.querySelectorAll<SVGLineElement>(".pose-bone")) : [];
    const joints = rig ? Array.from(rig.querySelectorAll<SVGCircleElement>(".pose-joint")) : [];
    const head = rig?.querySelector<SVGCircleElement>(".pose-head");
    const arc = rig?.querySelector<SVGPathElement>(".pose-arc");
    const guide = rig?.querySelector<SVGLineElement>(".body-line");
    const labels = all<SVGGElement>("[data-label]");
    const signature = all<SVGPathElement>("[data-k='sig']");
    const markers = all<SVGCircleElement>("[data-marker]");
    const graph = one<SVGGElement>("[data-k='graph']");
    const area = one<SVGPathElement>("[data-k='area']");
    const timeline = one<SVGLineElement>("[data-k='timeline']");
    const ticks = all<SVGGElement>("[data-tick]");
    const playhead = one<SVGGElement>("[data-k='playhead']");
    const playDot = one<SVGCircleElement>("[data-k='playdot']");
    const outputs = {
      angle: stage.querySelector("[data-out='angle']"),
      reps: stage.querySelector("[data-out='reps']"),
      phase: stage.querySelector("[data-out='phase']"),
    };
    const write = (element: Element | null, value: string) => {
      if (element && element.textContent !== value) element.textContent = value;
    };
    const world = (point: Point, t: { tx: number; ty: number; s: number }): Point => [t.tx + point[0] * t.s, t.ty + point[1] * t.s];
    let lastEnv = -1;

    const render = (p: number) => {
      const envT = easeInOut(range(p, .02, .24));
      if (envT !== lastEnv) {
        lastEnv = envT;
        rows.forEach((row, i) => row.setAttribute("d", toPath(mixPoints(geo.rows[i].a, geo.rows[i].b, envT))));
        columns.forEach((column, i) => column.setAttribute("d", toPath(mixPoints(geo.columns[i].a, geo.columns[i].b, envT))));
      }
      if (env) env.style.opacity = String(range(p, 0, .05) * (1 - .62 * range(p, .5, .66)));

      const moveT = easeInOut(range(p, .46, .66));
      const transform = {
        tx: lerp(geo.base.tx, geo.moved.tx, moveT),
        ty: lerp(geo.base.ty, geo.moved.ty, moveT),
        s: lerp(geo.base.s, geo.moved.s, moveT),
      };
      rig?.setAttribute("transform", `translate(${transform.tx.toFixed(1)} ${transform.ty.toFixed(1)}) scale(${transform.s.toFixed(4)})`);

      const ringT = easeInOut(range(p, 0, .18));
      const headPoint = world(geo.pose.head, geo.base);
      if (ring) {
        ring.setAttribute("cx", lerp(geo.cx, headPoint[0], ringT).toFixed(1));
        ring.setAttribute("cy", lerp(geo.cy, headPoint[1], ringT).toFixed(1));
        ring.setAttribute("r", lerp(150, 15 * geo.base.s, ringT).toFixed(1));
        ring.style.opacity = String(1 - range(p, .17, .2));
      }
      if (head) head.style.opacity = String(range(p, .16, .19));
      joints.forEach((joint, i) => {
        joint.style.opacity = String(range(p, .1 + i * .03, .14 + i * .03) * (1 - .5 * moveT));
      });
      bones.forEach((bone, i) => {
        bone.style.strokeDashoffset = String(1 - range(p, .13 + i * .026, .22 + i * .026));
      });
      if (arc) arc.style.opacity = String(range(p, .3, .36));
      if (guide) guide.style.opacity = String(range(p, .32, .38) * (1 - moveT));
      labels.forEach((label, i) => {
        label.style.opacity = String(range(p, .18 + i * .024, .22 + i * .024) * (1 - range(p, .44, .5)));
      });

      const t1 = easeInOut(range(p, .05, .32));
      const t2 = easeInOut(range(p, .5, .72));
      const body = transformPoints(geo.sigB, transform.tx, transform.ty, transform.s);
      const points = t2 > 0 ? mixPoints(body, geo.sigC, t2) : mixPoints(geo.sigA, body, t1);
      const d = toPath(points);
      signature.forEach((path) => path.setAttribute("d", d));

      markers.forEach((marker, i) => {
        const point = mixPoint(world(geo.pose[POSE_JOINTS[i]], transform), geo.markersC[i], t2);
        marker.setAttribute("cx", point[0].toFixed(1));
        marker.setAttribute("cy", point[1].toFixed(1));
        marker.style.opacity = String(range(p, .47, .52));
      });

      if (graph) graph.style.opacity = String(range(p, .6, .7));
      if (area) area.style.opacity = String(range(p, .7, .78));
      const played = range(p, .72, .94);
      if (timeline) timeline.style.strokeDashoffset = String(1 - played);
      const head2 = geo.graphPoint(played);
      playhead?.setAttribute("transform", `translate(${head2[0].toFixed(1)} 0)`);
      playDot?.setAttribute("cy", head2[1].toFixed(1));
      if (playhead) playhead.style.opacity = String(range(p, .72, .74));
      const reps = played >= 1 ? 4 : Math.floor(played * 4 + 1e-6);
      ticks.forEach((tick, k) => tick.classList.toggle("is-hit", played >= (k + 1) / 4 - 1e-6));
      const cycle = (played * 4) % 1;
      write(outputs.angle, `${Math.round(demoAngle(played))}°`);
      write(outputs.reps, String(reps).padStart(2, "0"));
      write(outputs.phase, played <= 0 || played >= 1 || cycle < .06 || cycle > .94 ? "Top" : cycle < .5 ? "Lowering" : "Pressing");
    };
    return subscribeScene("perception", render);
  }, [geo]);

  const [fx0, fy0, fx1, fy1] = geo.frame;
  const bracket = 34;
  const bodyLine = { a: geo.pose.ankle, b: geo.pose.shoulder };

  return (
    <section className="scene scene-perception" id="perception" data-scene="perception" data-pin data-overlap data-chapter="perception" aria-labelledby="perception-title">
      <div ref={stageRef} className={`scene-stage perception-stage ${wide ? "is-wide" : "is-tall"}`} data-cursor="scan">
        <svg ref={svgRef} className="perception-svg" viewBox={`0 0 ${geo.vbW} ${geo.vbH}`} preserveAspectRatio={wide ? "xMidYMid meet" : "xMidYMax meet"} aria-hidden="true">
          <g data-k="env" className="cv-env">
            {geo.rows.map((row, i) => <path key={`r${i}`} data-row={i} className={i === 3 ? "cv-line cv-horizon" : "cv-line"} d={toPath(row.a)} />)}
            {geo.columns.map((column, i) => <path key={`c${i}`} data-col={i} className="cv-line cv-column" d={toPath(column.a)} />)}
            <path className="cv-bracket" d={`M${fx0} ${fy0 + bracket}V${fy0}H${fx0 + bracket}M${fx1 - bracket} ${fy0}H${fx1}V${fy0 + bracket}M${fx1} ${fy1 - bracket}V${fy1}H${fx1 - bracket}M${fx0 + bracket} ${fy1}H${fx0}V${fy1 - bracket}`} />
            <text className="cv-meta" x={fx0 + 8} y={fy1 - 12} fontSize={geo.textSize * .8}>CAM 01 · SIDE VIEW · 30 FPS</text>
          </g>
          <circle data-k="ring" className="cv-ring" cx={geo.cx} cy={geo.cy} r={150} />
          <g data-k="graph" className="cv-graph" style={{ opacity: 0 }}>
            {[90, 125, 160].map((angle) => (
              <g key={angle}>
                <line className="graph-grid" x1={geo.graph.x0} x2={geo.graph.x1} y1={geo.yFor(angle)} y2={geo.yFor(angle)} />
                <text className="graph-label" x={geo.graph.x0 - 10} y={geo.yFor(angle) + 4} fontSize={geo.textSize} textAnchor="end">{angle}°</text>
              </g>
            ))}
            <line className="graph-axis" x1={geo.graph.x0} x2={geo.graph.x1} y1={geo.graph.axis} y2={geo.graph.axis} />
            <text className="graph-title" x={geo.graph.x0} y={geo.graph.top - 26} fontSize={geo.textSize}>ELBOW ANGLE · DEGREES · SAMPLE SET</text>
            <path data-k="area" className="graph-area" d={geo.area} />
            <line className="timeline-track" x1={geo.graph.x0} x2={geo.graph.x1} y1={geo.graph.timeline} y2={geo.graph.timeline} />
            <line data-k="timeline" className="timeline-fill" x1={geo.graph.x0} x2={geo.graph.x1} y1={geo.graph.timeline} y2={geo.graph.timeline} pathLength={1} />
            {[1, 2, 3, 4].map((k) => {
              const x = lerp(geo.graph.x0, geo.graph.x1, k / 4);
              return (
                <g key={k} data-tick={k} className="timeline-tick">
                  <line x1={x} x2={x} y1={geo.graph.timeline - 9} y2={geo.graph.timeline + 9} />
                  <text x={x} y={geo.graph.timeline + 30} fontSize={geo.textSize * .85} textAnchor="middle">REP {k}</text>
                </g>
              );
            })}
            <g data-k="playhead" className="graph-playhead">
              <line x1={0} x2={0} y1={geo.graph.top - 8} y2={geo.graph.timeline} />
              <circle data-k="playdot" cx={0} cy={geo.graph.top} r={wide ? 6 : 9} />
            </g>
          </g>
          <g data-k="rig" className="cv-rig" transform={`translate(${geo.base.tx} ${geo.base.ty}) scale(${geo.base.s})`}>
            <line className="body-line" style={{ opacity: 0 }} x1={bodyLine.a[0]} y1={bodyLine.a[1]} x2={bodyLine.b[0]} y2={bodyLine.b[1]} />
            <PoseRig pose={geo.pose} />
            {POSE_JOINTS.map((joint) => {
              const [dx, dy, label] = JOINT_LABELS[joint];
              const point = geo.pose[joint];
              const normal = [(geo.base.tx + point[0] * geo.base.s) / geo.vbW, (geo.base.ty + point[1] * geo.base.s) / geo.vbH];
              return (
                <g key={joint} data-label={joint} className="joint-label" style={{ opacity: 0 }}>
                  <line x1={point[0]} y1={point[1]} x2={point[0] + dx * .55} y2={point[1] + dy * .55} />
                  <text x={point[0] + dx} y={point[1] + dy} fontSize={geo.labelSize}>{label}</text>
                  <text className="joint-coord" x={point[0] + dx} y={point[1] + dy + geo.labelSize * 1.15} fontSize={geo.labelSize * .78}>{normal[0].toFixed(3)} · {normal[1].toFixed(3)}</text>
                </g>
              );
            })}
            <g data-label="angle" className="joint-label angle-label" style={{ opacity: 0 }}>
              <text x={geo.pose.elbow[0] + 16} y={geo.pose.elbow[1] - 14} fontSize={geo.labelSize * 1.5}>{Math.round(geo.pose.elbowAngle)}°</text>
            </g>
          </g>
          <path data-k="sig" className="signature-glow" d={toPath(geo.sigA)} />
          <path data-k="sig" className="signature-line" d={toPath(geo.sigA)} />
          {POSE_JOINTS.map((joint) => <circle key={joint} data-marker={joint} className="signature-marker" cx={0} cy={0} r={wide ? 6 : 9} style={{ opacity: 0 }} />)}
        </svg>

        <div className="perception-chrome" aria-hidden="true">
          <span className="demo-chip"><i /> Sample data · Demonstration</span>
          <ol className="decode-rail">
            {[["Human movement", 0], ["Joint tracking", .14], ["Analysis", .52], ["Understanding", .88]].map(([label, at], i) => (
              <li key={label} style={{ "--at": at } as React.CSSProperties}><span>0{i + 1}</span>{label}</li>
            ))}
          </ol>
        </div>

        <div className="perception-caption caption-perception">
          <p className="section-index">02 — PERCEPTION</p>
          <h2 id="perception-title" className="wipe-title"><span>Effort tells half the story.</span><span>Movement tells the rest.</span></h2>
          <p>Training without feedback leaves progress to guesswork. KineticEye is designed to make movement visible through repetition counting, joint-angle measurement and personal session records.</p>
          <div className="metric-line"><span><strong>1</strong><small>camera</small></span><span><strong>0</strong><small>wearables</small></span><span><strong>100%</strong><small>your pace</small></span></div>
        </div>
        <div className="perception-caption caption-analysis">
          <p className="section-index">03 — ANALYSIS</p>
          <h2 className="wipe-title"><span>One lens.</span><span>A clearer practice.</span></h2>
          <p>A focused toolkit for understanding your training—designed around what can be measured, explained and improved.</p>
        </div>
        <div className="analysis-panels">
          <article style={{ "--at": .6 } as React.CSSProperties}>
            <span className="feature-no">01 · MOTION BECOMES SIGNAL</span>
            <strong data-out="angle">158°</strong>
            <p>Pose landmarks and joint relationships, read as a continuous signal.</p>
          </article>
          <article style={{ "--at": .66 } as React.CSSProperties}>
            <span className="feature-no">02 · COUNT WITH CONFIDENCE</span>
            <strong><span data-out="reps">00</span><small> / 04</small></strong>
            <p>Each completed repetition and current phase, at a glance.</p>
          </article>
          <article style={{ "--at": .72 } as React.CSSProperties}>
            <span className="feature-no">03 · PROGRESS, IN CONTEXT</span>
            <strong data-out="phase">Top</strong>
            <p>Real session records over time—not vanity metrics or invented scores.</p>
          </article>
        </div>
      </div>
    </section>
  );
}

const METHOD_STEPS: [string, string, string, string][] = [
  ["01", "Set your frame", "Choose an exercise, check your space and grant camera access only when you are ready.", "Prepare"],
  ["02", "Follow your movement", "Keep the live count, phase and essential alignment cues visible without distraction.", "Move"],
  ["03", "Review what happened", "Finish with a useful session record and a direct path into your progress history.", "Understand"],
];
const RECORD_BARS = [48, 62, 70, 66, 78, 74, 84, 80];

function MethodScene({ navigate }: { navigate: (screen: Screen) => void }) {
  const stageRef = useRef<HTMLDivElement>(null);
  const moveRigRef = useRef<SVGGElement>(null);
  const ghost = useMemo(() => pushupPose(0), []);
  const recordPath = useMemo(
    () => toPath(sampleCurve((u) => [40 + u * 720, 200 - (DEMO_TOP_ANGLE - demoAngle(u)) * 1.9], 160)),
    [],
  );

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const visuals = Array.from(stage.querySelectorAll<HTMLElement>(".method-visual"));
    const steps = Array.from(stage.querySelectorAll<HTMLElement>(".steps article"));
    const checks = Array.from(stage.querySelectorAll<HTMLElement>(".frame-check li"));
    const recordLine = stage.querySelector<SVGPathElement>("[data-k='record-line']");
    const thread = stage.querySelector<SVGLineElement>(".thread-fill");
    const bars = Array.from(stage.querySelectorAll<SVGRectElement>(".record-bar"));
    const out = (key: string) => stage.querySelector(`[data-out='${key}']`);
    const outputs = { reps: out("move-reps"), angle: out("move-angle"), phase: out("move-phase"), chapter: out("method-chapter") };
    const write = (element: Element | null, value: string) => {
      if (element && element.textContent !== value) element.textContent = value;
    };
    let active = -1;
    return subscribeScene("method", (p) => {
      const isStatic = motionState.static;
      const position = p * 3;
      if (thread) thread.style.strokeDashoffset = String(1 - p);
      visuals.forEach((visual, i) => {
        const d = position - (i + .5);
        const presence = isStatic ? 1 : clamp(1 - (Math.abs(d) - .3) / .42);
        const depth = 1 - presence;
        const scale = isStatic ? 1 : d > 0 ? 1 - depth * .14 : 1 + depth * .05;
        const y = isStatic ? 0 : d > 0 ? -depth * 54 : depth * 70;
        visual.style.opacity = presence.toFixed(3);
        visual.style.transform = `translate3d(0, ${y.toFixed(1)}px, 0) scale(${scale.toFixed(4)})`;
        visual.style.visibility = presence < .01 ? "hidden" : "visible";
      });
      const index = Math.min(2, Math.floor(clamp(position, 0, 2.999)));
      if (index !== active) {
        active = index;
        steps.forEach((step, i) => step.classList.toggle("active-step", i === index));
        stage.dataset.active = String(index);
        write(outputs.chapter, METHOD_STEPS[index][3]);
      }
      const prepare = isStatic ? 1 : clamp(position);
      checks.forEach((check, i) => check.classList.toggle("is-done", prepare > .32 + i * .17));
      const move = isStatic ? .25 : clamp(position - 1);
      const depth = (1 - Math.cos(2 * Math.PI * 2 * move)) / 2;
      const pose = pushupPose(depth);
      applyPose(moveRigRef.current, pose);
      const completed = Math.min(2, Math.floor(move * 2 + 1e-6));
      write(outputs.reps, String(6 + completed).padStart(2, "0"));
      write(outputs.angle, `${Math.round(pose.elbowAngle)}°`);
      write(outputs.phase, depth < .08 ? "Top" : Math.sin(2 * Math.PI * 2 * move) > 0 ? "Lowering" : "Pressing");
      const understand = isStatic ? 1 : clamp(position - 2);
      if (recordLine) recordLine.style.strokeDashoffset = String(1 - easeOut(range(understand, .02, .62)));
      bars.forEach((bar, i) => {
        bar.style.transform = `scaleY(${easeOut(range(understand, .08 + i * .045, .3 + i * .045)).toFixed(3)})`;
      });
    });
  }, []);

  const focusStep = (i: number) => jumpToScene("method", (i + .5) / 3);

  return (
    <section className="scene scene-method" id="method" data-scene="method" data-pin data-chapter="method" aria-labelledby="method-title">
      <div ref={stageRef} className="scene-stage method-stage">
        <div className="method-depth" aria-hidden="true">
          <svg className="method-thread" viewBox="0 0 1000 40" preserveAspectRatio="none">
            <line className="thread-track" x1="0" x2="1000" y1="20" y2="20" />
            <line className="thread-fill" x1="0" x2="1000" y1="20" y2="20" pathLength={1} />
          </svg>
        </div>
        <div className="method-copy">
          <p className="section-index">04 — YOUR SESSION</p>
          <CinematicText as="h2" text={"Prepare.\nMove.\nUnderstand."} />
        </div>
        <div className="method-visuals" aria-hidden="true">
          <span className="method-ghost-word" data-out="method-chapter">Prepare</span>
          <div className="method-visual visual-prepare">
            <div className="visual-tag"><span>01</span> Prepare · Frame check</div>
            <svg viewBox="0 0 800 440">
              <path className="frame-bracket" d="M40 90V40H90M710 40H760V90M760 350V400H710M90 400H40V350" />
              <rect className="frame-box" x="96" y="200" width="560" height="176" />
              <line className="floor-line" x1="60" x2="740" y1="362" y2="362" />
              <line className="guide-line" x1="60" x2="740" y1="300" y2="300" />
              <text className="guide-text" x="740" y="290" textAnchor="end">CAMERA · HIP HEIGHT</text>
              <PoseRig pose={ghost} className="pose-ghost" />
              <path className="measure-line" d="M96 412H656M96 404V420M656 404V420" />
              <text className="guide-text" x="376" y="436" textAnchor="middle">FULL BODY · SIDE-ON · ~2.4 M</text>
            </svg>
            <ul className="frame-check">
              <li><Icon name="check" size={14} /> Full body in frame</li>
              <li><Icon name="check" size={14} /> Camera at hip height</li>
              <li><Icon name="check" size={14} /> Light in front of you</li>
            </ul>
          </div>
          <div className="method-visual visual-move">
            <div className="visual-tag"><span>02</span> Move · Simulated tracking</div>
            <svg viewBox="40 170 700 220">
              <line className="floor-line" x1="60" x2="740" y1="362" y2="362" />
              <g ref={moveRigRef}><PoseRig pose={ghost} /></g>
            </svg>
            <div className="move-readouts">
              <span><small>Repetitions</small><b data-out="move-reps">06</b></span>
              <span><small>Elbow</small><b data-out="move-angle">158°</b></span>
              <span><small>Phase</small><b data-out="move-phase">Top</b></span>
            </div>
          </div>
          <div className="method-visual visual-understand">
            <div className="visual-tag"><span>03</span> Understand · Sample session record</div>
            <div className="record-stats">
              <span><small>Total reps</small><b>24</b></span>
              <span><small>Duration</small><b>12:42</b></span>
              <span><small>Avg. elbow depth</small><b>92°</b></span>
            </div>
            <svg viewBox="0 0 800 240" className="record-chart">
              {[60, 120, 180].map((y) => <line key={y} className="graph-grid" x1="40" x2="760" y1={y} y2={y} />)}
              {RECORD_BARS.map((value, i) => <rect key={i} className="record-bar" x={58 + i * 88} y={220 - value * 1.1} width="52" height={value * 1.1} />)}
              <path data-k="record-line" className="record-line" d={recordPath} pathLength={1} />
            </svg>
            <p className="record-note"><Icon name="spark" size={16} /> Saved as a baseline. Complete another session to unlock comparisons.</p>
          </div>
        </div>
        <div className="method-foot">
          <p>Every workout follows a calm, deliberate rhythm, keeping the camera, controls and measurements exactly where you expect them.</p>
          <Button variant="secondary" onClick={() => navigate("prepare")} icon="arrow">Preview a workout</Button>
        </div>
        <div className="steps">
          {METHOD_STEPS.map((step, i) => (
            <article
              tabIndex={0}
              role="button"
              key={step[0]}
              className={i === 0 ? "active-step" : ""}
              onClick={() => focusStep(i)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  focusStep(i);
                }
              }}
              aria-label={`${step[3]}: ${step[1]}`}
            >
              <span>{step[0]}</span>
              <em className="step-chip">{step[3]}</em>
              <div><h3>{step[1]}</h3><p>{step[2]}</p></div>
              <Icon name="chevron" />
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

const INTERFACE_REPS = 4;
function interfaceMotion(u: number) {
  const scaled = clamp(u) * INTERFACE_REPS;
  const rep = Math.min(INTERFACE_REPS - 1, Math.floor(scaled));
  const f = u >= 1 ? 1 : scaled - rep;
  const depth = (1 - Math.cos(2 * Math.PI * f)) / 2;
  const sag = rep === 2 ? Math.sin(Math.PI * f) : 0;
  return { depth, sag, rep, f };
}

function InterfaceScene({ navigate }: { navigate: (screen: Screen) => void }) {
  const stageRef = useRef<HTMLDivElement>(null);
  const rigRef = useRef<SVGGElement>(null);
  const start = useMemo(() => pushupPose(0), []);
  const signal = useMemo(
    () => sampleCurve((u) => {
      const motion = interfaceMotion(u);
      return [u * 300, 104 - (pushupPose(motion.depth, motion.sag).elbowAngle - 80) * 1.12] as Point;
    }, 200),
    [],
  );

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const q = <T extends Element>(selector: string) => stage.querySelector<T>(selector);
    const angleText = q<SVGTextElement>("[data-k='angle-text']");
    const box = q<SVGRectElement>("[data-k='box']");
    const bodyLine = q<SVGLineElement>("[data-k='body-line']");
    const graph = q<SVGPathElement>("[data-k='signal']");
    const graphDot = q<SVGCircleElement>("[data-k='signal-dot']");
    const fill = q<HTMLElement>("[data-k='scrub-fill']");
    const feedback = q<HTMLElement>(".device-feedback");
    const out = (key: string) => stage.querySelector(`[data-out='${key}']`);
    const outputs = { reps: out("reps"), angle: out("angle"), phase: out("phase"), cue: out("cue"), time: out("time") };
    const write = (element: Element | null, value: string) => {
      if (element && element.textContent !== value) element.textContent = value;
    };
    return subscribeScene("interface", (p) => {
      const u = motionState.static ? .62 : range(p, .2, .94);
      const motion = interfaceMotion(u);
      const pose = pushupPose(motion.depth, motion.sag);
      applyPose(rigRef.current, pose, 26);
      angleText?.setAttribute("x", (pose.elbow[0] - 92).toFixed(1));
      angleText?.setAttribute("y", (pose.elbow[1] + 6).toFixed(1));
      if (angleText) angleText.textContent = `${Math.round(pose.elbowAngle)}°`;
      const xs = [pose.toe[0], pose.head[0] + 16];
      const ys = [pose.head[1] - 18, pose.toe[1] + 4];
      box?.setAttribute("x", (xs[0] - 14).toFixed(1));
      box?.setAttribute("y", (ys[0] - 10).toFixed(1));
      box?.setAttribute("width", (xs[1] - xs[0] + 28).toFixed(1));
      box?.setAttribute("height", (ys[1] - ys[0] + 20).toFixed(1));
      bodyLine?.setAttribute("x1", pose.ankle[0].toFixed(1));
      bodyLine?.setAttribute("y1", pose.ankle[1].toFixed(1));
      bodyLine?.setAttribute("x2", pose.shoulder[0].toFixed(1));
      bodyLine?.setAttribute("y2", pose.shoulder[1].toFixed(1));
      const warning = motion.sag > .3;
      feedback?.classList.toggle("is-warning", warning);
      bodyLine?.classList.toggle("is-warning", warning);
      write(outputs.cue, warning ? "Hips dropping — brace your core" : "Body line aligned");
      const completed = u >= 1 ? INTERFACE_REPS : motion.rep;
      write(outputs.reps, String(completed).padStart(2, "0"));
      write(outputs.angle, `${Math.round(pose.elbowAngle)}°`);
      write(outputs.phase, motion.depth < .06 ? "Top position" : motion.f < .5 ? "Lowering" : "Pressing up");
      write(outputs.time, `00:${(u * 16).toFixed(1).padStart(4, "0")}`);
      if (graph) graph.style.strokeDashoffset = String(1 - u);
      const point = signal[Math.round(u * (signal.length - 1))];
      graphDot?.setAttribute("cx", point[0].toFixed(1));
      graphDot?.setAttribute("cy", point[1].toFixed(1));
      if (fill) fill.style.transform = `scaleX(${u.toFixed(4)})`;
    });
  }, []);

  return (
    <section className="scene scene-interface" id="interface" data-scene="interface" data-pin data-chapter="interface" aria-labelledby="interface-title">
      <div ref={stageRef} className="scene-stage interface-stage">
        <div className="interface-copy">
          <p className="section-index">05 — THE INTERFACE</p>
          <h2 id="interface-title">Feedback at the speed of movement.</h2>
          <p>A preview of a KineticEye session: pose overlay, elbow angle, repetition count and form cues in one calm view. Scroll to scrub through a sample set.</p>
          <ul className="interface-legend">
            {[["Pose overlay", .08], ["Joint angles", .13], ["Repetition count", .18], ["Form feedback", .23]].map(([label, at]) => (
              <li key={label} style={{ "--at": at } as React.CSSProperties}><i />{label}</li>
            ))}
          </ul>
          <div className="interface-actions">
            <Button onClick={() => navigate("prepare")} icon="arrow">Preview a workout</Button>
            <Button variant="ghost" onClick={() => navigate("library")}>Exercise library</Button>
          </div>
        </div>
        <div className="interface-device" data-cursor="scan">
          <div className="device-bar">
            <span className="workout-title"><i /> Push-up · Sample set</span>
            <span className="device-flag">Demonstration · simulated tracking</span>
            <span className="device-time" data-out="time">00:00.0</span>
          </div>
          <div className="device-camera">
            <svg viewBox="40 150 720 250" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
              <g className="layer" style={{ "--at": .02 } as React.CSSProperties}>
                {[300, 330, 362, 386].map((y) => <line key={y} className="camera-grid" x1="40" x2="760" y1={y} y2={y} />)}
                {[-3, -2, -1, 0, 1, 2, 3].map((k) => <line key={k} className="camera-grid" x1={400 + k * 60} y1="300" x2={400 + k * 150} y2="400" />)}
                <path className="frame-bracket" d="M58 194V168H84M716 168H742V194M742 360V386H716M84 386H58V360" />
              </g>
              <g className="layer" style={{ "--at": .08 } as React.CSSProperties}>
                <rect data-k="box" className="track-box" x="100" y="210" width="580" height="160" />
                <line data-k="body-line" className="body-line" x1={start.ankle[0]} y1={start.ankle[1]} x2={start.shoulder[0]} y2={start.shoulder[1]} />
                <g ref={rigRef}><PoseRig pose={start} arcRadius={26} /></g>
              </g>
              <g className="layer" style={{ "--at": .13 } as React.CSSProperties}>
                <text data-k="angle-text" className="angle-readout" x="470" y="310">158°</text>
              </g>
            </svg>
            <span className="detect-chip layer" style={{ "--at": .08 } as React.CSSProperties}><i /> Pose detected · 6 landmarks</span>
          </div>
          <aside className="device-side">
            <div className="device-stat layer" style={{ "--at": .18 } as React.CSSProperties}><small>Repetitions</small><strong data-out="reps">00</strong></div>
            <div className="device-stat layer" style={{ "--at": .13 } as React.CSSProperties}><small>Elbow angle</small><strong data-out="angle">158°</strong></div>
            <div className="device-stat layer" style={{ "--at": .16 } as React.CSSProperties}><small>Phase</small><strong data-out="phase">Top position</strong></div>
            <div className="device-feedback layer" style={{ "--at": .23 } as React.CSSProperties}><small>Form cue</small><span data-out="cue">Body line aligned</span></div>
            <div className="device-signal layer" style={{ "--at": .2 } as React.CSSProperties}>
              <small>Elbow signal</small>
              <svg viewBox="-4 -4 308 118" preserveAspectRatio="none" aria-hidden="true">
                <path className="signal-track" d={toPath(signal)} />
                <path data-k="signal" className="signal-line" d={toPath(signal)} pathLength={1} />
                <circle data-k="signal-dot" className="signal-dot" cx="0" cy={signal[0][1]} r="3.5" />
              </svg>
            </div>
          </aside>
          <div className="device-scrub layer" style={{ "--at": .2 } as React.CSSProperties}>
            <span><i data-k="scrub-fill" />{[1, 2, 3].map((k) => <b key={k} style={{ left: `${k * 25}%` }} />)}</span>
          </div>
        </div>
      </div>
    </section>
  );
}

function PracticeSection({ navigate }: { navigate: (screen: Screen) => void }) {
  return (
    <section className="practice" id="practice" data-scene="practice" data-chapter="practice">
      <div className="motion-marquee" aria-label="KineticEye training principles">
        <div className="marquee-track">
          {[0, 1].map((set) => (
            <div className="marquee-sequence" key={set} aria-hidden={set === 1}>
              {["Move with purpose", "Track every rep", "Measure your form", "Understand your movement", "Build consistency", "Train with precision", "See your progress"].map((phrase) => <span key={`${set}-${phrase}`}>{phrase}<i /></span>)}
            </div>
          ))}
        </div>
      </div>
      <div className="eye-section section-pad">
        <div className="eye-rings reveal"><Mark /><span className="ring-label">THE EYE / PREVIEW</span></div>
        <div className="eye-copy reveal">
          <p className="section-index">06 — INTELLIGENCE, WITH CONTEXT</p>
          <CinematicText as="h2" text="Meet The Eye." />
          <p>A calm interpretation layer planned to help explain movement patterns and session trends. It clearly separates measured records from future AI-assisted guidance.</p>
          <div className="preview-pill"><Icon name="spark" /><span><b>Planned capability</b> No AI analysis is generated in this prototype.</span></div>
          <Button variant="secondary" onClick={() => navigate("eye")}>Explore The Eye</Button>
        </div>
      </div>
      <div className="library-preview section-pad">
        <div className="section-heading reveal">
          <div><p className="section-index">BUILD YOUR PRACTICE</p><CinematicText as="h2" text="Start where you are." /></div>
          <Button variant="secondary" onClick={() => navigate("library")} icon="arrow">View exercise library</Button>
        </div>
        <div className="exercise-strip">
          <article className="exercise-photo reveal"><img src={PHOTO} alt="Athlete demonstrating a push-up" /><span className="status-supported">Tracking supported</span><div><p>UPPER BODY · FOUNDATIONAL</p><h3>Push-up</h3></div></article>
          <article className="exercise-outline squat reveal"><span className="status-supported">Tracking supported</span><div><p>LOWER BODY · FOUNDATIONAL</p><h3>Bodyweight squat</h3></div></article>
          <article className="exercise-outline lunge reveal"><span className="status-planned">Planned</span><div><p>LOWER BODY · BALANCE</p><h3>Reverse lunge</h3></div></article>
        </div>
      </div>
    </section>
  );
}

function FinalScene({ onStart, navigate, activating }: { onStart: () => void; navigate: (screen: Screen) => void; activating: boolean }) {
  const svgRef = useRef<SVGSVGElement>(null);
  const geo = useMemo(() => {
    const { upper, lower } = almondContours(500, 250, 360);
    const pose = pushupPose(.45);
    return {
      upper,
      lower,
      fragments: [
        {
          label: "TRACKING GRID",
          at: [70, 86] as Point,
          from: resample(sampleCurve((t) => [60 + t * 880, 120 - Math.sin(t * Math.PI) * 44], 80)),
          to: resample(upper),
        },
        {
          label: "JOINT CHAIN",
          at: [110, 446] as Point,
          from: resample(transformPoints([pose.toe, pose.ankle, pose.knee, pose.hip, pose.shoulder, pose.elbow, pose.wrist], 40, 300, .72)),
          to: resample(lower),
        },
        {
          label: "ANGLE SIGNAL",
          at: [560, 430] as Point,
          from: resample(sampleCurve((u) => [560 + u * 390, 560 - ((demoAngle(u) - 85) / 75) * 110], 160)),
          to: resample(sampleCurve((t) => [500 + 34 * Math.cos(Math.PI + t * Math.PI * 2), 250 + 34 * Math.sin(Math.PI + t * Math.PI * 2)], 90)),
        },
      ],
    };
  }, []);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const paths = Array.from(svg.querySelectorAll<SVGPathElement>("[data-fragment]"));
    const labels = Array.from(svg.querySelectorAll<SVGTextElement>("[data-fragment-label]"));
    const core = svg.querySelector<SVGCircleElement>("[data-k='core']");
    const pulse = svg.querySelector<SVGCircleElement>("[data-k='pulse']");
    const symbol = svg.querySelector<SVGGElement>("[data-k='symbol']");
    return subscribeScene("final", (p) => {
      const t = easeInOut(range(p, .04, .46));
      paths.forEach((path) => {
        const fragment = geo.fragments[Number(path.dataset.fragment)];
        path.setAttribute("d", toPath(mixPoints(fragment.from, fragment.to, t)));
      });
      labels.forEach((label) => {
        label.style.opacity = String(1 - range(p, .04, .2));
      });
      const settle = range(p, .44, .54);
      if (core) core.style.opacity = String(settle);
      if (symbol) symbol.style.setProperty("--settle", settle.toFixed(3));
      const wave = range(p, .46, .78);
      if (pulse) {
        pulse.setAttribute("r", (34 + easeOut(wave) * 300).toFixed(1));
        pulse.style.opacity = String(wave > 0 && wave < 1 ? (1 - wave) * .55 : 0);
      }
    });
  }, [geo]);

  return (
    <section className="scene scene-final" id="begin" data-scene="final" data-pin data-chapter="begin" aria-labelledby="final-title">
      <div className="scene-stage final-stage">
        <svg ref={svgRef} className="final-svg" viewBox="0 0 1000 620" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
          <circle data-k="pulse" className="final-pulse" cx="500" cy="250" r="34" />
          <g data-k="symbol" className="final-symbol">
            {geo.fragments.map((fragment, i) => (
              <g key={fragment.label}>
                <path data-fragment={i} className="signature-glow" d={toPath(fragment.from)} />
                <path data-fragment={i} className="signature-line" d={toPath(fragment.from)} />
                <text data-fragment-label className="fragment-label" x={fragment.at[0]} y={fragment.at[1]}>{fragment.label}</text>
              </g>
            ))}
            <circle data-k="core" className="final-core" cx="500" cy="250" r="12" />
          </g>
        </svg>
        <div className="final-copy">
          <p className="section-index">07 — YOUR NEXT REP STARTS HERE</p>
          <h2 id="final-title" className="wipe-title"><span>Move with intent.</span></h2>
          <p>Build a clearer relationship with your training, one measured session at a time.</p>
          <div className="final-actions">
            <Button onClick={onStart} icon="arrow" disabled={activating}>Start your journey</Button>
            <Button variant="secondary" onClick={() => navigate("library")}>Browse exercises</Button>
          </div>
          <p className="final-equation" aria-label="Human movement, joint tracking, analysis, understanding">Human movement <i /> Joint tracking <i /> Analysis <i /> <b>Understanding</b></p>
        </div>
      </div>
    </section>
  );
}

function useLandingReveals(rootRef: React.RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const elements = Array.from(root.querySelectorAll<HTMLElement>(".reveal"));
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || !("IntersectionObserver" in window)) {
      elements.forEach((element) => element.classList.add("is-revealed"));
      return;
    }
    elements.forEach((element, index) => element.style.setProperty("--reveal-order", String(index % 3)));
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add("is-revealed");
          observer.unobserve(entry.target);
        });
      },
      { rootMargin: "0px 0px -10% 0px", threshold: 0.08 },
    );
    elements.forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, [rootRef]);
}


function Button({
  children,
  variant = "primary",
  onClick,
  icon,
  disabled,
  type = "button",
}: {
  children: React.ReactNode;
  variant?: "primary" | "secondary" | "ghost" | "danger";
  onClick?: () => void;
  icon?: IconName;
  disabled?: boolean;
  type?: "button" | "submit";
}) {
  return <button type={type} disabled={disabled} className={`button button-${variant}`} onClick={onClick}><span>{children}</span>{icon && <Icon name={icon} size={18} />}</button>;
}

function Logo({ onClick, compact = false }: { onClick?: () => void; compact?: boolean }) {
  return <button className={`logo ${compact ? "logo-compact" : ""}`} onClick={onClick} aria-label="KineticEye home"><Mark small /><span>Kinetic<span>Eye</span></span></button>;
}

const PerceptionSceneMemo = memo(PerceptionScene);
const MethodSceneMemo = memo(MethodScene);
const InterfaceSceneMemo = memo(InterfaceScene);
const PracticeSectionMemo = memo(PracticeSection);

const CHAPTERS = [
  { id: "awaken", label: "Awaken", scene: "top", at: 0 },
  { id: "perception", label: "Perception", scene: "perception", at: .3 },
  { id: "analysis", label: "Analysis", scene: "perception", at: .8 },
  { id: "method", label: "Method", scene: "method", at: .16 },
  { id: "interface", label: "Interface", scene: "interface", at: .45 },
  { id: "practice", label: "Practice", scene: "practice", at: 0 },
  { id: "begin", label: "Begin", scene: "begin", at: .75 },
] as const;
type ChapterId = (typeof CHAPTERS)[number]["id"];

function Landing({ navigate }: { navigate: (screen: Screen) => void }) {
  const landingRef = useRef<HTMLElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const [activating, setActivating] = useState(false);
  const [chapter, setChapter] = useState<ChapterId>("awaken");
  const [menuOpen, setMenuOpen] = useState(false);
  const [staticMode, setStaticMode] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const updateRef = useRef<((tops: SceneTops) => void) | null>(null);
  const progressRef = useRef<HTMLElement>(null);

  updateRef.current = (tops) => {
    const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    progressRef.current?.style.setProperty("transform", `scaleX(${(window.scrollY / max).toFixed(4)})`);
    headerRef.current?.classList.toggle("is-condensed", window.scrollY > 40);
    let active = "awaken" as ChapterId;
    tops.forEach((top, scene) => {
      if (!scene.dataset.chapter) return;
      const threshold = scene.hasAttribute("data-pin") && !staticMode ? 2 : window.innerHeight * .5;
      if (top <= threshold) active = scene.dataset.chapter as ChapterId;
    });
    if (active === "perception" && sceneProgress("perception") > .48) active = "analysis";
    setChapter((previous) => (previous === active ? previous : active));
  };

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => setStaticMode(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  useSceneDirector(landingRef, staticMode, updateRef);
  useLandingReveals(landingRef);

  const goChapter = (id: ChapterId) => {
    const target = CHAPTERS.find((item) => item.id === id);
    setMenuOpen(false);
    if (target) jumpToScene(target.scene, target.at);
  };
  const startJourney = () => {
    if (activating) return;
    setActivating(true);
    setMenuOpen(false);
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const fromHero = window.scrollY < window.innerHeight * .3;
    window.setTimeout(() => navigate("auth"), reducedMotion ? 120 : fromHero ? 1080 : 720);
  };
  const activeIndex = CHAPTERS.findIndex((item) => item.id === chapter);

  return (
    <main ref={landingRef} className={`landing ${staticMode ? "static-scenes" : ""} ${activating ? "journey-activating" : ""}`}>
      <header ref={headerRef} className="site-header">
        <Logo onClick={() => navigate("landing")} />
        <nav className="desktop-nav" aria-label="Main navigation">
          {CHAPTERS.filter((item) => ["perception", "analysis", "method", "interface"].includes(item.id)).map((item) => (
            <button key={item.id} className={chapter === item.id ? "is-active" : ""} aria-current={chapter === item.id ? "step" : undefined} onClick={() => goChapter(item.id)}>{item.label}</button>
          ))}
          <button onClick={() => navigate("library")}>Exercises</button>
          <button onClick={() => navigate("demo")}>Competition demo</button>
        </nav>
        <div className="header-status">
          <span className="chapter-readout" aria-live="polite"><b>{String(activeIndex + 1).padStart(2, "0")}</b> / {CHAPTERS[activeIndex]?.label}</span>
          <span className="nav-status"><i /> SYSTEM ONLINE</span>
          <button className="menu-toggle" aria-expanded={menuOpen} aria-controls="chapter-menu" onClick={() => setMenuOpen(!menuOpen)}>{menuOpen ? "Close" : "Menu"}</button>
        </div>
        <i ref={progressRef} className="header-progress" aria-hidden="true" />
      </header>
      {menuOpen && (
        <nav className="chapter-menu" id="chapter-menu" aria-label="Chapters">
          {CHAPTERS.map((item, i) => (
            <button key={item.id} className={chapter === item.id ? "is-active" : ""} onClick={() => goChapter(item.id)}><span>{String(i + 1).padStart(2, "0")}</span>{item.label}</button>
          ))}
          <button onClick={() => navigate("library")}><span>—</span>Exercise library</button>
          <button onClick={() => navigate("demo")}><span>—</span>Competition demo</button>
          <Button onClick={startJourney} icon="arrow">Start your journey</Button>
        </nav>
      )}
      <nav className="chapter-rail" aria-label="Chapter navigation">
        {CHAPTERS.map((item, i) => (
          <button key={item.id} className={chapter === item.id ? "is-active" : ""} aria-current={chapter === item.id ? "step" : undefined} onClick={() => goChapter(item.id)} aria-label={`Chapter ${i + 1}: ${item.label}`}>
            <em>{item.label}</em><span>{String(i + 1).padStart(2, "0")}</span>
          </button>
        ))}
      </nav>

      <AwakenScene onStart={startJourney} onExplore={() => goChapter("perception")} activating={activating} />
      <PerceptionSceneMemo />
      <MethodSceneMemo navigate={navigate} />
      <InterfaceSceneMemo navigate={navigate} />
      <PracticeSectionMemo navigate={navigate} />
      <FinalScene onStart={startJourney} navigate={navigate} activating={activating} />
      <footer><Logo onClick={() => navigate("landing")} /><p>Sports video analytics & action counting.</p><div><button>Privacy</button><button>Support</button><button>Accessibility</button></div><span>© 2025 KineticEye</span></footer>
    </main>
  );
}


function Auth({ navigate, onLocalProfile }: {
  navigate: (screen: Screen) => void; onLocalProfile: (profile: string) => void;
}) {
  const [create, setCreate] = useState(true);
  const [profileError, setProfileError] = useState("");
  const [opening, setOpening] = useState(false);
  const current = useRef(true);
  useEffect(() => {
    current.current = true;
    return () => { current.current = false; };
  }, []);
  return <main className="auth-page portal-arrival"><div className="auth-brand"><Logo onClick={() => navigate("landing")} /><div><Mark /><p>Precision begins<br />with a single frame.</p></div><small>Camera access is only requested when you begin a workout.</small></div><section className="auth-panel"><button className="close" onClick={() => navigate("landing")} aria-label="Close">×</button><p className="section-index">{create ? "CREATE YOUR PROFILE" : "WELCOME BACK"}</p><CinematicText as="h2" text={create ? "Begin your journey." : "Continue your practice."} /><p>{create ? "A few details now will help shape your training experience." : "Sign in to view your sessions and continue training."}</p><form onSubmit={async (e) => {
    e.preventDefault();
    if (opening) return;
    setOpening(true);
    setProfileError("");
    try {
      const email = new FormData(e.currentTarget).get("email");
      if (typeof email !== "string" || !email.trim()) throw new Error("Missing email");
      const key = await demoProfileKey(email);
      if (!current.current) return;
      onLocalProfile(key);
      navigate(create ? "profile" : "dashboard");
    } catch {
      if (current.current) {
        setProfileError("Local demo profiles require a secure browser context.");
        setOpening(false);
      }
    }
  }}><label>Email address<input required name="email" type="email" placeholder="you@example.com" /></label><label>Demo password<input required type="password" autoComplete="off" minLength={8} placeholder="Use any 8 characters" /></label>{create && <label className="check-field"><input type="checkbox" required /><span>I agree to the Terms and Privacy Policy.</span></label>}<Button type="submit" icon="arrow">{create ? "Create account" : "Sign in"}</Button></form>{profileError && <p role="alert">{profileError}</p>}<p className="prototype-note">Demo only. Your email selects a local history. The password is unverified and should be a placeholder. This does not create a secure account.</p><p className="auth-switch">{create ? "Already have an account?" : "New to KineticEye?"} <button onClick={() => setCreate(!create)}>{create ? "Sign in" : "Create account"}</button></p></section></main>;
}

type HeightUnit = "cm" | "m" | "ft";
type WeightUnit = "kg" | "lb" | "st";

function ProfileSetup({ navigate }: { navigate: (screen: Screen) => void }) {
  const [heightUnit, setHeightUnit] = useState<HeightUnit>("cm");
  const [weightUnit, setWeightUnit] = useState<WeightUnit>("kg");
  const [heightCm, setHeightCm] = useState<number | null>(175);
  const [weightKg, setWeightKg] = useState<number | null>(70);
  const [submitted, setSubmitted] = useState(false);

  const feet = heightCm ? Math.floor(heightCm / 30.48) : 0;
  const inches = heightCm ? Number(((heightCm / 2.54) % 12).toFixed(1)) : 0;
  const stone = weightKg ? Math.floor(weightKg / 6.35029318) : 0;
  const stonePounds = weightKg
    ? Number((weightKg / 0.45359237 - stone * 14).toFixed(1))
    : 0;
  const heightValid = heightCm !== null && heightCm >= 80 && heightCm <= 250;
  const weightValid = weightKg !== null && weightKg >= 25 && weightKg <= 350;
  const numberOrNull = (value: string) => value === "" ? null : Number(value);

  return (
    <main className="profile-setup portal-arrival">
      <header><Logo onClick={() => navigate("landing")} /><span>PROFILE SETUP · 01</span></header>
      <section>
        <div className="profile-intro">
          <p className="section-index">LET'S PERSONALISE YOUR EXPERIENCE</p>
          <CinematicText text="Your starting point." />
          <p>Your height and weight help us personalise your fitness profile. You can update these details later in your settings.</p>
          <div className="profile-orbit" aria-hidden="true"><Mark /><i /><i /></div>
          <small>Stored as centimetres and kilograms in this frontend prototype. No health conclusions are calculated.</small>
        </div>
        <form noValidate onSubmit={(event) => {
          event.preventDefault();
          setSubmitted(true);
          if (heightValid && weightValid) navigate("onboarding");
        }}>
          <div className="measurement-card">
            <div className="measurement-head"><span>01</span><div><b>Height</b><small>Choose the measurement you know best.</small></div></div>
            <div className="unit-switch" aria-label="Height unit">
              {(["cm", "m", "ft"] as HeightUnit[]).map((unit) => <button type="button" key={unit} className={heightUnit === unit ? "active" : ""} onClick={() => setHeightUnit(unit)}>{unit === "ft" ? "ft / in" : unit}</button>)}
            </div>
            <div className="measurement-inputs">
              {heightUnit === "cm" && <label>Centimetres<input type="number" min="80" max="250" step="0.1" value={heightCm ?? ""} placeholder="175" onChange={(event) => setHeightCm(numberOrNull(event.target.value))} /></label>}
              {heightUnit === "m" && <label>Metres<input type="number" min="0.8" max="2.5" step="0.01" value={heightCm === null ? "" : Number((heightCm / 100).toFixed(2))} placeholder="1.75" onChange={(event) => { const value = numberOrNull(event.target.value); setHeightCm(value === null ? null : value * 100); }} /></label>}
              {heightUnit === "ft" && <div className="split-fields"><label>Feet<input type="number" min="2" max="8" step="1" value={heightCm === null ? "" : feet} placeholder="5" onChange={(event) => { const value = numberOrNull(event.target.value); setHeightCm(value === null ? null : value * 30.48 + inches * 2.54); }} /></label><label>Inches<input type="number" min="0" max="11.9" step="0.1" value={heightCm === null ? "" : inches} placeholder="9" onChange={(event) => { const value = numberOrNull(event.target.value); setHeightCm(value === null ? null : feet * 30.48 + value * 2.54); }} /></label></div>}
            </div>
            {submitted && !heightValid && <p className="field-error">Enter a height between 80–250 cm, or its equivalent.</p>}
          </div>

          <div className="measurement-card">
            <div className="measurement-head"><span>02</span><div><b>Weight</b><small>Used only to personalise your profile.</small></div></div>
            <div className="unit-switch" aria-label="Weight unit">
              {(["kg", "lb", "st"] as WeightUnit[]).map((unit) => <button type="button" key={unit} className={weightUnit === unit ? "active" : ""} onClick={() => setWeightUnit(unit)}>{unit === "st" ? "st + lb" : unit}</button>)}
            </div>
            <div className="measurement-inputs">
              {weightUnit === "kg" && <label>Kilograms<input type="number" min="25" max="350" step="0.1" value={weightKg ?? ""} placeholder="70" onChange={(event) => setWeightKg(numberOrNull(event.target.value))} /></label>}
              {weightUnit === "lb" && <label>Pounds<input type="number" min="55" max="772" step="0.1" value={weightKg === null ? "" : Number((weightKg / 0.45359237).toFixed(1))} placeholder="154" onChange={(event) => { const value = numberOrNull(event.target.value); setWeightKg(value === null ? null : value * 0.45359237); }} /></label>}
              {weightUnit === "st" && <div className="split-fields"><label>Stone<input type="number" min="3" max="55" step="1" value={weightKg === null ? "" : stone} placeholder="11" onChange={(event) => { const value = numberOrNull(event.target.value); setWeightKg(value === null ? null : (value * 14 + stonePounds) * 0.45359237); }} /></label><label>Pounds<input type="number" min="0" max="13.9" step="0.1" value={weightKg === null ? "" : stonePounds} placeholder="0" onChange={(event) => { const value = numberOrNull(event.target.value); setWeightKg(value === null ? null : (stone * 14 + value) * 0.45359237); }} /></label></div>}
            </div>
            {submitted && !weightValid && <p className="field-error">Enter a weight between 25–350 kg, or its equivalent.</p>}
          </div>
          <div className="profile-actions"><Button variant="ghost" onClick={() => navigate("auth")}>Back</Button><Button type="submit" icon="arrow">Continue to onboarding</Button></div>
        </form>
      </section>
    </main>
  );
}

function Onboarding({ navigate }: { navigate: (screen: Screen) => void }) {
  const [step, setStep] = useState(1);
  return <main className="onboarding"><header><Logo onClick={() => navigate("landing")} /><span>Step {step} of 3</span></header><div className="progress"><i style={{ width: `${step * 33.33}%` }} /></div><section>{step === 1 && <><p className="section-index">LET'S GET ACQUAINTED</p><CinematicText as="h2" text="What should we call you?" /><p>This helps us make the experience feel like yours.</p><label>Your name<input defaultValue="Alex" /></label><div className="split-fields"><label>Age<input type="number" placeholder="Age" /></label><label>Gender<select defaultValue=""><option value="" disabled>Select</option><option>Woman</option><option>Man</option><option>Non-binary</option><option>Prefer not to say</option></select></label></div></>}{step === 2 && <><p className="section-index">YOUR PRACTICE</p><CinematicText as="h2" text="What are you training for?" /><p>Select any goals that feel relevant right now.</p><div className="choice-grid">{["Build strength", "Improve form", "Stay consistent", "Track progress", "Move more", "Train at home"].map((x, i) => <button className={i < 2 ? "selected" : ""} key={x}><span>{x}</span>{i < 2 && <Icon name="check" />}</button>)}</div></>}{step === 3 && <><p className="section-index">SAMPLE WEEKLY ACTIVITY</p><CinematicText as="h2" text="Make it fit your day." /><p>You can change these preferences at any time.</p><label>Experience level<select><option>Getting started</option><option>Some experience</option><option>Experienced</option></select></label><label>Time available per day<select><option>15–30 minutes</option><option>30–45 minutes</option><option>45–60 minutes</option></select></label><p className="privacy-note">Your profile data is used only to personalize the experience.</p></>}<div className="onboard-actions">{step > 1 ? <Button variant="ghost" onClick={() => setStep(step - 1)}>Back</Button> : <span />}{step < 3 ? <Button onClick={() => setStep(step + 1)} icon="arrow">Continue</Button> : <Button onClick={() => navigate("dashboard")} icon="arrow">Enter KineticEye</Button>}</div></section></main>;
}

const navItems: [Screen, IconName, string][] = [["dashboard", "home", "Overview"], ["recorded", "chart", "Analyze video"], ["live", "play", "Live workout"], ["analytics", "chart", "My performance"], ["library", "grid", "Exercises"], ["eye", "eye", "The Eye"], ["demo", "play", "Competition demo"]];

function AppShell({ screen, navigate, children, guest }: {
  screen: Screen; navigate: (s: Screen) => void; children: React.ReactNode; guest: boolean;
}) {
  return <main className="app-shell"><aside><Logo compact onClick={() => navigate("landing")} /><nav>{navItems.map(([id, icon, label]) => <button key={id} className={screen === id ? "active" : ""} onClick={() => navigate(id)}><Icon name={icon} /><span>{label}</span></button>)}</nav><button className={screen === "settings" ? "active settings-link" : "settings-link"} onClick={() => navigate("settings")}><Icon name="settings" /><span>Settings</span></button><div className="profile-chip"><span>{guest ? "GU" : "DP"}</span><div><b>{guest ? "Guest" : "Demo profile"}</b><small>Local workout history</small></div></div></aside><div className="mobile-app-head"><Logo compact onClick={() => navigate("landing")} /><button onClick={() => navigate("demo")}>Demo</button><button onClick={() => navigate("settings")} aria-label="Settings"><Icon name="settings" /></button></div><div className="app-content">{children}</div><nav className="bottom-nav">{navItems.filter(([id]) => id !== "demo").map(([id, icon, label]) => <button key={id} className={screen === id ? "active" : ""} onClick={() => navigate(id)}><Icon name={icon} /><small>{label === "My performance" ? "Progress" : label}</small></button>)}</nav></main>;
}

function Dashboard({ navigate, history }: { navigate: (s: Screen) => void; history: ReturnType<typeof useWorkoutHistory> }) {
  return <div className="dashboard"><header className="app-title"><div><p className="dashboard-date">{new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" }).toUpperCase()}</p><h1 className="dashboard-welcome">Your next move <em>starts here.</em></h1><span className="dashboard-intro">Track your movement. Improve with every session.</span></div><button className="icon-btn" onClick={() => navigate("settings")}><Icon name="user" /></button></header><section className="today-session"><div className="today-copy"><p className="section-index">TODAY'S FOCUS</p><h2>Push-up<br /><span>Foundations</span></h2><p>A focused session to build consistency and refine your movement pattern.</p><div className="session-facts"><span><Icon name="clock" /> 15 min</span><span><Icon name="spark" /> Form focus</span></div><Button onClick={() => navigate("recorded")} icon="arrow">Analyze recorded video</Button> <Button variant="secondary" onClick={() => navigate("live")} icon="play">Start live workout</Button></div><div className="today-image"><img src={PHOTO} alt="Push-up training session" /><div className="target"><Mark small /><span>PRIMARY<br /><b>UPPER BODY</b></span></div></div></section><DashboardHistory history={history} onHistory={() => navigate("analytics")} /></div>;
}

/* KINETICEYE_EXERCISE_LIBRARY_V2: isolated data + working library interactions. */
const exercises = [
  { name: "Push-up", category: "Upper body", meta: "Upper body · Foundational", status: "Tracking supported", img: "/images/push-up.webp", detail: "Counts repetitions · Measures elbow angle", cue: "Place your camera side-on so your entire body stays in frame." },
  { name: "Bodyweight squat", category: "Lower body", meta: "Lower body · Foundational", status: "Tracking supported", img: "/images/bodyweight-squat.webp", detail: "Counts repetitions · Measures knee angle and projected depth", cue: "Keep your heels grounded and lower at a comfortable depth." },
  { name: "Reverse lunge", category: "Lower body", meta: "Lower body · Balance", status: "Planned", img: "/images/reverse-lunge.webp", detail: "Balance · Single-leg control", cue: "Step backward, keeping the front knee aligned with the foot." },
  { name: "Shoulder press", category: "Upper body", meta: "Upper body · Strength", status: "Planned", img: "/images/shoulder-press.webp", detail: "Upper-body strength · Overhead press", cue: "Press weights smoothly without arching your lower back." },
  { name: "Glute bridge", category: "Lower body", meta: "Lower body · Posterior chain", status: "Planned", img: "/images/glute-bridge.webp", detail: "Glute activation · Hip extension", cue: "Lie on your back and raise your hips while keeping your feet planted." },
  { name: "Forearm plank", category: "Upper body", meta: "Upper body · Core stability", status: "Planned", img: "/images/forearm-plank.webp", detail: "Core endurance · Static hold", cue: "Keep your elbows below your shoulders and maintain a straight line." },
  { name: "Jumping jack", category: "Mobility", meta: "Mobility · Full-body warm-up", status: "Planned", img: "/images/jumping-jack.webp", detail: "Coordination · Cardio warm-up", cue: "Move arms and legs together at a pace you can control." },
  { name: "Bird dog", category: "Mobility", meta: "Mobility · Stability", status: "Planned", img: "/images/bird-dog.webp", detail: "Core stability · Contralateral balance", cue: "From hands and knees, extend opposite arm and leg without twisting." },
] as const;

function Library({ openAnalysis }: { openAnalysis: (screen: "prepare" | "live" | "recorded", exercise: Exercise) => void }) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("All");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<(typeof exercises)[number] | null>(null);
  const pageSize = 8;
  const filtered = exercises.filter((exercise) =>
    (category === "All" || exercise.category === category) &&
    `${exercise.name} ${exercise.meta} ${exercise.detail}`.toLowerCase().includes(search.trim().toLowerCase())
  );
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const pageItems = filtered.slice((page - 1) * pageSize, page * pageSize);
  return (
    <div className="library library-v2">
      <header className="app-title library-title">
        <div>
          <p>EXERCISE LIBRARY</p>
          <h1>Choose your <em>movement.</em></h1>
          <span>Live and recorded tracking are available for push-ups and bodyweight squats.</span>
        </div>
      </header>
      <div className="library-tools">
        <label>
          <Icon name="search" />
          <input aria-label="Search exercises" placeholder="Search exercises" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
        </label>
        <div role="group" aria-label="Filter exercises by category">
          {["All", "Upper body", "Lower body", "Mobility"].map((item) => (
            <button type="button" key={item} aria-pressed={category === item} className={category === item ? "active" : ""} onClick={() => { setCategory(item); setPage(1); }}>{item}</button>
          ))}
        </div>
      </div>
      <p className="library-results" aria-live="polite">Showing {filtered.length} exercise{filtered.length === 1 ? "" : "s"} · {category === "All" ? "All categories" : category}</p>
      <div className="exercise-grid">
        {pageItems.map((exercise) => (
          <article key={exercise.name} className={exercise.status === "Tracking supported" ? "supported" : "planned-exercise"}>
            <div className="exercise-image">
              <img src={exercise.img} alt={`${exercise.name} exercise demonstration`} loading="lazy" />
              <span className={exercise.status === "Tracking supported" ? "status-supported" : "status-planned"}>{exercise.status}</span>
            </div>
            <div className="exercise-info">
              <p>{exercise.meta}</p>
              <h3>{exercise.name}</h3>
              <span>{exercise.detail}</span>
            </div>
            <button type="button" className="exercise-action" aria-label={`${exercise.status === "Tracking supported" ? "Open" : "View planned details for"} ${exercise.name}`} title={exercise.status === "Tracking supported" ? "Open exercise" : "View exercise details"} onClick={() => setSelected(exercise)}>
              <Icon name={exercise.status === "Tracking supported" ? "arrow" : "clock"} />
            </button>
          </article>
        ))}
      </div>
      {filtered.length === 0 && <div className="library-empty">No exercises match your search. Try another term or category.</div>}
      {pageCount > 1 && <nav className="library-pages" aria-label="Exercise pages">
        <button disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
        <span>Page {page} of {pageCount}</span>
        <button disabled={page === pageCount} onClick={() => setPage(page + 1)}>Next</button>
      </nav>}
      {selected && <div className="exercise-modal-backdrop" role="presentation" onClick={() => setSelected(null)}>
        <section className="exercise-modal" role="dialog" aria-modal="true" aria-labelledby="exercise-dialog-title" onClick={(event) => event.stopPropagation()}>
          <button className="exercise-modal-close" type="button" onClick={() => setSelected(null)} aria-label="Close exercise details">×</button>
          <img src={selected.img} alt={`${selected.name} reference`} />
          <div>
            <p className="section-index">{selected.status === "Tracking supported" ? "EXERCISE ANALYSIS" : "EXERCISE REFERENCE"}</p>
            <h2 id="exercise-dialog-title">{selected.name}</h2>
            <p>{selected.detail}</p>
            <p className="exercise-cue">{selected.cue}</p>
            {selected.status === "Tracking supported" ? (
              <div className="exercise-modal-actions">
                <Button variant="secondary" onClick={() => openAnalysis("prepare", selected.name === "Bodyweight squat" ? "squat" : "pushup")}>Camera setup and posture</Button>
                <Button onClick={() => openAnalysis("live", selected.name === "Bodyweight squat" ? "squat" : "pushup")}>Start live workout</Button>
                <Button variant="secondary" onClick={() => openAnalysis("recorded", selected.name === "Bodyweight squat" ? "squat" : "pushup")}>Analyze recorded video</Button>
              </div>
            ) : <p className="exercise-modal-notice">Tracking is planned for this movement.</p>}
            <button type="button" className="exercise-modal-dismiss" onClick={() => setSelected(null)}>Back to exercises</button>
          </div>
        </section>
      </div>}
    </div>
  );
}

const preparationPosture: Record<Exercise, string> = {
  pushup: "Start in a high plank with hands under your shoulders, elbows extended comfortably, and shoulders, hips and ankles in a line.",
  squat: "Stand tall with feet about shoulder-width apart. Keep your heels grounded and let your knees follow the direction of your toes as you lower.",
};

const previewLabels = {
  off: "Preview off",
  opening: "Opening camera…",
  connected: "Camera connected",
  denied: "Camera permission denied",
  unavailable: "Camera unavailable",
  disconnected: "Camera disconnected",
  error: "Camera could not open",
};

const permissionLabels = {
  "not-requested": "Permission has not been requested for this preview.",
  granted: "Camera permission granted.",
  denied: "Check the site’s camera settings before retrying.",
  undetermined: "The browser did not confirm camera access.",
};

function Prepare({exercise, onExercise, navigate}: {
  exercise: Exercise;
  onExercise: (exercise: Exercise) => void;
  navigate: (screen: Screen, cameraDeviceId?: string) => void;
}) {
  const camera = useRef<PreparationCamera | null>(null);
  const video = useRef<HTMLVideoElement | null>(null);
  const [preview, setPreview] = useState<PreparationCameraState>(initialPreparationCamera);
  const details = exerciseDetails[exercise];
  const opening = preview.status === "opening";

  useEffect(() => {
    const controller = new PreparationCamera(navigator.mediaDevices, setPreview);
    camera.current = controller;
    return () => {
      controller.dispose();
      camera.current = null;
    };
  }, []);

  useEffect(() => {
    const element = video.current;
    if (!element || !preview.stream) return;
    element.srcObject = preview.stream;
    return () => { element.srcObject = null; };
  }, [preview.stream]);

  const leave = (screen: Screen) => {
    camera.current?.dispose();
    navigate(screen, screen === "live" ? preview.deviceId : undefined);
  };

  return (
    <div className="prepare">
      <header>
        <button type="button" onClick={() => leave("library")}><span aria-hidden="true">←</span> Exercise library</button>
        <Logo compact onClick={() => leave("landing")} />
        <span>PREPARE</span>
      </header>
      <main>
        <figure className="prep-visual" aria-labelledby="prep-visual-label">
          <div className="prep-media">
            {preview.stream
              ? <video ref={video} autoPlay playsInline muted aria-label="Local camera framing preview" />
              : <img src={details.image} alt={`${details.name} posture reference`} />}
            <div className="frame-corners" aria-hidden="true" />
          </div>
          <figcaption id="prep-visual-label" className="prep-caption">
            <strong>{preview.stream ? "Local camera preview" : "Exercise posture reference"}</strong>
            <span>{preview.stream ? "Use the corners to frame your full body. Pose analysis starts in the workout." : "Instructional reference. Follow the setup cues before starting."}</span>
          </figcaption>
        </figure>
        <section className="prep-copy">
          <ExerciseSelector exercise={exercise} onChange={onExercise} />
          <CinematicText key={exercise} text={details.name} />
          <p>{preparationPosture[exercise]}</p>
          <ul className="prep-checks" aria-label="Before you start">
            <li><strong>Frame your full body</strong><span>Leave space around your head and feet throughout the movement.</span></li>
            <li><strong>Set the camera side-on</strong><span>Keep it level and include your {details.joints} in the frame.</span></li>
            <li><strong>Check your lighting</strong><span>Light yourself from the front or side and avoid a bright window behind you.</span></li>
          </ul>
          <div className="prep-camera">
            <div role="status" className="prep-camera-status">
              <strong data-connected={preview.status === "connected"}>{previewLabels[preview.status]}</strong>
              <span>{preview.detail || permissionLabels[preview.permission]}</span>
            </div>
            <label>
              Preview camera
              <select value={preview.deviceId} disabled={opening || preview.devices.length === 0}
                onChange={event => camera.current?.select(event.target.value)}>
                <option value="">Browser default</option>
                {preview.devices.map(device => <option key={device.id} value={device.id}>{device.label}</option>)}
              </select>
            </label>
            <Button variant="secondary" disabled={opening || !navigator.mediaDevices?.getUserMedia}
              onClick={() => preview.stream ? camera.current?.close() : void camera.current?.open()}>
              {preview.stream ? "Disable camera preview" : "Enable camera preview"}
            </Button>
          </div>
          <div className="prep-actions">
            <Button onClick={() => leave("live")} disabled={opening} icon="play">Start live workout</Button>
            <Button variant="secondary" onClick={() => leave("recorded")} icon="arrow">Analyze recorded video</Button>
          </div>
          <p className="privacy-note">
            The optional camera preview starts when you enable it and stays in this browser. Live analysis sends sampled frames and recorded analysis sends the selected file to the configured backend.
            A local backend processes video on your computer. A hosted backend processes it on the remote server.
            Browser history stores workout measurements such as repetitions, timing and form observations. It does not include raw footage.
          </p>
        </section>
      </main>
    </div>
  );
}

function Workout({ navigate }: { navigate: (s: Screen) => void }) {
  const [paused, setPaused] = useState(false);
  const [seconds, setSeconds] = useState(42);
  useEffect(() => {
    if (paused) return;
    const id = window.setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [paused]);
  const time = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  return <main className="workout"><header><Logo compact onClick={() => navigate("landing")} /><span className="workout-title"><i /> PUSH-UP · SIMULATED LIVE PREVIEW</span><span className="workout-time">{time}</span></header><div className="workout-stage"><img src={PHOTO} alt="Simulated live camera workout preview" /><div className="stage-shade" /><div className="frame-corners" /><div className="tracking-person" aria-hidden="true"><i className="head" /><i className="bone b1" /><i className="bone b2" /><i className="bone b3" /><i className="joint j1" /><i className="joint j2" /><i className="joint j3" /></div><span className="detect-label"><i /> POSE DETECTED</span><div className="angle-live"><small>ELBOW ANGLE</small><b>91°</b></div><div className="workout-data"><div><span>REPETITIONS</span><strong>12</strong></div><div><span>CURRENT PHASE</span><strong>Pressing up</strong></div><div><span>FORM STATUS</span><strong><i /> Aligned</strong></div></div>{paused && <div className="pause-overlay"><Mark /><p>SESSION PAUSED</p><h2>Take your time.</h2><span>Your progress is held at 12 repetitions.</span><Button onClick={() => setPaused(false)} icon="play">Resume workout</Button></div>}</div><div className="workout-controls"><p><b>Keep your hips aligned</b><span>Move through a comfortable range and keep breathing.</span></p><div><Button variant="secondary" onClick={() => setPaused(!paused)} icon={paused ? "play" : "pause"}>{paused ? "Resume" : "Pause"}</Button><Button variant="danger" onClick={() => navigate("summary")}>Finish session</Button></div></div></main>;
}

function Summary({ navigate }: { navigate: (s: Screen) => void }) {
  return <main className="summary"><header><Logo compact onClick={() => navigate("landing")} /><span>SAMPLE SESSION SUMMARY</span></header><section><div className="summary-mark"><Mark /><span><Icon name="check" /></span></div><p className="section-index">WORKOUT RECORDED</p><CinematicText text="Strong work, Alex." /><p>You completed a focused push-up session. This is your third recorded workout this week.</p><div className="summary-stats"><div><span>TOTAL REPS</span><strong>24</strong></div><div><span>DURATION</span><strong>12:42</strong></div><div><span>EXERCISE</span><strong>Push-up</strong></div></div><div className="session-spark"><div><span>SESSION RHYTHM</span><svg viewBox="0 0 500 100" preserveAspectRatio="none"><path d="M0 72 C40 72 45 28 85 28 S125 75 165 72 205 20 245 28 285 78 325 68 365 18 405 30 450 75 500 64" /></svg></div><p><Icon name="spark" /><span><b>First-session note</b>This session has been saved as a baseline. Complete another push-up session to unlock comparisons.</span></p></div><div className="summary-actions"><Button onClick={() => navigate("analytics")} icon="chart">View analytics</Button><Button variant="secondary" onClick={() => navigate("prepare")}>Start another workout</Button><button onClick={() => navigate("dashboard")}>Return to dashboard</button></div></section></main>;
}

function Settings({ guest, onSwitch }: { guest: boolean; onSwitch: () => void }) {
  return <div className="settings"><header className="app-title"><div><p>ACCOUNT</p><h1>Settings</h1><span>Manage your profile, accessibility and privacy.</span></div></header><p>Workout history stays in this browser.</p><Button variant="secondary" onClick={onSwitch}>{guest ? "Choose a demo profile" : "Leave demo profile"}</Button><section><div className="settings-nav"><button className="active">Profile</button><button>Preferences</button><button>Accessibility</button><button>Privacy & camera</button><button>Notifications</button></div><form><div className="avatar-row"><span>AM</span><div><b>Profile photo</b><small>Optional. JPG or PNG.</small></div><Button variant="secondary">Upload</Button></div><label>Full name<input defaultValue="Alex Morgan" /></label><label>Email address<input defaultValue="alex@example.com" /></label><div className="split-fields"><label>Height<input type="number" defaultValue="175" /><small>Centimetres</small></label><label>Weight<input type="number" defaultValue="70" /><small>Kilograms</small></label></div><div className="split-fields"><label>Experience<select><option>Getting started</option></select></label><label>Daily time<select><option>15–30 minutes</option></select></label></div><div className="setting-toggle"><div><b>Reduced motion</b><span>Minimize non-essential interface animation.</span></div><button aria-label="Toggle reduced motion"><i /></button></div><Button>Save changes</Button></form></section></div>;
}

export default function App() {
  const [profile, setProfile] = useState(() => {
    try {
      const saved = sessionStorage.getItem("kineticeye.demoProfile");
      return isWorkoutProfile(saved) ? saved : "guest";
    } catch { return "guest"; }
  });
  const selectProfile = (next: string) => {
    try { sessionStorage.setItem("kineticeye.demoProfile", next); } catch { /* Memory-only selection. */ }
    setProfile(next);
  };
  const history = useWorkoutHistory(profile);
  const guest = profile === "guest";
  const [screen, setScreen] = useState<Screen>(() => new URLSearchParams(window.location.search).get("demo") === "1" ? "demo" : "landing");
  const [exercise, setExercise] = useState<Exercise>("pushup");
  const [liveCameraDeviceId, setLiveCameraDeviceId] = useState("");
  const navigate = (next: Screen, cameraDeviceId = "") => {
    if (next === "live") setLiveCameraDeviceId(cameraDeviceId);
    setScreen(next);
    window.scrollTo({ top: 0, behavior: next === "prepare" || screen === "prepare" ? "instant" : "smooth" });
  };
  let content: React.ReactNode;
  if (screen === "landing") content = <Landing navigate={navigate} />;
  else if (screen === "auth") content = <Auth navigate={navigate} onLocalProfile={selectProfile} />;
  else if (screen === "profile") content = <ProfileSetup navigate={navigate} />;
  else if (screen === "onboarding") content = <Onboarding navigate={navigate} />;
  else if (screen === "prepare") content = <Prepare exercise={exercise} onExercise={setExercise} navigate={navigate} />;
  else if (screen === "workout") content = <Workout navigate={navigate} />;
  else if (screen === "summary") content = <Summary navigate={navigate} />;
  else if (screen === "live") content = <AppShell screen={screen} navigate={navigate} guest={guest}><LiveWorkoutPanel cameraDeviceId={liveCameraDeviceId} key={profile + exercise} saveWorkout={history.save} exercise={exercise} onExercise={setExercise} onBack={() => navigate("dashboard")} /></AppShell>;
  else if (screen === "recorded") content = <AppShell screen={screen} navigate={navigate} guest={guest}><VideoAnalysisPanel key={profile + exercise} saveWorkout={history.save} exercise={exercise} onExercise={setExercise} onBack={() => navigate("dashboard")} /></AppShell>;
  else {
  const views: Record<string, React.ReactNode> = {
    dashboard: <Dashboard navigate={navigate} history={history} />,
    analytics: <WorkoutPerformance key={profile} history={history} />,
    library: <Library openAnalysis={(next, movement) => { setExercise(movement); navigate(next); }} />,
    eye: <EyePanel key={profile} records={history.records} loading={history.loading} historyError={history.error}
      onHistory={() => navigate("analytics")} />,
    demo: <DemoPanel onLive={() => navigate("live")} onRecorded={() => navigate("recorded")} />,
    settings: <Settings guest={guest} onSwitch={() => { if (!guest) selectProfile("guest"); navigate(guest ? "auth" : "dashboard"); }} />,
  };
    content = <AppShell screen={screen} navigate={navigate} guest={guest}>{views[screen]}</AppShell>;
  }
  return <><KineticCursor />{content}</>;
}
