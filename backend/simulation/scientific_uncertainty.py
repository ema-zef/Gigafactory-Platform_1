"""Sample a captured local scientific model, then use validated KPI overrides.

Each original normalized weight group is drawn once per iteration. Inherited
anode rows and split shared contributions refer to that same draw. This is a
uniform probability assumption on each feasible simplex, not an empirical
probability law or the interval solver's worst-case envelope.
"""
import math
from collections import defaultdict
from random import Random

from simulation.parameter_overrides import apply_simulation_case
from simulation.scientific_weight_sampling import NormalizedWeightSampler

EPS = 1e-10


def identity(change):
    # The existing override layer additionally checks route/config ownership.
    return (change.scope, change.record_id, change.branch, change.occurrence_id, change.field)


def extreme_abs(sampler, coefficients):
    weights = [lo for lo, _ in sampler.bounds]
    remainder = 1 - math.fsum(weights)
    for i in sorted(range(len(weights)), key=lambda i: -coefficients[i]):
        added = max(0, min(remainder, sampler.bounds[i][1] - weights[i]))
        weights[i] += added
        remainder -= added
    return math.fsum(w*c for w,c in zip(weights, coefficients))


class ScientificCaseSampler:
    def __init__(self, request, product, production, equipment):
        self.case = request.simulation_case
        model = self.case.scientific_model if self.case else None
        if model is None:
            raise ValueError("Capture a new simple or simultaneous scientific case and use it in KPI simulation before enabling scientific Monte Carlo.")
        self.model = model
        self.nodes = model.nodes
        self.roots = {i: node.delta / node.scale for i,node in enumerate(self.nodes) if node.delta is not None}
        self.samplers = [NormalizedWeightSampler(group.weights, group.uncertainty) for group in model.groups]
        self.rows = {row.target: row for row in model.rows}
        self.n = len(self.nodes)
        if not self.roots or len(self.rows) != len(model.rows) or set(self.rows) != set(range(self.n)) - self.roots.keys():
            raise ValueError("Scientific model must define one row for every non-controlled parameter.")
        if len({identity(n.parameter) for n in self.nodes}) != self.n:
            raise ValueError("Scientific model contains duplicate parameter identities.")
        for row in model.rows:
            if row.group >= len(self.samplers):
                raise ValueError("Scientific row references an unavailable original weight group.")
            count = len(self.samplers[row.group].nominal)
            shares = [0.0] * count
            for link in row.links:
                if link.weight_index >= count or (link.source is not None and link.source >= self.n):
                    raise ValueError("Scientific link references an unavailable parameter or weight.")
                if link.source is None and link.coefficient != 0:
                    raise ValueError("An inactive scientific link must have zero response.")
                shares[link.weight_index] += link.share
            if any(abs(s-1)>EPS for s in shares):
                raise ValueError("Shared contributions must preserve the original weight exactly.")
        if set(row.group for row in model.rows) != set(range(len(self.samplers))):
            raise ValueError("Scientific model contains unused weight groups.")
        # Validate all identities, including nominally zero downstream changes.
        # Matrix-only inputs may be skipped by the existing KPI mapping; they
        # remain in propagation even though the engine does not read them.
        check_case = self.case.model_copy(update={"changes": [node.parameter for node in self.nodes]})
        _, _, _, _, check = apply_simulation_case(request.model_copy(update={"simulation_case":check_case}),
                                                  product, production, equipment, allow_empty=True)
        self.mapped = {(c["scope"],c["record_id"],c["branch"],c["occurrence_id"],c["field"]) for c in check["applied"]}
        self.skipped = check["skipped"]
        if not self.mapped:
            raise ValueError("This scientific model has no eligible fields mapped to the KPI engine.")
        self.order = []
        pending = set(self.rows)
        while pending:
            available = [i for i in sorted(pending) if all(link.source not in pending or not link.coefficient for link in self.rows[i].links)]
            if not available:
                break
            self.order.extend(available)
            pending.difference_update(available)
        self.cyclic = bool(pending)
        if self.cyclic:
            if len(pending) > 100:
                raise ValueError("Scientific Monte Carlo supports at most 100 coupled feedback parameters per case.")
            self._verify_stability()
        # Verify the serialized graph reproduces the captured nominal overrides.
        # A stale/malformed graph cannot silently substitute a different case.
        nominal = self.values([sampler.nominal for sampler in self.samplers])
        lookup = {identity(node.parameter): (node, value) for node, value in zip(self.nodes, nominal)}
        sent = {}
        for change in self.case.changes:
            key = identity(change)
            if key in sent or key not in lookup:
                raise ValueError("Scientific model and captured KPI changes disagree; capture the case again.")
            sent[key] = change.value
        for key,(node,value) in lookup.items():
            actual = sent.get(key, node.parameter.value)
            if abs(actual-value) > max(1e-12, 1e-8 * max(abs(value), abs(node.parameter.value), node.scale * 1e-4)):
                raise ValueError(f"Scientific model does not reproduce the captured nominal change for {node.parameter.field}; capture the case again.")
        # Replay captured local nominal values for mapped fields even when their
        # requested change is zero, if the live/frozen master row differs.
        # Otherwise a zero-delta node could silently use a different baseline.
        steps = {(branch, step.matrix_occurrence_id or step.id): step
                 for branch in ("cathode", "anode", "assembly")
                 for step in getattr(request, f"{branch}_route")}
        self.frozen_overrides = set()
        for key,(node,_) in lookup.items():
            if key not in self.mapped:
                continue
            p = node.parameter
            if p.scope == "equipment":
                step = steps[(p.branch, p.occurrence_id)]
                raw = step.quality_rate if p.field == "quality_rate" else equipment[p.record_id].get(p.field)
            else:
                raw = (product if p.scope == "product" else production).get(p.field)
            try:
                same = math.isfinite(float(raw)) and math.isclose(float(raw), p.value, rel_tol=1e-12, abs_tol=0.)
            except (TypeError, ValueError, OverflowError):
                same = False
            if not same:
                self.frozen_overrides.add(key)
        self.nominal_case = self.case.model_copy(update={"changes": [
            *self.case.changes,
            *(node.parameter for key,(node,_) in lookup.items()
              if key in self.frozen_overrides and key not in sent)
        ]})
        self.variable_groups = sum(bool(s.free) for s in self.samplers)

    def _verify_stability(self):
        # Same sufficient contraction test as the frontend, but account for
        # original shared contributions before optimizing their normalized mass.
        differences = {i:1.0 for i in self.rows}
        for _ in range(max(1,2*len(self.rows))):
            next_values = {}
            for i,row in self.rows.items():
                coeff = [0.0] * len(self.samplers[row.group].nominal)
                for link in row.links:
                    coeff[link.weight_index] += link.share * abs(link.coefficient) * differences.get(link.source,0.)
                next_values[i] = extreme_abs(self.samplers[row.group],coeff)
            differences = next_values
            if max(differences.values(), default=0.) < 1-1e-9:
                return
        raise ValueError("Scientific feedback is not guaranteed stable for every admissible weight draw.")

    def values(self, weights):
        relative = dict(self.roots)
        def coefficients(row):
            return [(link.source, weights[row.group][link.weight_index]*link.share*link.coefficient) for link in row.links]
        for i in self.order:
            relative[i] = math.fsum(relative.get(j,0.)*c for j,c in coefficients(self.rows[i]))
        if self.cyclic:
            # Remaining cyclic/downstream nodes solve the sampled linear
            # fixed-point equations; NumPy is an existing backend dependency.
            import numpy as np
            pending = sorted(set(self.rows)-relative.keys())
            index = {i:j for j,i in enumerate(pending)}
            a = np.eye(len(pending))
            b = np.zeros(len(pending))
            for i in pending:
                for source,c in coefficients(self.rows[i]):
                    if source in index:
                        a[index[i],index[source]] -= c
                    else:
                        b[index[i]] += relative.get(source,0.)*c
            try:
                x = np.linalg.solve(a,b)
            except np.linalg.LinAlgError as error:
                raise ValueError("Sampled scientific feedback equations are singular.") from error
            if not np.all(np.isfinite(x)) or not np.allclose(a@x,b,rtol=1e-8,atol=1e-10):
                raise ValueError("Sampled scientific feedback solution is not reliable.")
            relative.update((i,float(x[index[i]])) for i in pending)
        values = [node.parameter.value + (node.delta if node.delta is not None else relative[i]*node.scale)
                  for i,node in enumerate(self.nodes)]
        if any(not math.isfinite(v) for v in values):
            raise ValueError("Scientific propagation produced a non-finite value.")
        return values

    def draw(self, rng: Random):
        values = self.values([sampler.draw(rng) for sampler in self.samplers])
        return self.case.model_copy(update={"changes":[node.parameter.model_copy(update={"value":value})
                 for node,value in zip(self.nodes,values) if value != node.parameter.value or identity(node.parameter) in self.frozen_overrides]})

    def reject_overlap(self, branch, occurrence, fields):
        for node in self.nodes:
            p = node.parameter
            if p.scope == "equipment" and p.branch == branch and p.occurrence_id == occurrence and p.field in fields:
                raise ValueError(f"{branch} · {p.field}: the scientific model already controls this equipment range. Deselect its equipment uncertainty or choose scientific-only mode to avoid double counting.")

    def metadata(self):
        return {"case":self.case.name, "weight_groups":len(self.samplers),
                "variable_groups":self.variable_groups,"parameters":self.n,
                "mapped_parameters":len(self.mapped), "replayed_captured_nominals":len(self.frozen_overrides),
                "unmapped_fields":sorted({v["field"] for v in self.skipped}),
                "distribution":"uniform_on_feasible_weight_simplex",
                "shared_original_groups":True}
