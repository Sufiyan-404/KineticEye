import assert from "node:assert/strict";
import test from "node:test";
import { blankProfile, dashboardFocus, measurementParts, newLocalProfile, readProfile, toCanonical } from "./localProfile.ts";
import { eyePreferences } from "./eyeContext.ts";
import { isWorkoutProfile } from "./workoutHistory.ts";

test("profiles have new isolated IDs and optional defaults without personal examples", () => {
  const first = newLocalProfile(blankProfile);
  const second = newLocalProfile(blankProfile);
  assert.notEqual(first.id, second.id);
  assert.equal(isWorkoutProfile(first.id), true);
  assert.equal(isWorkoutProfile("a".repeat(64)), true);
  assert.deepEqual(readProfile(first), first);
  assert.equal(first.name, "");
  assert.equal(first.heightCm, null);
  assert.equal(first.weightKg, null);
});

test("versioned profile preferences round-trip and malformed fields are discarded", () => {
  const fields = {...blankProfile, name: "  Test profile  ", experience: "beginner", minutes: 15,
    goals: ["Improve form"], voice: true, ghost: true, reducedMotion: true, heightCm: 165, weightKg: 55};
  const profile = newLocalProfile(fields);
  const stored = readProfile(JSON.parse(JSON.stringify(profile)));
  assert.deepEqual(stored, {...profile, name: "Test profile"});
  const damaged = readProfile({...profile, heightCm: NaN, weightKg: -20, age: 79, password: "discard",
    goals: ["Track progress", "Track progress", "Any"], voice: "yes"});
  assert.equal(damaged.heightCm, null);
  assert.equal(damaged.weightKg, null);
  assert.deepEqual(damaged.goals, ["Track progress"]);
  assert.equal(damaged.voice, false);
  assert.equal("age" in damaged || "password" in damaged, false);
  assert.equal(readProfile({...profile, version: 2}), null);
});

test("height and weight convert to and from canonical units", () => {
  for (const [unit, canonical] of [["ft", 165], ["m", 165], ["cm", 165], ["st", 55], ["lb", 55], ["kg", 55]]) {
    const [major, minor] = measurementParts(unit, canonical);
    assert.ok(Math.abs(toCanonical(unit, major, minor) - canonical) < .06);
  }
});

test("practice focus is based on chosen goals, available time and past workout exercise", () => {
  const prefs = {...blankProfile, name: "Local", experience: "beginner", goals: ["Improve form"], minutes: 10};
  assert.equal(dashboardFocus(prefs, "squat").exercise, "squat");
  assert.equal(dashboardFocus(prefs).minutes, 10);
  assert.match(dashboardFocus(prefs).intro, /posture/);
  assert.deepEqual(eyePreferences({...prefs, heightCm: 165, weightKg: 55}), {
    experience: "beginner", goals: ["Improve form"], minutes: 10,
  });
});
