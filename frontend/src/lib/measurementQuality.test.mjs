import { depthOutcome } from "./measurementQuality.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { overlayPlan } from "./liveOverlay.ts";
import { ghostReference } from "./ghostTrainer.ts";
import { cleanTelemetry } from "./workoutHistory.ts";
import { cleanAngleTimeline } from "./angleTimeline.ts";

test("weak or unsupported tracking draws the measured skeleton as neutral and hides angle arcs", () => {
  const landmarks = {
    left_shoulder:{x:30,y:50}, left_elbow:{x:70,y:75}, left_wrist:{x:60,y:110},
    left_hip:{x:100,y:50}, left_knee:{x:150,y:65}, left_ankle:{x:205,y:75},
  };
  const pose = {width:320,height:240,reference_phase:"start",landmarks,angles:{elbow_angle:100},
    visual_feedback:{side:"left",ratings:{elbow_angle:{level:"within",text:"Within range"}}}};
  assert.equal(overlayPlan({...pose,measurement_confidence:"reliable"},"pushup").arcs.length,1);
  for (const state of ["missing_landmarks","unsupported_view","provisional","incomplete_cycle","insufficient_tracking"]) {
    const input = {...pose,measurement_confidence:state};
    const overlay = overlayPlan(input,"pushup");
    assert.ok(overlay.lines.length);
    assert.ok(overlay.lines.every(line=>line.level==="neutral"));
    assert.equal(overlay.arcs.length,0);
    assert.equal(ghostReference(input,"pushup",true),null);
  }
});

test("advanced quality is optional and storage preserves honest coverage and truncation", () => {
  const old = {schema_version:1,exercise:"pushup",completed_repetitions:3,estimated_time_under_tension_seconds:5};
  assert.equal(cleanTelemetry(old).movement_quality,undefined);
  const workout = cleanTelemetry({...old,tracking:{coverage:.9,eligible_coverage:.1},bilateral_status:"unsupported_side_view",
    movement_quality:{trend_status:"incomparable_measurements",completed_rep_metrics:{
      duration:{count:2,mean:1.7,sd:.25},depth:{count:8,mean:100,sd:20},
    }}});
  assert.equal(workout.tracking.eligible_coverage,.1);
  assert.equal(workout.bilateral_status,"unsupported_side_view");
  assert.equal(workout.movement_quality.completed_rep_metrics.depth,undefined);
  assert.equal(workout.movement_quality.completed_rep_metrics.duration.mean,1.7);
  const series = cleanAngleTimeline({version:1,sample_hz:5,truncated:true,evicted_samples:500,
    boundaries_truncated:true,samples:[{time:100,valid:false,angles:{elbow_angle:90}}],boundaries:[]},"pushup",0);
  assert.equal(series.evicted_samples,500);
  assert.equal(series.boundaries_truncated,true);
  assert.equal(series.samples[0].angles.elbow_angle,undefined);
});

test("only an explicit measured depth result can pass, independent of display rounding", () => {
  const pass = "Depth target met under the configured 90° rule";
  assert.equal(depthOutcome(pass, 89.99), "met");
  assert.equal(depthOutcome(pass, null), "unknown");
  assert.equal(depthOutcome("Depth unavailable", 89), "unknown");
  assert.equal(depthOutcome("Depth target not reached under the configured 90° rule", 90.03), "missed");
});
