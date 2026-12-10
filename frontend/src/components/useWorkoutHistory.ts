import { useCallback, useEffect, useRef, useState } from "react";
import type { SaveWorkout, WorkoutRecord } from "../lib/workoutHistory";
import { workoutRepository } from "../lib/workoutRepository";

export function useWorkoutHistory(profile: string) {
  const [snapshot, setSnapshot] = useState<{profile: string; records: WorkoutRecord[]; error: boolean}>();
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(value => value + 1), []);
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const records = await workoutRepository(profile).list();
        if (!cancelled) setSnapshot({profile, records, error: false});
      } catch {
        if (!cancelled) setSnapshot({profile, records: [], error: true});
      }
    };
    void load();
    window.addEventListener("focus", refresh);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", refresh);
    };
  }, [profile, revision, refresh]);
  const save: SaveWorkout = useCallback(async record => {
    await workoutRepository(profile).save(record);
    refresh();
  }, [profile, refresh]);
  const remove = async (id: string) => {
    await workoutRepository(profile).remove(id);
    refresh();
  };
  const clear = async () => {
    await workoutRepository(profile).clear();
    refresh();
  };
  const current = snapshot?.profile === profile ? snapshot : undefined;
  return {records: current?.records ?? [], loading: !current, error: current?.error ?? false,
    refresh, save, remove, clear};
}

export function useWorkoutSave(save: SaveWorkout) {
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const pending = useRef<WorkoutRecord | null>(null);
  const clear = () => {
    pending.current = null;
    setStatus("idle");
  };
  const submit = async (record: WorkoutRecord) => {
    pending.current = record;
    setStatus("saving");
    try {
      await save(record);
      if (pending.current === record) setStatus("saved");
    } catch {
      if (pending.current === record) setStatus("error");
    }
  };
  const retry = () => {
    if (pending.current) void submit(pending.current);
  };
  return {status, clear, submit, retry};
}
