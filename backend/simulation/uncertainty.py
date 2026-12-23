"""Equipment and captured scientific-weight Monte Carlo through the KPI engine."""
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
    result_metrics = {"machines": overall["machines"], "operators": overall["operators"],
            "cost_per_cell": overall["costs"]["total"] / cells,
            "energy_per_cell": overall["energy"]["total"] / cells,
            "carbon_per_cell": overall["carbon"]["total"] / cells,
            "daily_cost": overall["costs"]["total"], "daily_energy": overall["energy"]["total"],
            "daily_carbon": overall["carbon"]["total"]}
    # Manufactured energy, not electricity consumed by the factory.
    if "cell_capacity_kwh" in result.get("product", {}):
        energy_output = float(cells) * float(result["product"]["cell_capacity_kwh"])
        if not math.isfinite(energy_output) or energy_output <= 0:
            raise ValueError("Produced battery energy must be positive for cost per kWh.")
        result_metrics["cost_per_kwh"] = float(overall["costs"]["total"]) / energy_output
        result_metrics["energy_per_kwh"] = float(overall["energy"]["total"]) / energy_output
        result_metrics["carbon_per_kwh"] = float(overall["carbon"]["total"]) / energy_output
    if not all(math.isfinite(float(value)) for value in result_metrics.values()):
        raise ValueError("A KPI is not finite.")
    return {key:float(value) for key,value in result_metrics.items()}


def run_uncertainty(request, equipment_lookup, baseline, evaluate, equipment_overrides=None, scientific_sampler=None):
    options = request.uncertainty
    mode = getattr(options, "mode", "equipment")
    if mode in ("scientific", "combined") and scientific_sampler is None:
        fail("Scientific Monte Carlo requires a captured scientific model.")
    tech_by_step = {(t.get("branch"), t.get("uncertainty_step_id")): t for t in baseline["technologies"]
                    if t.get("uncertainty_step_id") is not None}
    selected = []
    seen = set()
    for branch in ("cathode", "anode", "assembly"):
        for step in getattr(request, f"{branch}_route"):
            parameter = step.uncertainty_parameter
            if parameter is None or mode == "scientific":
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
                if scientific_sampler is not None:
                    scientific_sampler.reject_overlap(branch, getattr(step, "matrix_occurrence_id", None) or step.id,
                                                      PARAMETERS[parameter][:2])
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
    if not selected and mode != "scientific":
        fail("Select at least one eligible process step for uncertainty analysis")

    rng = random.Random(options.seed)
    scientific_rng = random.Random(options.seed ^ 0xA7C3915D)
    equipment_series = {i: {"branch": t.get("branch"), "technology_name": t.get("technology_name"),
                            "process":t.get("process"), "technology_id":t.get("technology_id"),
                            "baseline": t["machines"]["machines"], "values":[]}
                        for i,t in enumerate(baseline["technologies"]) if isinstance(t.get("machines"),dict)}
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
            if scientific_sampler is None:
                result = evaluate(sampled)
            else:
                result = evaluate(sampled, scientific_sampler.draw(scientific_rng))
            sampled_metrics = metrics(result)
            if set(sampled_metrics) != set(baseline_metrics):
                raise ValueError("The sampled result does not contain the same KPI fields as the nominal result.")
            for i, series in equipment_series.items():
                tech = result["technologies"][i]
                if (tech.get("branch"),tech.get("technology_id")) != (series["branch"],series["technology_id"]):
                    raise ValueError("A sampled result changed the manufacturing route identity.")
                series["values"].append(tech["machines"]["machines"])
        except (ValueError, ZeroDivisionError, OverflowError) as exc:
            fail(f"Uncertainty iteration {iteration + 1} is infeasible: {exc}")
        except HTTPException as exc:
            if exc.status_code != 422:
                raise
            fail(f"Uncertainty iteration {iteration + 1} is infeasible: {exc.detail}")
        for key, value in sampled_metrics.items():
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
    # Preserve the iteration alignment; marginal quantiles cannot describe a
    # weighted combination of correlated economic/environmental outcomes.
    score_fields = ("cost_per_kwh", "carbon_per_kwh", "energy_per_kwh", "machines")
    kpi_draws = {key: distributions[key] for key in score_fields} if all(
        key in distributions for key in score_fields) else None
    histograms = {key: histogram(values) for key, values in distributions.items()}
    return {"distribution": "uniform" if mode == "equipment" else "uniform_feasible_scientific_weights",
            "mode":mode, "iterations": options.iterations, "seed": options.seed,
            "scientific":scientific_sampler.metadata() if scientific_sampler is not None else None,
            "equipment_requirements":[{**{k:v for k,v in series.items() if k != "values"}, "position":i+1,
                                       **summarize(series["values"],discrete=True)} for i,series in equipment_series.items()],
            "production_mode": baseline.get("production_mode", "finished_cells"),
            "metrics": {key: {"deterministic": baseline_metrics[key],
                              **summarize(values, discrete=key in ("machines", "operators"))}
                        for key, values in distributions.items()},
            "kpi_draws": kpi_draws,
            "histograms": histograms, "cost_histogram": histograms["cost_per_cell"], "steps": steps}
