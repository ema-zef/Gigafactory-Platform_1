import { isCurrentParameterId } from "./currentAnalysisScope.js";
import { incomingGroups } from "./matrixWeights.js";
import { numericReference } from "./scientificWeights.js";

// Authoring is distinct from numeric analysis. The passed parameter map is
// built exclusively from the current route's eligible configuration fields.
// An enabled field with no numeric value can participate in a draft.
export function relationshipAuthoringScope(relationships, parameters) {
  const available = new Map([...parameters].filter(([id, option]) =>
    isCurrentParameterId(id) && option && !option.legacy));
  const groups = incomingGroups(relationships);
  const unresolvedSources = [...groups].flatMap(([target, edges]) =>
    available.has(target) ? edges.filter(edge => !available.has(edge.source)) : []);
  const blockedTargets = new Set(unresolvedSources.map(edge => edge.target));
  const visible = relationships.filter(edge => available.has(edge.source) && available.has(edge.target));
  return { available, options:[...available.values()], visible, unresolvedSources, blockedTargets };
}

export const hasNumericParameterValue = option => numericReference(option?.referenceValue) !== null;

// Distinguish an absent API field from a flag that is disabled for this exact
// product. Never infer eligibility or borrow it from another product record.
export function productParameterAvailability(record, field) {
  if (!record || !Object.hasOwn(record, field)) return "missing";
  if (record.interdependency_parameters?.[field] !== true) return "disabled";
  return numericReference(record[field]) === null ? "needs_value" : "ready";
}
