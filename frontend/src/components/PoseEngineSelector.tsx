import { useEffect, useState } from "react";
import { API_BASE, type PoseEngineId } from "../lib/analysisApi";

type EngineOption = {id: PoseEngineId; label: string; device?: string};
const devices = {cpu: "CPU", cuda: "CUDA", openvino: "OpenVINO CPU", mps: "MPS (Mac)"};

export function poseEngineLabel(engine?: string | null, device?: string | null) {
  if (!engine || !device) return "Pose engine not reported";
  return `${engine === "yolo" ? "YOLO26n-Pose" : engine === "mediapipe" ? "MediaPipe" : engine} · ${device}`;
}

function profileLabel(label: string) {
  return label.replace(" openvino ", " OpenVINO CPU ").replace(" cpu ", " PyTorch CPU ")
    .replace(" cuda ", " CUDA ").replace(" mps ", " MPS ");
}

export function PoseEngineSelector({value, onChange, disabled}: {
  value: PoseEngineId; onChange: (engine: PoseEngineId) => void; disabled: boolean;
}) {
  const [options, setOptions] = useState<EngineOption[]>([]);
  const [notice, setNotice] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 8000);
    let current = true;
    setNotice("");
    void fetch(`${API_BASE}/pose-engines`, {signal: controller.signal, cache: "no-store"})
      .then(async response => {
        if (!response.ok) throw new Error();
        const body = await response.json();
        if (!current) return;
        const offered = body?.engines?.filter((option: EngineOption) =>
          (option?.id === "mediapipe" || option?.id === "yolo") &&
          typeof option.label === "string" && option.label.length > 0 && option.label.length <= 100);
        if (!offered?.some((option: EngineOption) => option.id === "mediapipe")) throw new Error();
        setOptions(offered);
        if (typeof body?.unavailable === "string") setNotice(body.unavailable.slice(0, 240));
      })
      .catch(() => {
        if (current) setNotice("Could not check pose engines. Check the backend and retry.");
      })
      .finally(() => clearTimeout(timeout));
    return () => { current = false; clearTimeout(timeout); controller.abort(); };
  }, [retry]);
  const selected = options.find(option => option.id === value);
  const yolo = options.find(option => option.id === "yolo");
  return <div className="pose-choice">
    <label className="review-exercise-choice">Pose engine
      <select value={selected ? value : ""} disabled={disabled || !selected}
        onChange={event => onChange(event.target.value as PoseEngineId)}>
        {!selected && <option value="">{notice ? "Unavailable" : "Checking engines…"}</option>}
        {options.map(option => <option key={option.id} value={option.id}>{profileLabel(option.label)}</option>)}
        {Object.entries(devices).map(([id, name]) => id !== yolo?.device && (yolo?.device || !yolo) &&
          <option key={id} value={"unavailable-" + id} disabled>YOLO26n-Pose {name} · unavailable</option>)}
      </select>
    </label>
    {selected && <small>Requested · {profileLabel(selected.label)} · Choose before starting.</small>}
    <small>YOLO requires a separate environment, local model and supported device.
      Restart the backend and reload to change devices. Check the connected engine when starting.</small>
    {notice && <p role="status">{notice} {!selected &&
      <button type="button" disabled={disabled} className="review-back" onClick={() => setRetry(retry + 1)}>Retry</button>}</p>}
  </div>;
}
