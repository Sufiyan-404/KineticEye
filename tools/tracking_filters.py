"""Experimental time-based landmark filters for the benchmark only."""

from math import expm1, hypot, isfinite, pi


def blend(old, value, alpha):
    return tuple(a + alpha * (b - a) for a, b in zip(old, value))


class LandmarkFilter:
    def __init__(self, mode):
        if mode not in ("ema", "one-euro"):
            raise ValueError("Select ema or one-euro.")
        self.mode = mode
        self.context = None
        self.previous = None
        self.points = {}

    def update(self, timestamp, points, context):
        """Points use normalized image coordinates and detector visibility."""
        if not isfinite(timestamp):
            self.points.clear()
            self.previous = None
            return {}
        elapsed = timestamp - self.previous if self.previous is not None else 0.
        if context != self.context or not 0 < elapsed <= .25:
            self.points.clear()
        self.context, self.previous = context, timestamp
        result = {}
        active = {}
        for joint, (x, y, visibility) in points.items():
            if visibility < .65 or not all(isfinite(value) for value in (x, y, visibility)):
                continue
            raw = x, y
            filtered = raw
            velocity = 0., 0.
            if joint in self.points:
                last_raw, last_filtered, last_velocity = self.points[joint]
                velocity = tuple((current - last) / elapsed for current, last in zip(raw, last_raw))
                confidence = (visibility - .65) / .35
                if self.mode == "ema":
                    cutoff = (2 + min(10., 9 * hypot(*velocity))) * (.65 + .35 * confidence)
                    weight = -expm1(-2 * pi * cutoff * elapsed)
                else:
                    velocity = blend(last_velocity, velocity, alpha(1., elapsed))
                    cutoff = (1.25 + 6.5 * hypot(*velocity)) * (.65 + .35 * confidence)
                    weight = alpha(cutoff, elapsed)
                filtered = blend(last_filtered, raw, weight)
            active[joint] = raw, filtered, velocity
            result[joint] = filtered
        self.points = active
        return result


def alpha(cutoff, elapsed):
    scale = 2 * pi * cutoff * elapsed
    return scale / (1 + scale)
