import { incomingGroups, MAX_INFLUENCES, WEIGHT_UNITS, weightUnits } from "./matrixWeights.js";

const validWeight = edge => Number.isInteger(weightUnits(edge.weight)) && edge.weight >= .1 && edge.weight <= 1 && Math.abs(edge.weight * WEIGHT_UNITS - weightUnits(edge.weight)) < 1e-8;
const numericWeight = edge => typeof edge.weight === "number" && Number.isFinite(edge.weight);
export const percentLabel = value => `${Number((value * 100).toFixed(4))}%`;

const occurrenceId = id => typeof id === "string" && id.startsWith('["equipment_occurrence",');

// Match the existing server compatibility rule. Entirely unweighted legacy
// groups are preserved in snapshots, but they are not modern weighted groups.
// A mixed group, or any group referencing an occurrence, must still validate.
export function isUnweightedLegacyGroup(edges) {
  return edges.length > 0 && edges.every(edge => edge.weight == null && !occurrenceId(edge.source) && !occurrenceId(edge.target));
}

export function preservedLegacyWeightGroups(relationships) {
  return [...incomingGroups(relationships)].filter(([,edges]) => isUnweightedLegacyGroup(edges)).map(([target,edges]) => ({target,count:edges.length}));
}

// Diagnostic only. Inspect exactly the existing save-validation constraints;
// never normalize, redistribute, remove, or otherwise mutate relationships.
export function matrixWeightIssues(relationships) {
  return [...incomingGroups(relationships)].flatMap(([target, edges]) => {
    if (isUnweightedLegacyGroup(edges)) return [];
    const invalid = edges.filter(edge => !validWeight(edge));
    const missing = edges.filter(edge => !numericWeight(edge));
    const total = edges.filter(numericWeight).reduce((sum, edge) => sum + edge.weight, 0);
    const units = edges.reduce((sum, edge) => sum + weightUnits(edge.weight), 0);
    const problems = [];
    if (edges.length > MAX_INFLUENCES) problems.push(`Exceeds maximum of ${MAX_INFLUENCES} influencing parameters`);
    if (invalid.length) problems.push(`${invalid.length} invalid or missing weight${invalid.length === 1 ? "" : "s"} (must be 10–100%, in 10% increments)`);
    if (units !== WEIGHT_UNITS) problems.push(missing.length ? "Total cannot be validated until missing weights are assigned" : "Total contribution is not 100%");
    return problems.length ? [{ target, count: edges.length, total, missingCount: missing.length, problems, invalidSources: invalid.map(edge => edge.source) }] : [];
  });
}

export function issueTotalLabel(issue) {
  return `${percentLabel(issue.total)}${issue.missingCount ? ` assigned; ${issue.missingCount} missing` : ""}`;
}

// Prefer the actual route occurrence name, including its context. Older or
// unavailable identifiers remain inspectable rather than being silently lost.
export function validationParameterLabel(id, parameters = new Map()) {
  const option = parameters.get(id);
  if (option?.label) {
    const parts = option.label.split(" / ");
    return parts.length > 1 ? `${parts.at(-1)} (${parts.slice(0,-1).join(" / ")})` : option.label;
  }
  try {
    const parts = JSON.parse(id);
    if (Array.isArray(parts)) {
      if (parts[0] === "equipment_occurrence" && parts.length === 4) return `${parts[3]} (${parts[1]}, occurrence ${parts[2]})`;
      if (parts[0] === "equipment" && parts.length === 2) return `${parts[1]} (legacy equipment group)`;
      if (parts[0] === "product_configuration" || parts[0] === "production_configuration") return `${parts[2]} (${parts[0] === "product_configuration" ? "Product" : "Production"}, record ${parts[1]})`;
    }
  } catch { /* Older plain identifiers remain visible. */ }
  return String(id);
}

export function matrixWeightIssueMessage(issues, parameters) {
  return ["Scenario not saved. The following target parameters need review:", ...issues.map(issue => `• ${validationParameterLabel(issue.target, parameters)} — ${issue.count} influencing parameter${issue.count === 1 ? "" : "s"}; ${issueTotalLabel(issue)}. ${issue.problems.join("; ")}.${issue.invalidSources.length ? ` Invalid/missing sources: ${issue.invalidSources.map(id => validationParameterLabel(id, parameters)).join(", ")}.` : ""}`), "Nothing was changed. Review the validation report in the Hybrid Interdependency Matrix."].join("\n\n");
}
