import { useEffect, useRef, useState } from "react";
import { API_BASE } from "../lib/analysisApi";
import { checkServiceHealth } from "../lib/serviceState";

export function ServiceHealth() {
  const active = useRef<AbortController | null>(null);
  const [status, setStatus] = useState<"idle" | "checking" | "ready" | "unavailable">("idle");
  useEffect(() => () => {
    active.current?.abort();
    active.current = null;
  }, []);

  const check = async () => {
    if (active.current) return;
    const attempt = new AbortController();
    active.current = attempt;
    setStatus("checking");
    const timeout = window.setTimeout(() => attempt.abort(), 10_000);
    const ready = await checkServiceHealth(API_BASE, attempt.signal);
    clearTimeout(timeout);
    if (active.current !== attempt) return;
    active.current = null;
    setStatus(ready ? "ready" : "unavailable");
  };

  return <div className="review-notice">
    <button type="button" className="review-back" disabled={status === "checking"} onClick={() => void check()}>
      {status === "checking" ? "Checking backend…" : "Check backend readiness"}
    </button>
    {status === "ready" && <p role="status">Backend is responding. Run a short clip to verify pose inference.</p>}
    {status === "unavailable" && <p role="status">
      No healthy response within the check window. Confirm the local service is running, or wait for the hosted service to wake and check again. Cached demo results are available without inference.
    </p>}
  </div>;
}
