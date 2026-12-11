"""Bounded, gap-aware snapshots of measurements already produced by the trackers."""

import os
from collections import deque
from math import isfinite
from numbers import Real

JOINTS = {
    "pushup": ("elbow_angle", "hip_angle"),
    "squat": ("knee_angle", "hip_angle", "trunk_angle"),
}
MAX_POINTS = 900


def setting(name, default, minimum, maximum):
    try:
        value = int(os.getenv(name, default))
    except ValueError:
        return default
    return value if minimum <= value <= maximum else default


class AngleSeries:
    def __init__(self, exercise):
        self.keys = JOINTS[exercise]
        self.hz = setting("KINETICEYE_ANGLE_SAMPLE_HZ", 5, 1, 10)
        self.period = 1 / self.hz
        self.samples = deque(maxlen=setting("KINETICEYE_ANGLE_MAX_SAMPLES", 600, 20, MAX_POINTS))
        self.repetitions = deque(maxlen=50)
        self.origin = None
        self.previous = None
        self.last_sample = None
        self.last_untrusted = float("-inf")
        self.side = None
        self.breaks = set()
        self.evicted_samples = 0
        self.last_evicted_boundary_end = -1

    def interrupt(self):
        self.breaks.update(self.keys)

    def update(self, timestamp, angles, valid, side, *, trusted_time=True):
        if not trusted_time or not isfinite(timestamp) or (self.previous is not None and timestamp <= self.previous):
            self.interrupt()
            if isfinite(timestamp):
                self.last_untrusted = max(self.last_untrusted, timestamp)
            return
        if self.origin is None:
            self.origin = timestamp
        if self.previous is not None and (side != self.side or timestamp - self.previous > max(.65, 2.2 * self.period)):
            self.interrupt()
        self.previous, self.side = timestamp, side
        measured = {}
        if valid:
            for key in self.keys:
                angle = angles.get(key)
                if isinstance(angle, Real) and not isinstance(angle, bool) and 0 <= angle <= 180:
                    measured[key] = round(float(angle), 1)
        self.breaks.update(key for key in self.keys if key not in measured)
        if self.last_sample is not None and timestamp - self.last_sample + 1e-8 < self.period:
            return
        entry = {"time": round(timestamp - self.origin, 3), "valid": bool(measured), "angles": measured}
        if self.breaks:
            entry["breaks"] = [key for key in self.keys if key in self.breaks]
        if len(self.samples) == self.samples.maxlen:
            self.evicted_samples += 1
        self.samples.append(entry)
        self.last_sample = timestamp
        self.breaks.clear()

    def has_trusted_timing(self, start, end):
        return self.origin is not None and self.origin <= start < end and self.last_untrusted < start

    def rep(self, number, timing):
        start, _, _, end = timing
        if self.has_trusted_timing(start, end):
            if len(self.repetitions) == self.repetitions.maxlen:
                self.last_evicted_boundary_end = self.repetitions[0]["end"]
            self.repetitions.append({"number": number, "start": round(start - self.origin, 3),
                                     "end": round(end - self.origin, 3)})

    def snapshot(self):
        if not self.samples:
            return None
        window_start = self.samples[0]["time"]
        window_end = self.samples[-1]["time"]
        return {
            "version": 1, "sample_hz": self.hz, "truncated": self.evicted_samples > 0,
            "evicted_samples": self.evicted_samples,
            "boundaries_truncated": self.last_evicted_boundary_end >= window_start,
            "samples": list(self.samples),
            "boundaries": [rep for rep in self.repetitions if rep["end"] >= window_start and rep["start"] <= window_end],
        }
