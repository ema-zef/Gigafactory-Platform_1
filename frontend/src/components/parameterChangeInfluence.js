// Refines Equation 12's inconclusive region by the nominal sign. This is
// a directional tendency, not a probability that the outcome is favourable.
export const influenceRegions = Object.freeze({
  favourable: { label: "Favourable", color: "#15803d", fill: "#dcfce7" },
  unfavourable: { label: "Unfavourable", color: "#b91c1c", fill: "#fee2e2" },
  conditionalFavourable: { label: "Conditional favourable", color: "#a16207", fill: "#fef3c7" },
  conditionalUnfavourable: { label: "Conditional unfavourable", color: "#9a3412", fill: "#ffedd5" },
  neutral: { label: "Neutral", color: "#475569", fill: "#f1f5f9" },
  inconclusive: { label: "Inconclusive", color: "#6d28d9", fill: "#ede9fe" },
});

// A saved KPI reference is context only; it has no scientific reference token.
export function influenceMapContext(cases, referenceId, savedKpiReferenceName, analysedScenarioName) {
  const plotted = referenceId ? cases.filter(point => point.referenceId === referenceId) : cases.filter(point => !point.referenceId);
  const savedName = !referenceId && typeof savedKpiReferenceName === "string" ? savedKpiReferenceName.trim() : "";
  const analysedName = typeof analysedScenarioName === "string" && analysedScenarioName.trim()
    ? `Working from ${analysedScenarioName.trim()}` : "Current analysed route";
  const marker = referenceId
    ? { label: "R0", title: "Reference Scenario R0 · zero parameter variation" }
    : savedName ? { label: "S0", title: `Scientific baseline S0 · ${analysedName} · Δx=0, ΔP=0` } : null;
  return { plotted, savedName, analysedName, marker };
}

export function classifyRegionalImpact(nominal, lower, upper) {
  if (![nominal, lower, upper].every(Number.isFinite) || lower > nominal || nominal > upper) throw new RangeError("Impact bounds must contain the finite nominal change");
  if (lower > 0) return "favourable";
  if (upper < 0) return "unfavourable";
  if (lower === 0 && upper === 0) return "neutral";
  if (nominal > 0) return "conditionalFavourable";
  if (nominal < 0) return "conditionalUnfavourable";
  return "inconclusive";
}

// Two-axis map: nominal sign is horizontal; signed margin in the nominal
// direction is vertical. Positive margin guarantees that direction for all
// admissible outcomes. Negative margin allows its reversal. At zero, the
// conditional region includes the boundary (zero may be attained).
export function influencePoint(analysis) {
  const { change: nominal, lower, upper } = analysis;
  return { nominal, lower, upper, region: classifyRegionalImpact(nominal, lower, upper), margin: nominal > 0 ? lower : nominal < 0 ? -upper : 0 };
}

export function makeInfluenceCase({ id, parameterId, label, unit = "", reference, deltaX, analysis }) {
  if (!parameterId || !Number.isFinite(deltaX) || !Number.isFinite(reference)) throw new RangeError("Select a numeric investigated parameter and enter its change");
  if (!Number.isFinite(reference + deltaX)) throw new RangeError("The resulting input value must be finite");
  return { id, parameterId, label, unit, reference, deltaX, current: reference + deltaX, ...influencePoint(analysis) };
}

export function appendInfluenceCases(existing, points, prefix, referenceId) {
  const last = existing.reduce((highest, { id }) => {
    if (!id.startsWith(prefix)) return highest;
    return Math.max(highest, Number(id.slice(prefix.length)) || 0);
  }, 0);
  return [...existing, ...points.map((point, index) => ({
    ...point, referenceId, id: `${prefix}${last + index + 1}`,
  }))];
}

export function comparisonBasis({ responses, groups, referenceScale, name, model }) {
  const objectives = responses.map(({ id, q, lambda, targetReference, reference }) => ({ id, name: name(id), goal: q === 1 ? "Maximize" : "Minimize", importance: lambda, targetReference, reference })).sort((a, b) => a.id.localeCompare(b.id));
  const parameters = [...new Set(groups.flatMap(([target, edges]) => [target, ...edges.map(edge => edge.source)]))].sort();
  return {
    model, objectives,
    signature: JSON.stringify([model, objectives.map(({ id, goal, importance, targetReference, reference }) => [id, goal, importance, targetReference, reference]), groups, parameters.map(id => [id, referenceScale(id)])]),
  };
}
