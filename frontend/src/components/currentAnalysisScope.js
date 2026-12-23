import { incomingGroups } from "./matrixWeights.js";
import { cathodeAnodePairs } from "./electrodeInfluence.js";
import { numericReference } from "./scientificWeights.js";
import { isUnweightedLegacyGroup } from "./matrixWeightValidation.js";

export function isCurrentParameterId(id) {
  try {
    const parts = JSON.parse(id);
    return Array.isArray(parts) && parts.every(part => typeof part === "string" && part.length > 0) &&
      ((parts[0] === "equipment_occurrence" && parts.length === 4) ||
       (["product_configuration", "production_configuration"].includes(parts[0]) && parts.length === 3));
  } catch { return false; }
}

// Read-only projection. Historical identifiers are not guessed or remapped.
// Rebase only a partially retained incoming group, never its stored weights.
export function currentAnalysisScope(relationships, parameters, { requireNumeric = false, controlledIds = [] } = {}) {
  const available = new Map([...parameters].filter(([id, option]) =>
    isCurrentParameterId(id) && option && !option.legacy &&
    (!requireNumeric || numericReference(option.referenceValue) !== null)));
  // An explicitly varied input is a prescribed value, not a response to
  // its upstream influences. Ignore incoming edges for that calculation only.
  // Non-current/invalid selections cannot suppress required-source checks.
  const controlled = new Set([...controlledIds].filter(id => available.has(id)));
  const groups = incomingGroups(relationships.filter(edge => !controlled.has(edge.target)));
  // Only present targets warrant remediation; missing legacy/foreign targets
  // are historical and must never block the current analysis.
  const unresolvedSources = [...groups].flatMap(([target, edges]) =>
    available.has(target) ? edges.filter(edge => !available.has(edge.source)) : []);
  const blockedTargets = new Set();
  const pairs = cathodeAnodePairs(available);
  const usable = id => available.has(id) && !blockedTargets.has(id);
  // A target whose entire incoming group is unavailable is not an
  // independently evaluated objective. Propagate that exclusion downstream.
  let changed = true;
  while (changed) {
    changed = false;
    for (const [target, edges] of groups) {
      if (usable(target) && (isUnweightedLegacyGroup(edges) || !edges.some(edge => usable(edge.source)))) {
        blockedTargets.add(target); changed = true;
      }
    }
    for (const [cathode, anode] of pairs) {
      if (blockedTargets.has(cathode) && !controlled.has(anode) && !groups.has(anode) && usable(anode)) {
        blockedTargets.add(anode); changed = true;
      }
    }
  }
  const active = [], storedActive = [], omittedTargets = new Set(), partialTargets = new Set();
  let omittedRelationshipCount = 0;
  for (const [target, edges] of groups) {
    const retained = usable(target) ? edges.filter(edge => usable(edge.source)) : [];
    if (retained.length !== edges.length) {
      omittedTargets.add(target);
      omittedRelationshipCount += edges.length - retained.length;
    }
    if (!retained.length) continue;
    storedActive.push(...retained);
    if (retained.length === edges.length) { active.push(...retained); continue; }
    partialTargets.add(target);
    const total = retained.reduce((sum, edge) => sum + edge.weight, 0);
    // Invalid surviving weights are still validation errors. Never invent
    // contributions to conceal an invalid group.
    const valid = retained.every(edge => Number.isFinite(edge.weight) && edge.weight > 0 && edge.weight <= 1);
    active.push(...(valid && total > 0 ? retained.map(edge => ({ ...edge, weight: edge.weight / total })) : retained));
  }
  const eligible = new Map([...available].filter(([id]) => !blockedTargets.has(id)));
  // A complete incoming cathode group can still provide the template for an
  // uncontrolled anode response. Retain it for inheritance only; calculation
  // callers must remove all incoming edges to their prescribed inputs after
  // electrode inheritance. Inaccessible upstream edges are never revived.
  const inheritanceEdges = [...active];
  for (const [target, edges] of incomingGroups(relationships)) {
    if (controlled.has(target) && pairs.has(target) && !controlled.has(pairs.get(target)) &&
        eligible.has(pairs.get(target)) && edges.every(edge => eligible.has(edge.source) && Number.isFinite(edge.weight) && edge.weight > 0) &&
        Math.abs(edges.reduce((total, edge) => total + edge.weight, 0) - 1) < 1e-8) {
      inheritanceEdges.push(...edges);
    }
  }
  return { available, eligible, inheritanceEdges, blockedTargets, partialTargets, omittedTargets, active, storedActive, unresolvedSources,
    omittedGroupCount: omittedTargets.size, omittedRelationshipCount, renormalizedGroupCount:partialTargets.size };
}

export function requireResolvedSources(scope) {
  if (scope.unresolvedSources.length) throw new Error(
    `Current analysis paused: ${scope.unresolvedSources.length} required source relationship(s) are unavailable. Open Review unavailable influences in the Hybrid Interdependency Matrix, restore the source or confirm removal, then recalculate. No saved relationships changed.`);
}
