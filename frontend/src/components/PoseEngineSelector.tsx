import { useEffect, useState } from "react";
import { API_BASE, type PoseEngineId } from "../lib/analysisApi";

type EngineOption = {id: PoseEngineId; label: string};
const stable: EngineOption = {id: "mediapipe", label: "MediaPipe CPU — stable"};

export function poseEngineLabel(engine?: string | null, device?: string | null) {
  if (!engine || !device) return "Pose engine not reported";
  return `${engine === "yolo" ? "YOLO26n-Pose" : engine === "mediapipe" ? "MediaPipe" : engine} · ${device}`;
}

export function PoseEngineSelector({value, onChange, disabled}: {
  value: PoseEngineId; onChange: (engine: PoseEngineId) => void; disabled: boolean;
}) {
  const [options, setOptions] = useState<EngineOption[]>([stable]);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void fetch(`${API_BASE}/pose-engines`, {signal: controller.signal, cache: "no-store"})
      .then(async response => {
        if (!response.ok) return;
        const body = await response.json();
        if (controller.signal.aborted) return;
        if (Array.isArray(body?.engines)) {
          const yolo = body.engines.find((option: EngineOption) =>
            option?.id === "yolo" && typeof option.label === "string" && option.label.length <= 100);
          if (yolo) setOptions([stable, yolo]);
        }
        if (typeof body?.unavailable === "string") setNotice(body.unavailable.slice(0, 240));
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  return <details className="review-disclaimer">
    <summary>Advanced pose settings</summary>
    <label className="review-exercise-choice">Pose engine
      <select value={value} disabled={disabled} onChange={event => onChange(event.target.value as PoseEngineId)}>
        {options.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
      </select>
    </label>
    {notice && <p>{notice}</p>}
    <p>Choose the pose engine before starting. MediaPipe is the stable default.</p>
  </details>;
}
