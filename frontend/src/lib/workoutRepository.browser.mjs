import { demoProfileKey, WorkoutSession, WORKOUT_LIMIT } from "./workoutHistory.ts";
import { profileRepository, WORKOUT_DB, workoutRepository } from "./workoutRepository.ts";

function check(condition, message) {
  if (!condition) throw new Error(message);
}

// Use a fresh browser context or an isolated IndexedDB factory.
export async function verifyWorkoutRepository(factory = globalThis.indexedDB) {
  const suffix = crypto.randomUUID();
  const profile = await demoProfileKey(`synthetic-fixture-${suffix}@example.test`);
  const otherProfile = await demoProfileKey(`synthetic-separate-${suffix}@example.test`);
  const primary = workoutRepository(profile, factory);
  const secondary = workoutRepository(otherProfile, factory);
  const base = Date.now() - 1000;
  const fixture = index => {
    const at = base + index;
    const session = new WorkoutSession(`synthetic-${index}`, "squat", "recorded", at);
    session.start(at);
    return session.finish({
      schema_version: 1, exercise: "squat", completed_repetitions: 0, session_duration_seconds: 4,
      estimated_time_under_tension_seconds: 0, form_score: null, form_observations: ["Synthetic fixture."],
    }, {at});
  };
  const reloaded = () => workoutRepository(profile, factory);
  try {
    await profileRepository(factory).save({id: profile, version: 1, name: "Synthetic one"}, true);
    await profileRepository(factory).save({id: otherProfile, version: 1, name: "Synthetic two"}, true);
    check((await primary.list()).length === 0, "Fresh history should be empty");
    // Concurrent retries share a compound key and must preserve just one snapshot.
    const first = fixture(0);
    await Promise.all([primary.save(first), primary.save(first), secondary.save(first)]);
    check((await reloaded().list()).length === 1, "Reload should show exactly one saved workout");
    check((await secondary.list()).length === 1, "Second profile should have its own workout");

    for (let index = 1; index <= WORKOUT_LIMIT; index++) await primary.save(fixture(index));
    let retained = await reloaded().list();
    check(retained.length === WORKOUT_LIMIT, "History should be bounded");
    check(retained[0].id === `synthetic-${WORKOUT_LIMIT}`, "Latest session should sort first");
    check(!retained.some(record => record.id === first.id), "Oldest session should be evicted");
    await primary.remove(retained[0].id);
    check((await reloaded().list()).length === WORKOUT_LIMIT - 1, "Deleting a workout should persist");

    // Seed the legacy envelope and one invalid record through IndexedDB to exercise real reads.
    await new Promise((resolve, reject) => {
      const open = factory.open(WORKOUT_DB);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction("sessions", "readwrite");
        tx.objectStore("sessions").add({...fixture(WORKOUT_LIMIT + 1), profile, recordVersion: 0});
        tx.objectStore("sessions").add({profile, id: "malformed", recordVersion: 500});
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => { db.close(); reject(tx.error); };
      };
    });
    retained = await reloaded().list();
    check(retained[0].recordVersion === 1, "Legacy record should migrate to the current envelope");
    check(!retained.some(record => record.id === "malformed"), "Malformed record should be ignored");
    await primary.clear();
    check((await reloaded().list()).length === 0, "Clearing a profile should persist");
    check((await secondary.list()).length === 1, "Clearing a profile should preserve other profiles");
  } finally {
    await profileRepository(factory).remove(profile);
    await profileRepository(factory).remove(otherProfile);
  }
}
