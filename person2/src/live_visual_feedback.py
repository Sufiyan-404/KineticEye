"""Present existing live measurements without changing exercise decisions."""

from form_analyzer import (DEPTH_ELBOW_MAX_ANGLE, HIP_MIN_ANGLE, SHOULDER_MAX_ANGLE,
                           SHOULDER_MIN_ANGLE)
from pushup_angle_demo import is_valid_number
from repetition_counter import STATE_COMING_UP, STATE_GOING_DOWN


def visual_feedback(workout, angles, analysis, posture, readiness):
    """Rate only measurements that apply to the accepted exercise and phase."""
    side = workout.tracker.side
    ratings = {}
    if posture not in ("valid", "valid_with_observations"):
        return {"side": side, "ratings": ratings}
    phase = analysis["movement_phase"]

    def rate(name, value, low, high, moderate_margin, label, cue):
        if not is_valid_number(value):
            return
        deviation = max(low - value, value - high, 0)
        level = "within" if deviation == 0 else "moderate" if deviation <= moderate_margin else "significant"
        ratings[name] = {"level": level,
                         "text": f"{label} is within the current target." if deviation == 0 else cue}

    if workout.exercise == "pushup":
        rate("hip_angle", angles.get("hip_angle"), HIP_MIN_ANGLE, 180, 15,
             "Body alignment", "Keep your torso and hips in line.")
        rate("shoulder_angle", angles.get("shoulder_angle"), SHOULDER_MIN_ANGLE, SHOULDER_MAX_ANGLE, 15,
             "Shoulder position", "Adjust your shoulder position and keep the movement controlled.")
        if phase == "BOTTOM" and readiness == "active":
            rate("elbow_angle", angles.get("elbow_angle"), 0, DEPTH_ELBOW_MAX_ANGLE, 15,
                 "Elbow depth", "Bend your elbows a little more if comfortable.")
    else:
        rules = workout.tracker.rules
        rate("trunk_angle", angles.get("trunk_angle"), 0, rules.trunk_observation_degrees, 12,
             "Trunk inclination", "Try to keep your torso more upright.")
        if phase == "BOTTOM":
            rate("knee_angle", angles.get("knee_angle"), 0, rules.bottom_knee, 12,
                 "Knee bend", "Use a comfortable knee bend at the bottom.")
            rate("hip_angle", angles.get("hip_angle"), 0, rules.bottom_hip, 12,
                 "Hip bend", "Lower your hips with control.")
            rate("depth", analysis.get("depth_ratio"), float("-inf"), workout.score_rules.squat_depth_goal,
                 rules.max_depth_above_knee, "Projected depth", "Try a little more depth if comfortable.")
        elif phase in ("STANDING", "COMPLETED") and readiness == "ready":
            rate("knee_angle", angles.get("knee_angle"), rules.standing_knee, 180, 12,
                 "Standing knee angle", "Return to a comfortable standing position.")
            rate("hip_angle", angles.get("hip_angle"), rules.standing_hip, 180, 12,
                 "Standing hip angle", "Finish by standing upright.")
    return {"side": side, "ratings": ratings}


def reference_phase(workout, landmarks, phase, posture, readiness):
    """Expose a reliable side and coaching phase without changing tracking decisions."""
    if posture not in ("valid", "valid_with_observations") or readiness not in ("ready", "active"):
        return None
    side = workout.tracker.side
    joints = ("shoulder", "elbow", "wrist", "hip", "knee", "ankle") if workout.exercise == "pushup" else (
        "shoulder", "hip", "knee", "ankle", "heel", "foot_index")
    for joint in joints:
        visibility = landmarks.get(f"{side}_{joint}", {}).get("visibility")
        if not is_valid_number(visibility) or visibility < .65:
            return None
    if workout.exercise == "squat":
        return {"STANDING": "start", "COMPLETED": "start", "DESCENT": "lowering",
                "BOTTOM": "bottom", "ASCENT": "rising"}.get(phase)
    if phase == "TOP" and readiness == "ready":
        return "start"
    if phase == "BOTTOM" and readiness == "active":
        return "bottom"
    return {STATE_GOING_DOWN: "lowering", STATE_COMING_UP: "rising"}.get(workout.counter.state)
