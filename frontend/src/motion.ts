import { useEffect } from "react";

/*
 * KineticEye motion system.
 * One scroll director measures every [data-scene] element, writes its progress
 * to a `--p` CSS variable and publishes it to subscribers that need JS (canvas,
 * SVG morphs, counters). Nothing else on the landing listens to scroll.
 */

export type Point = [number, number];
type Listener = (progress: number) => void;

const listeners = new Map<string, Set<Listener>>();
const latest = new Map<string, number>();
export const motionState = { static: false };
export type SceneTops = Map<HTMLElement, number>;

export function subscribeScene(id: string, listener: Listener) {
  let set = listeners.get(id);
  if (!set) {
    set = new Set();
    listeners.set(id, set);
  }
  set.add(listener);
  const current = latest.get(id);
  if (current !== undefined) listener(current);
  return () => {
    set?.delete(listener);
  };
}

export const sceneProgress = (id: string) => latest.get(id) ?? 0;

function publishScene(id: string, progress: number) {
  latest.set(id, progress);
  listeners.get(id)?.forEach((listener) => listener(progress));
}

export function useSceneDirector(
  rootRef: React.RefObject<HTMLElement | null>,
  staticMode: boolean,
  onUpdateRef?: React.RefObject<((tops: SceneTops) => void) | null>,
) {
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    motionState.static = staticMode;
    const scenes = Array.from(root.querySelectorAll<HTMLElement>("[data-scene]"));
    const last = new Map<HTMLElement, number>();
    let frame = 0;
    const update = () => {
      frame = 0;
      const viewport = window.innerHeight;
      // Read every measurement first, then write, so a frame never forces more than one layout.
      const measured = scenes.map((scene) => {
        const bounds = scene.getBoundingClientRect();
        const stage = scene.firstElementChild as HTMLElement | null;
        return { scene, top: bounds.top, height: bounds.height, stageHeight: stage?.offsetHeight ?? viewport };
      });
      const tops: SceneTops = new Map();
      measured.forEach(({ scene, top, height, stageHeight }) => {
        const pinned = scene.hasAttribute("data-pin");
        let progress: number;
        if (pinned && staticMode) {
          progress = Number(scene.dataset.static ?? 1);
        } else if (pinned) {
          const travel = height - stageHeight;
          progress = travel > 0 ? clamp(-top / travel) : 0;
          // Overlapping scenes stay invisible until they pin, so the handoff is a cut, not a slide.
          if (scene.hasAttribute("data-overlap")) scene.classList.toggle("is-ahead", top > 0.5);
        } else {
          progress = clamp((viewport - top) / (viewport + height));
        }
        tops.set(scene, top);
        const previous = last.get(scene);
        if (previous !== undefined && Math.abs(previous - progress) < 0.0003) return;
        last.set(scene, progress);
        scene.style.setProperty("--p", progress.toFixed(4));
        publishScene(scene.dataset.scene ?? "", progress);
      });
      onUpdateRef?.current?.(tops);
    };
    const request = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    const resize = () => {
      last.clear();
      request();
    };
    update();
    window.addEventListener("scroll", request, { passive: true });
    window.addEventListener("resize", resize);
    return () => {
      window.removeEventListener("scroll", request);
      window.removeEventListener("resize", resize);
      window.cancelAnimationFrame(frame);
    };
  }, [rootRef, staticMode, onUpdateRef]);
}

/** Scrolls so that a pinned scene sits at the given progress. */
export function jumpToScene(id: string, progress = 0) {
  const scene = document.getElementById(id);
  if (!scene) return;
  const stage = scene.firstElementChild as HTMLElement | null;
  const pinned = scene.hasAttribute("data-pin") && !motionState.static;
  const travel = pinned ? scene.offsetHeight - (stage?.offsetHeight ?? window.innerHeight) : 0;
  const top = scene.getBoundingClientRect().top + window.scrollY + Math.max(0, travel) * progress;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  window.scrollTo({ top: Math.ceil(top) + 1, behavior: reduced ? "auto" : "smooth" });
}

export const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));
export const range = (value: number, start: number, end: number) => clamp((value - start) / (end - start));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
export const easeIn = (t: number) => t * t * t;

/* ---------- Motion Signature geometry ---------- */

export const SIGNATURE_POINTS = 72;

/** Resamples a polyline to `count` points evenly spaced along its length so shapes can morph. */
export function resample(points: Point[], count = SIGNATURE_POINTS): Point[] {
  const lengths = [0];
  for (let i = 1; i < points.length; i += 1) {
    lengths.push(lengths[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  }
  const total = lengths[lengths.length - 1] || 1;
  const result: Point[] = [];
  let segment = 1;
  for (let i = 0; i < count; i += 1) {
    const target = (i / (count - 1)) * total;
    while (segment < points.length - 1 && lengths[segment] < target) segment += 1;
    const span = lengths[segment] - lengths[segment - 1] || 1;
    const t = clamp((target - lengths[segment - 1]) / span);
    result.push([lerp(points[segment - 1][0], points[segment][0], t), lerp(points[segment - 1][1], points[segment][1], t)]);
  }
  return result;
}

export const sampleCurve = (fn: (t: number) => Point, count = 180) =>
  Array.from({ length: count }, (_, i) => fn(i / (count - 1)));

export const mixPoint = (a: Point, b: Point, t: number): Point => [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];
export const mixPoints = (a: Point[], b: Point[], t: number): Point[] => a.map((point, i) => mixPoint(point, b[i], t));
export const transformPoints = (points: Point[], tx: number, ty: number, s: number): Point[] =>
  points.map(([x, y]) => [tx + x * s, ty + y * s]);

export const toPath = (points: Point[], closed = false) =>
  points.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join("") + (closed ? "Z" : "");

export function cubic(p0: Point, p1: Point, p2: Point, p3: Point) {
  return (t: number): Point => {
    const u = 1 - t;
    return [
      u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
      u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
    ];
  };
}

/** The KineticEye almond silhouette, as upper and lower contours, normalised to a 900 × 400 box. */
export function almondContours(cx: number, cy: number, width: number): { upper: Point[]; lower: Point[] } {
  const s = width / 856;
  const map = ([x, y]: Point): Point => [cx + (x - 450) * s, cy + (y - 200) * s];
  const upperA = sampleCurve(cubic([22, 200], [152, 38], [306, 28], [450, 88]), 60);
  const upperB = sampleCurve(cubic([450, 88], [594, 28], [748, 38], [878, 200]), 60);
  const lowerA = sampleCurve(cubic([22, 200], [152, 362], [306, 372], [450, 312]), 60);
  const lowerB = sampleCurve(cubic([450, 312], [594, 372], [748, 362], [878, 200]), 60);
  return { upper: [...upperA, ...upperB.slice(1)].map(map), lower: [...lowerA, ...lowerB.slice(1)].map(map) };
}

/* ---------- Sample push-up data (demonstration only) ---------- */

export const DEMO_REP_MINIMUMS = [90, 92, 103, 89];
export const DEMO_TOP_ANGLE = 158;

/** Demonstration elbow-angle curve across four sample repetitions, u in [0, 1]. */
export function demoAngle(u: number) {
  const reps = DEMO_REP_MINIMUMS.length;
  const scaled = clamp(u) * reps;
  const index = Math.min(reps - 1, Math.floor(scaled));
  const depth = (1 - Math.cos(2 * Math.PI * (scaled - index))) / 2;
  return DEMO_TOP_ANGLE - depth * (DEMO_TOP_ANGLE - DEMO_REP_MINIMUMS[index]);
}

export type Pose = {
  toe: Point;
  ankle: Point;
  knee: Point;
  hip: Point;
  shoulder: Point;
  elbow: Point;
  wrist: Point;
  neck: Point;
  head: Point;
  elbowAngle: number;
  hipAngle: number;
};

export const POSE_JOINTS = ["ankle", "knee", "hip", "shoulder", "elbow", "wrist"] as const;
export const POSE_BONES: [keyof Pose, keyof Pose][] = [
  ["toe", "ankle"],
  ["ankle", "knee"],
  ["knee", "hip"],
  ["hip", "shoulder"],
  ["shoulder", "elbow"],
  ["elbow", "wrist"],
  ["shoulder", "neck"],
];

const angleAt = (a: Point, b: Point, c: Point) => {
  const v1 = [a[0] - b[0], a[1] - b[1]];
  const v2 = [c[0] - b[0], c[1] - b[1]];
  const cos = (v1[0] * v2[0] + v1[1] * v2[1]) / (Math.hypot(v1[0], v1[1]) * Math.hypot(v2[0], v2[1]) || 1);
  return (Math.acos(clamp(cos, -1, 1)) * 180) / Math.PI;
};

/**
 * Side-view push-up in an 800 × 420 local frame. depth 0 = arms extended, 1 = bottom.
 * The elbow is solved with two-bone IK so limb lengths stay constant.
 */
export function pushupPose(depth: number, sag = 0): Pose {
  const ankle: Point = [130, 352];
  const wrist: Point = [566, 358];
  const shoulder: Point = [lerp(562, 556, depth), lerp(250, 282, depth)];
  const dx = shoulder[0] - ankle[0];
  const dy = shoulder[1] - ankle[1];
  const length = Math.hypot(dx, dy);
  const dir: Point = [dx / length, dy / length];
  const up: Point = [dir[1], -dir[0]];
  const along = (f: number, offset: number): Point => [ankle[0] + dx * f + up[0] * offset, ankle[1] + dy * f + up[1] * offset];
  const knee = along(0.27, 3);
  const hip = along(0.52, 4 - sag * 20);
  const neck: Point = [shoulder[0] + dir[0] * 30 + up[0] * 8, shoulder[1] + dir[1] * 30 + up[1] * 8];
  const head: Point = [shoulder[0] + dir[0] * 50 + up[0] * 12, shoulder[1] + dir[1] * 50 + up[1] * 12];
  const upper = 55;
  const fore = 55;
  const sw = [wrist[0] - shoulder[0], wrist[1] - shoulder[1]];
  const reach = Math.min(Math.hypot(sw[0], sw[1]), upper + fore - 0.01);
  const base = Math.acos(clamp((upper * upper + reach * reach - fore * fore) / (2 * upper * reach), -1, 1));
  const direction = Math.atan2(sw[1], sw[0]) + base;
  const elbow: Point = [shoulder[0] + upper * Math.cos(direction), shoulder[1] + upper * Math.sin(direction)];
  return {
    toe: [ankle[0] - 16, 358],
    ankle,
    knee,
    hip,
    shoulder,
    elbow,
    wrist,
    neck,
    head,
    elbowAngle: angleAt(shoulder, elbow, wrist),
    hipAngle: angleAt(knee, hip, shoulder),
  };
}

/** SVG arc path around `center` from the direction of `a` to the direction of `b`. */
export function jointArc(center: Point, a: Point, b: Point, radius: number) {
  const start = Math.atan2(a[1] - center[1], a[0] - center[0]);
  const end = Math.atan2(b[1] - center[1], b[0] - center[0]);
  let sweep = end - start;
  while (sweep > Math.PI) sweep -= Math.PI * 2;
  while (sweep < -Math.PI) sweep += Math.PI * 2;
  const p1 = [center[0] + Math.cos(start) * radius, center[1] + Math.sin(start) * radius];
  const p2 = [center[0] + Math.cos(start + sweep) * radius, center[1] + Math.sin(start + sweep) * radius];
  return `M${p1[0].toFixed(1)} ${p1[1].toFixed(1)}A${radius} ${radius} 0 0 ${sweep > 0 ? 1 : 0} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
}

/** Writes pose geometry into a rig rendered by <PoseRig/>. */
export function applyPose(root: Element | null, pose: Pose, arcRadius = 22) {
  if (!root) return;
  POSE_BONES.forEach(([a, b]) => {
    const bone = root.querySelector(`[data-bone="${a}-${b}"]`);
    if (!bone) return;
    const p1 = pose[a] as Point;
    const p2 = pose[b] as Point;
    bone.setAttribute("x1", p1[0].toFixed(1));
    bone.setAttribute("y1", p1[1].toFixed(1));
    bone.setAttribute("x2", p2[0].toFixed(1));
    bone.setAttribute("y2", p2[1].toFixed(1));
  });
  POSE_JOINTS.forEach((joint) => {
    const dot = root.querySelector(`[data-joint="${joint}"]`);
    const point = pose[joint];
    dot?.setAttribute("cx", point[0].toFixed(1));
    dot?.setAttribute("cy", point[1].toFixed(1));
  });
  const head = root.querySelector("[data-joint='head']");
  head?.setAttribute("cx", pose.head[0].toFixed(1));
  head?.setAttribute("cy", pose.head[1].toFixed(1));
  root.querySelector("[data-arc='elbow']")?.setAttribute("d", jointArc(pose.elbow, pose.shoulder, pose.wrist, arcRadius));
}
