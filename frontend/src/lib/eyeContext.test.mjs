import assert from "node:assert/strict";
import test from "node:test";
import {buildEyeRequestContext, previousQuestions} from "./eyeContext.ts";
import {geminiStatus, hasHostedConsent, parseEyeAnswer} from "./eyeResponse.ts";
import {WorkoutSession} from "./workoutHistory.ts";

function fixture(id, exercise, at, options = {}) {
  const session = new WorkoutSession(id, exercise, "recorded", at);
  session.start(at);
  return session.finish({
    schema_version: 1, exercise, pose_engine: "mediapipe", pose_device: "cpu", completed_repetitions: 2,
    session_duration_seconds: 12, estimated_time_under_tension_seconds: 8, form_score: null,
    tracking: {coverage: .7}, form_observations: ["Keep your back straighter", "contact@example.test"],
    measurement_limitations: ["Not sent verbatim"], form_score_change_points: null,
    repetitions: [{number: 2, duration_seconds: 3, eccentric_seconds: 1.25, concentric_seconds: 1.75,
      form_observations: ["Maintain proper shoulder position"]}],
    ...options,
  }, {at});
}

test("Eye context projects only measurements and allowlisted observation codes from the current profile records", () => {
  const current = fixture("current-private-id", "pushup", 200);
  const old = Array.from({length: 7}, (_, index) => fixture(`older-private-${index}`, "pushup", 100 - index));
  const context = buildEyeRequestContext(current, [current, fixture("unrelated-private", "squat", 150), ...old],
    "beginner", "Improve form");
  assert.equal(context.recent.length, 5);
  assert.deepEqual(context.current.observations, ["alignment", "shoulder"]);
  assert.equal(context.current.score, null);
  assert.equal(context.current.engine, "mediapipe");
  assert.deepEqual(context.current.reps, [{number: 2, duration: 3, lowering: 1.25, rising: 1.75}]);
  assert.deepEqual(context.goals, ["Improve form"]);
  const payload = JSON.stringify(context);
  assert.doesNotMatch(payload, /private-|example.test|not sent verbatim|"squat"/i);
});

test("short follow-up context stays bounded and is empty after a profile change or clear", () => {
  assert.deepEqual(previousQuestions([{question:"older"}, {question:"  first  "}, {question:"second"}]), ["first", "second"]);
  assert.equal(previousQuestions([{question:"x".repeat(800)}])[0].length, 360);
  assert.deepEqual(previousQuestions([]), []);
});

test("response parsing accepts rule-based and hosted status and rejects overlong or unsafe reference output", () => {
  const answer = {
    source:"rule_based", summary:"A provisional result.", positives:[], observations:[], recommendations:[],
    nextFocus:null, comparison:null, limitations:[], references:[],
  };
  assert.equal(parseEyeAnswer(answer).source, "rule_based");
  assert.equal(parseEyeAnswer({...answer, source:"hosted_ai"}).source, "hosted_ai");
  assert.throws(() => parseEyeAnswer({...answer, summary:"x".repeat(801)}));
  assert.throws(() => parseEyeAnswer({...answer, references:[
    {id:"fake", topic:"Fake source", sources:[{title:"Bad", url:"javascript:alert(1)"}]},
  ]}));
});

test("hosted consent is scoped to the current profile and provider", () => {
  const consent = {profile: "first-profile", provider: "gemini"};
  assert.equal(hasHostedConsent(null, "first-profile", "gemini"), false);
  assert.equal(hasHostedConsent(consent, "first-profile", "gemini"), true);
  assert.equal(hasHostedConsent(consent, "another-profile", "gemini"), false);
  assert.equal(hasHostedConsent(consent, "first-profile", "groq"), false);
  assert.equal(hasHostedConsent(consent, "first-profile", null), false);
});

test("Gemini distinguishes provider state from consent and never echoes arbitrary status text", () => {
  assert.match(geminiStatus(null, "missing_key"), /missing/);
  assert.match(geminiStatus("gemini", "configured"), /No verified/);
  assert.match(geminiStatus("gemini", "verified"), /succeeded/);
  assert.match(geminiStatus("gemini", "network"), /connect/);
  assert.match(geminiStatus("gemini", "quota"), /quota/);
  assert.match(geminiStatus("groq", "verified"), /Gemini is off/);
  assert.doesNotMatch(geminiStatus(null, "secret-detail"), /secret-detail/);
});
