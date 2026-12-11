import { isLocalProfileId, readProfile, type LocalProfile } from "./localProfile.ts";
import { isWorkoutProfile, readWorkout, WORKOUT_LIMIT } from "./workoutHistory.ts";
import type { WorkoutRecord } from "./workoutHistory.ts";

const STORE = "sessions";
const PROFILE = "profile";
const PROFILES = "profiles";
export const WORKOUT_DB = "kineticeye-workouts";

function request<T>(value: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    value.onsuccess = () => resolve(value.result);
    value.onerror = () => reject(value.error);
  });
}

function openDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const opening = factory.open(WORKOUT_DB, 2);
    let blocked = false;
    opening.onblocked = () => {
      blocked = true;
      reject(new Error("Another tab is blocking access to workout storage."));
    };
    opening.onupgradeneeded = event => {
      if (event.oldVersion === 0) opening.result.createObjectStore(STORE, {keyPath: ["profile", "id"]}).createIndex(PROFILE, "profile");
      opening.result.createObjectStore(PROFILES, {keyPath: "id"});
    };
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      if (blocked) opening.result.close();
      else resolve(opening.result);
    };
  });
}

async function transaction<T>(profile: string, mode: IDBTransactionMode,
  operation: (store: IDBObjectStore, profiles: IDBObjectStore) => Promise<T>, factory: IDBFactory) {
  if (!isWorkoutProfile(profile)) throw new Error("Workout storage is unavailable for this profile.");
  const db = await openDatabase(factory);
  try {
    const tx = db.transaction([STORE, PROFILES], mode);
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error("Workout storage was interrupted."));
    });
    try {
      const [result] = await Promise.all([operation(tx.objectStore(STORE), tx.objectStore(PROFILES)), done]);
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
    save: (record: WorkoutRecord) => transaction(profile, "readwrite", async (store, profiles) => {
      if (profile !== "guest" && !readProfile(await request(profiles.get(profile)))) {
        throw new Error("This local profile is no longer available.");
      }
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
      await clearProfileWorkouts(store, profile);
    }, factory),
  };
}

async function clearProfileWorkouts(store: IDBObjectStore, id: string) {
  const keys = await request(store.index(PROFILE).getAllKeys(id));
  await Promise.all(keys.map(key => request(store.delete(key))));
}

export function profileRepository(factory = globalThis.indexedDB) {
  return {
    list: () => transaction("guest", "readonly", async (_store, profiles) =>
      (await request(profiles.getAll())).flatMap(row => {
        const profile = readProfile(row);
        return profile ? [profile] : [];
      }), factory),
    save: (value: LocalProfile, create = false) => transaction(value.id, "readwrite", async (_store, profiles) => {
      const profile = readProfile(value);
      if (!profile) throw new Error("Invalid local profile.");
      if (create) await request(profiles.add(profile));
      else {
        if (!await request(profiles.getKey(profile.id))) throw new Error("This profile was deleted.");
        await request(profiles.put(profile));
      }
      return profile;
    }, factory),
    recover: (id: string) => transaction(id, "readwrite", async (store, profiles) => {
      if (!/^[a-f0-9]{64}$/.test(id)) return null;
      const existing = readProfile(await request(profiles.get(id)));
      if (existing) return existing;
      if (!await request(store.index(PROFILE).getKey(id))) return null;
      const profile = readProfile({id, version: 1, name: "Recovered local profile"})!;
      await request(profiles.add(profile));
      return profile;
    }, factory),
    remove: (id: string) => transaction(id, "readwrite", async (store, profiles) => {
      if (!isLocalProfileId(id)) throw new Error("Invalid local profile.");
      await clearProfileWorkouts(store, id);
      await request(profiles.delete(id));
    }, factory),
  };
}
