"""Review-prototype rule-based feedback from the EXISTING frame CSV.

This module does not perform pose detection and does not change the rep counter.
Measurements and cutoffs are provisional, not clinical guidance.
"""
from __future__ import annotations
import csv
from pathlib import Path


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
    for key, label, low, high, message in (
        ('hip_angle', 'Body alignment', 160, 180, 'Your measured hip alignment sometimes falls outside the prototype straight-body range. Keep your core engaged and aim for a stable torso.'),
        ('shoulder_angle', 'Shoulder position', 20, 100, 'Shoulder angles fall outside the current prototype range during part of the movement. Try controlled arm positioning and avoid forcing the shoulder joint.'),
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
        else:
            observations.append(f'{label}: no persistent deviation detected using the current rule.')
    return observations, recommendations


def build_feedback_report(csv_path: str):
    """Returns descriptive feedback based on measured CSV, or None if unavailable."""
    path = Path(csv_path)
    if not path.is_file():
        return None
    with path.open(newline='', encoding='utf-8') as f:
        rows = list(csv.DictReader(f))
    if not rows:
        return None

    # Uses existing phase labels; same TOP -> BOTTOM -> TOP state sequence.
    completed = []
    state = 'WAITING'
    start = 0
    for i, row in enumerate(rows):
        phase = row.get('rule_movement_phase')
        if state == 'WAITING':
            if phase == 'TOP':
                state, start = 'DOWN', i
        elif state == 'DOWN':
            if phase == 'BOTTOM':
                state = 'UP'
        elif state == 'UP' and phase == 'TOP':
            completed.append((start, i))
            state, start = 'DOWN', i

    all_obs, all_rec = _quality_report(rows)
    reps = []
    for number, (start, end) in enumerate(completed, 1):
        segment = rows[start:end+1]
        elbows = [_number(r.get('elbow_angle')) for r in segment]
        elbows = [v for v in elbows if v is not None]
        minimum = min(elbows) if elbows else None
        if minimum is None:
            depth = 'Depth unavailable: elbow-angle data missing'
        elif minimum <= 90:
            depth = 'Depth target met under the configured 90° rule'
        else:
            depth = 'Depth target not reached under the configured 90° rule'
        observations, rec = _quality_report(segment)
        if minimum is not None and minimum > 90:
            rec.append('The lowest measured elbow angle did not meet the 90° prototype depth target. Lower under control only within your comfortable range.')
        for r in rec:
            if r not in all_rec:
                all_rec.append(r)
        reps.append({'repetition_number':number,
                     'start_frame':int(rows[start].get('frame_number', start)),
                     'end_frame':int(rows[end].get('frame_number', end)),
                     'minimum_elbow_angle':round(minimum,2) if minimum is not None else None,
                     'depth_status':depth,'observations':observations})
    if not reps:
        all_obs.insert(0, 'No complete TOP → BOTTOM → TOP cycle was found using current calibrated thresholds.')
    return {'summary':all_obs, 'recommendations':all_rec,'repetitions':reps,
            'calibration_note':'Rule-based prototype; only the left-side landmark stream is used. Findings are not validated fitness or medical judgments.'}
