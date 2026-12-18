import assert from "node:assert/strict";
import test from "node:test";
import {alignmentArrow, ghostReference, referencePhases} from "./ghostTrainer.ts";
import {drawOverlay} from "./liveOverlay.ts";
import {overlayLifetime, overlayScale} from "./liveFrame.ts";
import {angleRuns, cleanAngleTimeline, MAX_ANGLE_POINTS} from "./angleTimeline.ts";
import {practiceComparison, practiceDrills, shouldSaveWorkout, suggestedPractice} from "./correctivePractice.ts";
import {WorkoutSession, cleanTelemetry, readWorkout} from "./workoutHistory.ts";
import {buildEyeRequestContext} from "./eyeContext.ts";

const push = {shoulder:[398,210], elbow:[390,259], wrist:[404,315], hip:[275,246], knee:[190,276], ankle:[111,308]};
const squat = {shoulder:[303,163], hip:[299,245], knee:[315,302], ankle:[309,381], heel:[292,388], foot_index:[345,390]};
function pose(points, side = "left", phase = "start", scale = 1, reflect = false) {
  return {
    width:640 * scale, height:480 * scale, reference_phase:phase,
    visual_feedback:{side,ratings:{hip_angle:{level:"significant",text:"Align hips"}}},
    landmarks:Object.fromEntries(Object.entries(points).map(([joint,[x,y]]) =>
      [`${side}_${joint}`,{x:(reflect ? 640 - x : x) * scale, y:y * scale}])),
    angles:{hip_angle:135},
  };
}
function near(a,b) {
  assert.ok(Math.abs(a-b)<1e-7, `${a} and ${b} differ`);
}

test("reference generates the four phases and preserves supported limb proportions and anchoring", () => {
  for (const [exercise,raw] of [["pushup",push],["squat",squat]]) {
    const refs = referencePhases.map(phase => ghostReference(pose(raw,"left",phase),exercise,true));
    for (const ref of refs) {
      assert.ok(ref);
      const {points} = ref;
      assert.deepEqual(points.ankle,{x:raw.ankle[0],y:raw.ankle[1]});
      near(Math.hypot(points.knee.x-points.ankle.x,points.knee.y-points.ankle.y),
        Math.hypot(raw.knee[0]-raw.ankle[0],raw.knee[1]-raw.ankle[1]));
    }
    assert.notDeepEqual(refs[0].points.shoulder,refs[2].points.shoulder);
  }
});

test("reference scales with source resolution and reflects without swapping anatomical side", () => {
  const original = ghostReference(pose(squat,"right","bottom"),"squat",true);
  const mirrored = ghostReference(pose(squat,"right","bottom",2,true),"squat",true);
  assert.equal(mirrored.side,"right");
  for (const key of Object.keys(original.points)) {
    near(mirrored.points[key].x, 2 * (640-original.points[key].x));
    near(mirrored.points[key].y, 2 * original.points[key].y);
  }
});

test("reference hides immediately for stale, missing, out-of-frame, low-confidence or uncertain orientation", () => {
  assert.equal(ghostReference(pose(push),"pushup",overlayLifetime(1,300)>0),null);
  assert.equal(ghostReference(pose(push,"left",null),"pushup",true),null);
  const {knee: _knee,...withoutKnee} = push;
  assert.equal(ghostReference(pose(withoutKnee),"pushup",true),null);
  assert.equal(ghostReference(pose({...squat, foot_index:[294,402]}),"squat",true),null);
  assert.equal(ghostReference(pose({...squat, hip:[-5,250]}),"squat",true),null);
});

test("only a reliable signed push-up alignment displacement produces a correction arrow", () => {
  const low = pose({...push,hip:[275,286]});
  assert.ok(alignmentArrow(low,"pushup",true).to.y < low.landmarks.left_hip.y);
  const high = pose({...push,hip:[275,223]});
  assert.ok(alignmentArrow(high,"pushup",true).to.y > high.landmarks.left_hip.y);
  assert.equal(alignmentArrow(high,"squat",true),null);
  assert.equal(alignmentArrow(high,"pushup",false),null);
  assert.equal(alignmentArrow({...high, angles:{hip_angle:null}},"pushup",true),null);
});

test("the canvas draws a dashed illustrative layer using the measured overlay resize transform", () => {
  const activity = [];
  const ctx = new Proxy({}, {get:(_target,key) => (...args) => activity.push([key,...args])});
  const canvas = {width:320,height:240,getContext:() => ctx};
  const measured = pose(push);
  const metrics = overlayScale(960,720,640,480);
  drawOverlay(canvas,measured,"pushup",960,720,metrics,true,ghostReference(measured,"pushup",true));
  assert.equal(canvas.width,960);
  assert.equal(canvas.height,720);
  assert.ok(activity.some(([key,x,y]) => key==="scale" && x===metrics.x && y===metrics.y));
  assert.ok(activity.some(([key,value]) => key==="setLineDash" && value.length===2));
  assert.ok(activity.some(([key,x,y]) => key==="scale" && x===-1 && y===1));
});

const telemetry = {
  schema_version:1,exercise:"pushup",session_duration_seconds:4,completed_repetitions:5,
  estimated_time_under_tension_seconds:2,tracking:{coverage:.88},form_score:null,
  form_observations:["Keep your back straighter"],
  repetitions:Array.from({length:5},(_,i)=>({
    number:i+1,duration_seconds:.6,minimum_hip_angle_degrees:140+i*5,tracking_coverage:i===2?.7:.9,
  })),
};

test("practice needs explicit saving and genuine comparable repetitions to report a measured change", () => {
  const drill = suggestedPractice(cleanTelemetry(telemetry));
  assert.equal(drill.id,"pushup-alignment");
  assert.equal(shouldSaveWorkout(drill),false);
  assert.equal(shouldSaveWorkout(drill,true),true);
  assert.equal(shouldSaveWorkout(null),true);
  assert.deepEqual(practiceComparison(cleanTelemetry(telemetry),drill),{before:142.5,after:157.5,count:4});
  assert.equal(practiceComparison(cleanTelemetry({...telemetry,repetitions:telemetry.repetitions.slice(1)}),drill),null);
  assert.equal(practiceComparison(cleanTelemetry(telemetry),practiceDrills.squat[0]),null);
});

const timeline = {
  version:1,sample_hz:5,truncated:false,boundaries:[{number:1,start:0,end:.42}],
  samples:[
    {time:0,valid:true,angles:{elbow_angle:160,hip_angle:170}},
    {time:.22,valid:true,angles:{elbow_angle:112,hip_angle:162}},
    {time:.44,valid:false,angles:{}},
    {time:.67,valid:true,angles:{elbow_angle:154,hip_angle:165}},
    {time:.88,valid:true,angles:{elbow_angle:165,hip_angle:168},breaks:["elbow_angle"]},
  ],
};

test("timeline preserves measured elapsed time, rep boundaries and per-joint gaps", () => {
  const clean = cleanAngleTimeline(timeline,"pushup",1);
  assert.deepEqual(clean.boundaries,[{number:1,start:0,end:.42}]);
  assert.deepEqual(angleRuns(clean.samples,"elbow_angle").map(points=>points.map(p=>p.time)),[[0,.22],[.67],[.88]]);
  assert.deepEqual(angleRuns(clean.samples,"hip_angle").map(points=>points.map(p=>p.time)),[[0,.22],[.67,.88]]);
  assert.equal(cleanAngleTimeline({...timeline,samples:[timeline.samples[1],timeline.samples[0]]},"pushup",1),undefined);
});

test("storage is bounded, retains older workouts and excludes time series from Eye context", () => {
  const long = {...timeline,samples:Array.from({length:MAX_ANGLE_POINTS+5},(_,i)=>
    ({time:i/3,valid:true,angles:{elbow_angle:95}}))};
  const session = new WorkoutSession("angles","pushup","live",100);
  session.start(100);
  const record = session.finish({...telemetry,angle_series:long},{at:110});
  const restored = readWorkout(record);
  assert.equal(restored.telemetry.angle_series.samples.length,MAX_ANGLE_POINTS);
  assert.equal(restored.telemetry.angle_series.truncated,true);
  assert.equal(readWorkout({...record,telemetry}).telemetry.angle_series,undefined);
  assert.doesNotMatch(JSON.stringify(buildEyeRequestContext(restored,[])),/angle_series|"samples"|boundaries/);
});
