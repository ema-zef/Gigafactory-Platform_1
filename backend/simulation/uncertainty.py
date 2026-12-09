"""Independent, per-route-step uniform uncertainty over equipment sizing inputs."""
import math
import random
from statistics import mean

from fastapi import HTTPException


PARAMETERS = {
    "processing_time": ("processingtime_min", "processing_time_max", "min", {"cycle", "roll_cycle"}),
    "speed": ("speed_m_min", "speed_max", "m/min", {"speed", "speed_parent_web"}),
}


def fail(message):
    raise HTTPException(status_code=422, detail=message)


def bounds(equipment, parameter):
    low_key, high_key, _, _ = PARAMETERS[parameter]
    try:
        low, high = float(equipment[low_key]), float(equipment[high_key])
    except (KeyError, TypeError, ValueError, OverflowError):
        raise ValueError(f"Both {low_key} and {high_key} must be configured") from None
    if not (math.isfinite(low) and math.isfinite(high) and 0 < low <= high):
        raise ValueError(f"{low_key} and {high_key} must be finite, positive and ordered")
    return low, high


def summarize(values, discrete=False):
    ordered = sorted(values)
    def percentile(p):
        if discrete:
            return ordered[max(0, math.ceil(p * len(ordered)) - 1)]
        index = (len(ordered) - 1) * p
        left = math.floor(index)
        return ordered[left] + (ordered[math.ceil(index)] - ordered[left]) * (index - left)
    return {"min": ordered[0], "max": ordered[-1], "mean": mean(ordered),
            "p5": percentile(.05), "p25": percentile(.25), "p50": percentile(.5),
            "p75": percentile(.75), "p95": percentile(.95)}


def histogram(values, bins=15):
    lo, hi = min(values), max(values)
    if lo == hi:
        return [{"min": lo, "max": hi, "count": len(values)}]
    width = (hi - lo) / bins
    counts = [0] * bins
    for value in values:
        counts[min(bins - 1, int((value - lo) / width))] += 1
    return [{"min": lo + i * width, "max": hi if i == bins - 1 else lo + (i + 1) * width,
             "count": count} for i, count in enumerate(counts)]


def correlation(xs, ys):
    mx, my = mean(xs), mean(ys)
    vx = sum((x - mx) ** 2 for x in xs)
    vy = sum((y - my) ** 2 for y in ys)
    if not vx or not vy:
        return None
    return max(-1.0, min(1.0, sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / math.sqrt(vx * vy)))


def metrics(result):
    overall = result["overall"]
    cells = result["capacity"]["required_good_cells_day"]
    return {"machines": overall["machines"], "operators": overall["operators"],
            "cost_per_cell": overall["costs"]["total"] / cells,
            "energy_per_cell": overall["energy"]["total"] / cells,
            "carbon_per_cell": overall["carbon"]["total"] / cells,
            "daily_cost": overall["costs"]["total"], "daily_energy": overall["energy"]["total"],
            "daily_carbon": overall["carbon"]["total"]}


def run_uncertainty(request, equipment_lookup, baseline, evaluate, equipment_overrides=None):
    options = request.uncertainty
    tech_by_step = {(t.get("branch"), t.get("uncertainty_step_id")): t for t in baseline["technologies"]
                    if t.get("uncertainty_step_id") is not None}
    selected = []
    seen = set()
    for branch in ("cathode", "anode", "assembly"):
        for step in getattr(request, f"{branch}_route"):
            parameter = step.uncertainty_parameter
            if parameter is None:
                continue
            identity = (branch, step.id)
            label = f"{branch}: {step.technology_name or step.technology_id}"
            if not step.id or identity in seen or step.execution_mode != "in_house":
                fail(f"{label}: uncertainty requires a unique in-house route step")
            seen.add(identity)
            tech = tech_by_step.get(identity)
            if tech is None or step.technology_id not in equipment_lookup:
                fail(f"{label}: selected uncertainty step is not available in the simulation")
            machine = tech["machines"]
            low_key, _, unit, methods = PARAMETERS[parameter]
            if machine.get("capacity_method") not in methods:
                fail(f"{label}: {parameter} is not used by this equipment's capacity calculation")
            try:
                row = equipment_lookup[step.technology_id]
                override = (equipment_overrides or {}).get((branch, getattr(step, "matrix_occurrence_id", None) or step.id))
                low, high = bounds({**row, **override} if override else row, parameter)
            except ValueError as exc:
                fail(f"{label}: {exc}")
            if machine.get("capacity_method") == "roll_cycle" and high > machine["available_minutes_day"]:
                fail(f"{label}: maximum processing time exceeds the available minutes per day")
            selected.append({"identity": identity, "branch": branch, "step_id": step.id,
                             "technology_name": step.technology_name, "process": step.process,
                             "parameter": parameter, "unit": unit, "key": low_key,
                             "minimum": low, "maximum": high,
                             "baseline_machines": machine["machines"]})
    if not selected:
        fail("Select at least one eligible process step for uncertainty analysis")

    rng = random.Random(options.seed)
    baseline_metrics = metrics(baseline)
    distributions = {key: [] for key in baseline_metrics}
    step_samples = {s["identity"]: [] for s in selected}
    step_machines = {s["identity"]: [] for s in selected}
    step_capacity = {s["identity"]: [] for s in selected}
    for iteration in range(options.iterations):
        sampled = {}
        for s in selected:
            value = rng.uniform(s["minimum"], s["maximum"])
            sampled[s["identity"]] = (s["key"], value)
            step_samples[s["identity"]].append(value)
        try:
            result = evaluate(sampled)
        except ValueError as exc:
            fail(f"Uncertainty iteration {iteration + 1} is infeasible: {exc}")
        for key, value in metrics(result).items():
            distributions[key].append(value)
        for tech in result["technologies"]:
            identity = (tech.get("branch"), tech.get("uncertainty_step_id"))
            if identity in step_machines:
                step_machines[identity].append(tech["machines"]["machines"])
                step_capacity[identity].append(tech["machines"]["daily_capacity_per_machine"])

    steps = []
    for s in selected:
        identity = s["identity"]
        steps.append({**{k: v for k, v in s.items() if k not in ("identity", "key")},
                      "sampled_parameter": summarize(step_samples[identity]),
                      "machines": summarize(step_machines[identity], discrete=True),
                      "daily_capacity_per_machine": summarize(step_capacity[identity]),
                      "cost_correlation": correlation(step_samples[identity], distributions["cost_per_cell"])})
    histograms = {key: histogram(values) for key, values in distributions.items()}
    return {"distribution": "uniform", "iterations": options.iterations, "seed": options.seed,
            "production_mode": baseline.get("production_mode", "finished_cells"),
            "metrics": {key: {"deterministic": baseline_metrics[key],
                              **summarize(values, discrete=key in ("machines", "operators"))}
                        for key, values in distributions.items()},
            "histograms": histograms, "cost_histogram": histograms["cost_per_cell"], "steps": steps}
