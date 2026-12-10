import { isWorkoutProfile, readWorkout, WORKOUT_LIMIT } from "./workoutHistory.ts";
import type { WorkoutRecord } from "./workoutHistory.ts";

const STORE = "sessions";
const PROFILE = "profile";
export const WORKOUT_DB = "kineticeye-workouts";

function request<T>(value: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    value.onsuccess = () => resolve(value.result);
    value.onerror = () => reject(value.error);
  });
}

function openDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const opening = factory.open(WORKOUT_DB, 1);
    let blocked = false;
    opening.onblocked = () => {
      blocked = true;
      reject(new Error("Another tab is blocking access to workout storage."));
    };
    opening.onupgradeneeded = () => {
      opening.result.createObjectStore(STORE, {keyPath: ["profile", "id"]}).createIndex(PROFILE, "profile");
    };
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      if (blocked) opening.result.close();
      else resolve(opening.result);
    };
  });
}

async function transaction<T>(profile: string, mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => Promise<T>, factory: IDBFactory) {
  if (!isWorkoutProfile(profile)) throw new Error("Workout storage is unavailable for this profile.");
  const db = await openDatabase(factory);
  try {
    const tx = db.transaction(STORE, mode);
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error("Workout storage was interrupted."));
    });
    try {
      const [result] = await Promise.all([operation(tx.objectStore(STORE)), done]);
      return result;
    } catch (error) {
      try { tx.abort(); } catch { /* The transaction already ended. */ }
      throw error;
    }
  } finally {
    db.close();
  }
}

export function workoutRepository(profile: string, factory = globalThis.indexedDB) {
  const newestFirst = (a: WorkoutRecord, b: WorkoutRecord) =>
    b.completedAt - a.completedAt || b.id.localeCompare(a.id);
  const list = async (store: IDBObjectStore) => {
    const rows: unknown[] = await request(store.index(PROFILE).getAll(profile));
    return rows.flatMap(row => {
      const valid = readWorkout(row);
      return valid ? [valid] : [];
    }).sort(newestFirst);
  };
  return {
    list: () => transaction(profile, "readonly", async store =>
      (await list(store)).slice(0, WORKOUT_LIMIT), factory),
    save: (record: WorkoutRecord) => transaction(profile, "readwrite", async store => {
      const safe = readWorkout(record);
      if (!safe) throw new Error("Workout telemetry is invalid.");
      const key = [profile, safe.id];
      if (await request(store.getKey(key))) return;
      await request(store.add({...safe, profile}));
      const records = await list(store);
      await Promise.all(records.slice(WORKOUT_LIMIT).map(row => request(store.delete([profile, row.id]))));
      if (records.slice(WORKOUT_LIMIT).some(row => row.id === safe.id)) {
        throw new Error("This workout is older than the retained history.");
      }
    }, factory),
    remove: (id: string) => transaction(profile, "readwrite", async store => {
      await request(store.delete([profile, id]));
    }, factory),
    clear: () => transaction(profile, "readwrite", async store => {
      const keys = await request(store.index(PROFILE).getAllKeys(profile));
      await Promise.all(keys.map(key => request(store.delete(key))));
    }, factory),
  };
}
