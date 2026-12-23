"""Reproducible uniform draws from a bounded normalized weight simplex.

This module only samples one *original* incoming relationship group. An
integration layer must reuse each draw for inherited copies of the group,
split shared electrode contributions after sampling, and apply the existing
scientific propagation and validated KPI override path.
"""
from math import fsum, isfinite
from random import Random

EPS = 1e-10


def feasible_bounds(weights, uncertainty_percent):
    """Match the scientific frontend's relative contribution constraints."""
    weights = tuple(weights)
    uncertainty_percent = tuple(uncertainty_percent)
    if not weights or len(weights) != len(uncertainty_percent):
        raise ValueError("Provide one uncertainty percentage per contribution weight.")
    if any(not isfinite(w) or not 0 < w <= 1 for w in weights):
        raise ValueError("Contribution weights must be positive finite fractions.")
    if abs(fsum(weights) - 1) > EPS:
        raise ValueError("Contribution weights must sum to 100%.")
    if any(not isinstance(u, (int, float)) or not isfinite(u) or u != int(u)
           or not 0 <= u <= 99 for u in uncertainty_percent):
        raise ValueError("Relative uncertainties must be whole percentages from 0 to 99.")
    raw = [(w * (1 - u / 100), min(1., w * (1 + u / 100)))
           for w, u in zip(weights, uncertainty_percent)]
    return tuple(
        (min(w, max(lo, 1 - fsum(b for j, (_, b) in enumerate(raw) if j != i))),
         max(w, min(hi, 1 - fsum(a for j, (a, _) in enumerate(raw) if j != i))))
        for i, (w, (lo, hi)) in enumerate(zip(weights, raw))
    )


class NormalizedWeightSampler:
    """Uniform feasible draws by rejection in independent coordinates.

    Drawing all but a widest free coordinate uniformly in the feasible bounding
    box, setting the remaining coordinate to the normalization residual, then
    rejecting infeasible draws gives constant density on the simplex slice.
    Fixed coordinates are retained; all-fixed groups return nominal weights.
    Unlike clipping and renormalizing, the method does not bias the sample
    towards the faces or violate any configured bounds.
    """

    def __init__(self, weights, uncertainty_percent, max_attempts=10000):
        self.nominal = tuple(weights)
        self.bounds = feasible_bounds(self.nominal, uncertainty_percent)
        if not isinstance(max_attempts, int) or max_attempts < 1:
            raise ValueError("Sampling requires a positive retry limit.")
        self.max_attempts = max_attempts
        self.free = tuple(i for i, (a, b) in enumerate(self.bounds) if b - a > EPS)
        self.pivot = max(self.free, key=lambda i: self.bounds[i][1] - self.bounds[i][0]) if self.free else None

    def draw(self, rng: Random):
        if self.pivot is None:
            return self.nominal
        pivot = self.pivot
        lo, hi = self.bounds[pivot]
        for _ in range(self.max_attempts):
            result = list(self.nominal)
            for i in self.free:
                if i != pivot:
                    result[i] = rng.uniform(*self.bounds[i])
            residual = 1 - fsum(w for i, w in enumerate(result) if i != pivot)
            if lo <= residual <= hi:
                result[pivot] = residual
                return tuple(result)
        raise ValueError("Unable to sample feasible normalized weights within the retry limit; review this relationship group.")
