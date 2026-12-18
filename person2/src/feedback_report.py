"""Review-prototype rule-based feedback from the EXISTING frame CSV.

This module does not perform pose detection and does not change the rep counter.
Measurements and cutoffs are provisional, not clinical guidance.
"""
from __future__ import annotations
import csv
from pathlib import Path

from form_analyzer import (DEPTH_ELBOW_MAX_ANGLE, HIP_MIN_ANGLE, PHASE_TOP,
                           SHOULDER_MIN_ANGLE, SHOULDER_MAX_ANGLE)
from repetition_counter import RepetitionCounter, STATE_WAITING_FOR_TOP


def _number(value):
    try:
        n = float(value)
        return n if n == n and abs(n) != float('inf') else None
    except (ValueError, TypeError):
        return None


def _quality_report(rows):
    enough = max(3, len(rows) // 3)
    recommendations = []
    observations = []
    signals = []
    for key, label, low, high, message in (
        ('hip_angle', 'Body alignment', HIP_MIN_ANGLE, 180, 'Your measured hip alignment sometimes falls outside the prototype straight-body range. Keep your core engaged and aim for a stable torso.'),
        ('shoulder_angle', 'Shoulder position', SHOULDER_MIN_ANGLE, SHOULDER_MAX_ANGLE, 'Shoulder angles fall outside the current prototype range during part of the movement. Try controlled arm positioning and avoid forcing the shoulder joint.'),
    ):
        valid = [_number(row.get(key)) for row in rows]
        valid = [v for v in valid if v is not None]
        if len(valid) < enough:
            observations.append(f'{label}: insufficient reliable measurements to assess this segment.')
            continue
        bad = sum(v < low or v > high for v in valid)
        if bad >= max(3, round(len(valid) * 0.15)):
            observations.append(f'{label}: outside the configured range in {bad} of {len(valid)} measured frames.')
            recommendations.append(message)
            signals.append(key)
        else:
            observations.append(f'{label}: no persistent deviation detected using the current rule.')
    return observations, recommendations, signals


def build_feedback_report(csv_path: str):
    """Returns descriptive feedback based on measured CSV, or None if unavailable."""
    path = Path(csv_path)
    if not path.is_file():
        return None
    with path.open(newline='', encoding='utf-8') as f:
        rows = list(csv.DictReader(f))
    return build_feedback_from_rows(rows)


def build_feedback_from_rows(rows, *, completed=None, form_rows=None):
    """Build the same report directly from analyzed feature rows."""
    if not rows:
        return None

    if completed is None:
        completed = _segments_from_legacy_phases(rows)
        calibration_note = "Rule-based prototype; only the left-side landmark stream is used."
        no_reps = "No complete TOP → BOTTOM → TOP cycle was found using current prototype thresholds."
    else:
        calibration_note = "Rule-based prototype using the tracked left or right landmark stream."
        no_reps = "No eligible, completed push-up was found using current prototype thresholds."
    return _report(rows, completed, calibration_note, no_reps, form_rows)


def _segments_from_legacy_phases(rows):
    completed = []
    counter = RepetitionCounter()
    start = 0
    for i, row in enumerate(rows):
        phase = row.get("rule_movement_phase")
        if counter.state == STATE_WAITING_FOR_TOP and phase == PHASE_TOP:
            start = i
        if counter.update(phase):
            completed.append((start, i))
            start = i
    return completed


def _report(rows, completed, calibration_note, no_reps, form_rows):
    if form_rows is not None and not form_rows:
        all_obs = ["No frames had reliable side-view push-up posture for form assessment."]
        all_rec, session_signals = [], []
    else:
        all_obs, all_rec, session_signals = _quality_report(rows if form_rows is None else form_rows)
    rep_signals = {"hip_angle": 0, "shoulder_angle": 0, "depth": 0}
    reps = []
    for number, (start, end) in enumerate(completed, 1):
        segment = rows[start:end+1]
        elbows = [_number(r.get('elbow_angle')) for r in segment]
        elbows = [v for v in elbows if v is not None]
        minimum = min(elbows) if elbows else None
        if minimum is None:
            depth = 'Depth unavailable: elbow-angle data missing'
        elif minimum <= DEPTH_ELBOW_MAX_ANGLE:
            depth = f'Depth target met under the configured {DEPTH_ELBOW_MAX_ANGLE}° rule'
        else:
            depth = f'Depth target not reached under the configured {DEPTH_ELBOW_MAX_ANGLE}° rule'
        observations, rec, signals = _quality_report(segment)
        for signal in signals:
            rep_signals[signal] += 1
        if minimum is not None and minimum > DEPTH_ELBOW_MAX_ANGLE:
            rep_signals["depth"] += 1
            rec.append(f'The lowest measured elbow angle did not meet the {DEPTH_ELBOW_MAX_ANGLE}° prototype depth target. Lower under control only within your comfortable range.')
        for r in rec:
            if r not in all_rec:
                all_rec.append(r)
        reps.append({'repetition_number':number,
                     'start_frame':int(rows[start].get('frame_number', start)),
                     'end_frame':int(rows[end].get('frame_number', end)),
                     'minimum_elbow_angle':round(minimum,2) if minimum is not None else None,
                     'depth_status':depth,'observations':observations})
    if not reps:
        all_obs.insert(0, no_reps)
    return {'summary':all_obs, 'recommendations':all_rec,'repetitions':reps,
            'coaching_signals': {'session': session_signals, 'reps': rep_signals},
            'calibration_note': f'{calibration_note} Findings are not validated fitness or medical judgments.'}
