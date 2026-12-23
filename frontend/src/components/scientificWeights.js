// Scientific framework (equations 1–13). A star rating is a nominal alpha,
// never a derivative. Quantitative response functions and derivatives must
// come from measurements or a separately supplied model.
const EPS = 1e-10;

export function weightBounds(edges) {
  if (!edges.length || Math.abs(edges.reduce((sum, e) => sum + e.weight, 0) - 1) > EPS) throw new RangeError("Nominal weights must sum to one");
  const raw = edges.map(({ weight, weight_uncertainty = 0 }) => {
    if (!Number.isFinite(weight) || weight <= 0 || weight > 1 || !Number.isInteger(weight_uncertainty) || weight_uncertainty < 0 || weight_uncertainty > 99) throw new RangeError("Invalid contribution weight or uncertainty");
    return { lower: weight * (1 - weight_uncertainty / 100), upper: Math.min(1, weight * (1 + weight_uncertainty / 100)) };
  });
  // Equation 2: intersect individual boxes with the jointly normalized simplex.
  return raw.map((bound, i) => ({
    // The nominal allocation is feasible by construction; clamp only floating
    // point roundoff that would otherwise exclude it from its own bounds.
    lower: Math.min(edges[i].weight, Math.max(bound.lower, 1 - raw.reduce((sum, b, j) => sum + (i === j ? 0 : b.upper), 0))),
    upper: Math.max(edges[i].weight, Math.min(bound.upper, 1 - raw.reduce((sum, b, j) => sum + (i === j ? 0 : b.lower), 0))),
  }));
}

// Exact extremum of a linear response on the box-constrained weight simplex.
// Allocating residual mass in coefficient order is optimal for this polytope.
export function extremalWeights(edges, coefficients, maximize = false) {
  if (coefficients.length !== edges.length || coefficients.some(c => !Number.isFinite(c))) throw new RangeError("A finite coefficient is required for every influence");
  const bounds = weightBounds(edges);
  const weights = bounds.map(b => b.lower);
  let remainder = 1 - weights.reduce((sum, w) => sum + w, 0);
  const order = coefficients.map((c, i) => ({ c, i })).sort((a, b) => (maximize ? b.c - a.c : a.c - b.c) || a.i - b.i);
  for (const { i } of order) {
    const added = Math.max(0, Math.min(remainder, bounds[i].upper - weights[i]));
    weights[i] += added;
    remainder -= added;
  }
  if (Math.abs(remainder) > EPS) throw new RangeError("Infeasible uncertainty bounds");
  return { weights, value: weights.reduce((sum, w, i) => sum + w * coefficients[i], 0) };
}

function finite(value, name) {
  if (!Number.isFinite(value)) throw new RangeError(`${name} must be a finite number`);
  return value;
}

function signedCoefficients(response, field) {
  return response.edges.map((edge, i) => {
    const t = response.terms[i];
    if (!t || !["increase", "decrease"].includes(edge.direction)) throw new RangeError("Every influence requires a signed response term");
    const sign = edge.direction === "increase" ? 1 : -1;
    return sign * finite(field(t), "Response coefficient");
  });
}

function weighted(weights, coefficients) {
  return weights.reduce((sum, w, i) => sum + w * coefficients[i], 0);
}

export function numericReference(value) {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

// Objective importance (lambda) is independent of relationship contribution (alpha).
export function objectiveImportance(objectives, getValue) {
  const weights = new Map(objectives.map(([id]) => [id, objectives.length === 1 ? 1 : numericReference(getValue(id)) ?? 1 / objectives.length]));
  const total = [...weights.values()].reduce((sum, weight) => sum + weight, 0);
  return { weights, total, valid: weights.size > 0 && [...weights.values()].every(weight => weight > 0 && weight <= 1) && Math.abs(total - 1) <= EPS };
}

// Reference-calibrated Equation 1: Y = Y0 + sum(s_i alpha_i [y_i - y_i0]).
// Individual response intervals are in the target units, not raw input units.
// Empty response rows represent unchanged baseline conditions; partially
// entered rows must be completed rather than silently assuming a response.
export function calculateTargetResponse(edges, terms, reference) {
  const baseline = numericReference(reference);
  if (baseline === null) throw new RangeError("A numeric original target reference is required for calibration");
  weightBounds(edges);
  if (terms?.length !== edges.length) throw new RangeError("One response term is required per influence");
  const nominalCoefficients = [], lowerCoefficients = [], upperCoefficients = [];
  let hasInputUncertainty = false, hasResponseInputs = false;
  for (const [i, edge] of edges.entries()) {
    const term = terms[i] ?? {};
    if (!["increase", "decrease"].includes(edge.direction)) throw new RangeError("Invalid contribution direction");
    const entered = value => value != null && String(value).trim() !== "";
    if (![term.yReference, term.y, term.yLower, term.yUpper].some(entered)) {
      nominalCoefficients.push(0); lowerCoefficients.push(0); upperCoefficients.push(0);
      continue;
    }
    hasResponseInputs = true;
    const individualBaseline = numericReference(term.yReference);
    const nominal = numericReference(term.y);
    if (individualBaseline === null || nominal === null) throw new RangeError("Enter both the baseline and current nominal individual response, or leave the entire row blank for an unchanged input");
    const hasLower = term.yLower != null && String(term.yLower).trim() !== "";
    const hasUpper = term.yUpper != null && String(term.yUpper).trim() !== "";
    if (hasLower !== hasUpper) throw new RangeError("Enter both response bounds or leave both blank");
    const lower = hasLower ? numericReference(term.yLower) : nominal;
    const upper = hasUpper ? numericReference(term.yUpper) : nominal;
    if (lower === null || upper === null || lower > nominal || upper < nominal) throw new RangeError("Response bounds must be finite and contain the nominal response");
    hasInputUncertainty ||= lower !== upper;
    const sign = edge.direction === "increase" ? 1 : -1;
    nominalCoefficients.push(sign * (nominal - individualBaseline));
    lowerCoefficients.push(sign === 1 ? lower - individualBaseline : individualBaseline - upper);
    upperCoefficients.push(sign === 1 ? upper - individualBaseline : individualBaseline - lower);
  }
  const change = finite(weighted(edges.map(e => e.weight), nominalCoefficients), "Calculated response change");
  const changeLower = finite(Math.min(change, extremalWeights(edges, lowerCoefficients).value), "Lower response change");
  const changeUpper = finite(Math.max(change, extremalWeights(edges, upperCoefficients, true).value), "Upper response change");
  return { reference: baseline, nominal: finite(baseline + change, "Calculated nominal response"), lower: finite(baseline + changeLower, "Lower response bound"), upper: finite(baseline + changeUpper, "Upper response bound"), change, changeLower, changeUpper, hasInputUncertainty, hasResponseInputs };
}

// Each response supplies the configured target baseline, individual baseline
// and current responses, and derivatives. Eq. 10 derives ΔY from the same
// calibrated changes as Eq. 1. Lambda is fixed, not uncertain.
export function evaluateScientificResponses(responses, deltaX) {
  finite(deltaX, "Input change");
  if (!responses.length || Math.abs(responses.reduce((sum, r) => sum + r.lambda, 0) - 1) > EPS) throw new RangeError("Response importance weights must sum to one");
  let performance = 0, sensitivity = 0, change = 0, lower = 0, upper = 0, worstPerformance = 0, bestPerformance = 0, sensitivityLower = 0, sensitivityUpper = 0;
  const details = responses.map(response => {
    if (!Number.isFinite(response.lambda) || response.lambda <= 0 || !Number.isFinite(response.reference) || response.reference <= 0 || ![1, -1].includes(response.q) || response.terms?.length !== response.edges?.length) throw new RangeError("Each response requires positive lambda and reference, a direction and one term per influence");
    weightBounds(response.edges);
    const weights = response.edges.map(e => e.weight);
    const targetResponse = calculateTargetResponse(response.edges, response.terms, response.targetReference); // Eq. 1
    const dy = signedCoefficients(response, t => finite(t.dyDx, "Individual derivative") * finite(t.dxDxj, "Total input derivative")); // Eq. 3–4
    const absolute = targetResponse.nominal;
    const totalSensitivity = weighted(weights, dy);
    const finiteChange = targetResponse.change;
    const scale = response.q * response.lambda / response.reference; // Eq. 6–9
    performance += scale * absolute;
    sensitivity += scale * totalSensitivity;
    change += scale * finiteChange; // Eq. 10
    // Eq. 12, exact for independent response weight groups and entered response intervals.
    lower += scale * (scale >= 0 ? targetResponse.changeLower : targetResponse.changeUpper);
    upper += scale * (scale >= 0 ? targetResponse.changeUpper : targetResponse.changeLower);
    worstPerformance += scale * (scale >= 0 ? targetResponse.lower : targetResponse.upper);
    bestPerformance += scale * (scale >= 0 ? targetResponse.upper : targetResponse.lower);
    sensitivityLower += extremalWeights(response.edges, dy.map(v => scale * v)).value;
    sensitivityUpper += extremalWeights(response.edges, dy.map(v => scale * v), true).value;
    return { id: response.id, absolute, reference: response.reference, absoluteLower: targetResponse.lower, absoluteUpper: targetResponse.upper, totalSensitivity, finiteChange, approximateChange: totalSensitivity * deltaX }; // Eq. 5
  });
  lower = Math.min(lower, change);
  upper = Math.max(upper, change);
  return { details, performance, sensitivity, change, approximateChange: sensitivity * deltaX, lower, upper, worstPerformance: Math.min(worstPerformance, performance), bestPerformance: Math.max(bestPerformance, performance), sensitivityLower: Math.min(sensitivityLower, sensitivity), sensitivityUpper: Math.max(sensitivityUpper, sensitivity), classification: classifyImpact(lower, upper) }; // Eq. 11–12
}

export function classifyImpact(lower, upper) {
  finite(lower, "Lower bound"); finite(upper, "Upper bound");
  if (lower > upper) throw new RangeError("Inverted impact bounds");
  if (lower > 0) return "favourable";
  if (upper < 0) return "unfavourable";
  if (lower === 0 && upper === 0) return "neutral";
  return "inconclusive";
}

// Eq. 13: exact over the explicitly supplied finite feasible candidates and
// uncertainty realizations; not a claim about an unsampled continuous domain.
export function robustCandidate(candidates) {
  if (!candidates.length) throw new RangeError("At least one feasible candidate is required");
  return candidates.map(candidate => {
    if (!candidate.realizations?.length) throw new RangeError("Each candidate requires admissible realizations");
    return { id: candidate.id, worstPerformance: Math.min(...candidate.realizations.map(r => evaluateScientificResponses(r, 0).worstPerformance)) };
  }).reduce((best, candidate) => candidate.worstPerformance > best.worstPerformance ? candidate : best);
}
