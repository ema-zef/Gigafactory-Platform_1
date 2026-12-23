import { normalizeMatrixRelationships } from "./interdependencyMatrix.js";

export const MAX_INFLUENCES = 5;
export const WEIGHT_UNITS = 10;
export const weightUnits = weight => Math.round(weight * WEIGHT_UNITS);
export const starRating = units => units === 1 ? "½★" : `${"★".repeat(Math.floor(units / 2))}${units % 2 ? "½" : ""}`;

export function incomingGroups(relationships) {
  const groups = new Map();
  for (const edge of relationships) {
    if (!groups.has(edge.target)) groups.set(edge.target, []);
    groups.get(edge.target).push(edge);
  }
  return groups;
}

// Constrained largest-remainder rounding: preserve exact proportional shares
// as closely as possible, with at least one half-star for every active edge.
// Ties use the persisted group order, not a random or display-dependent order.
function distribute(edges, total) {
  if (!edges.length) return [];
  const allocations = new Array(edges.length).fill(0);
  const ratios = edges.map(edge => edge.weight ? weightUnits(edge.weight) : 1);
  let pending = edges.map((_, index) => index);
  let remaining = total;
  while (pending.length) {
    const denominator = pending.reduce((sum, index) => sum + ratios[index], 0);
    const belowMinimum = pending.filter(index => remaining * ratios[index] < denominator);
    if (!belowMinimum.length) {
      const ranked = pending.map(index => {
        const numerator = remaining * ratios[index];
        allocations[index] = Math.floor(numerator / denominator);
        return { index, remainder: numerator % denominator };
      }).sort((a, b) => b.remainder - a.remainder || a.index - b.index);
      const leftover = remaining - pending.reduce((sum, index) => sum + allocations[index], 0);
      for (let i = 0; i < leftover; i++) allocations[ranked[i].index]++;
      break;
    }
    for (const index of belowMinimum) allocations[index] = 1;
    remaining -= belowMinimum.length;
    pending = pending.filter(index => !belowMinimum.includes(index));
  }
  return edges.map((edge, index) => ({ ...edge, weight: allocations[index] / WEIGHT_UNITS }));
}

function balanceGroup(group) {
  if (!group.length) return [];
  // Keep old oversized groups intact for manual resolution; never drop edges.
  if (group.length > MAX_INFLUENCES) return group;
  if (group.every(edge => edge.weight) && group.reduce((sum, edge) => sum + weightUnits(edge.weight), 0) === WEIGHT_UNITS) return group;
  // Old scenarios without ratings start with the closest equal allocation.
  return distribute(group.map(edge => edge.weight ? edge : { ...edge, weight: 1 / WEIGHT_UNITS }), WEIGHT_UNITS);
}

export function initializeMatrixWeights(relationships) {
  const edges = normalizeMatrixRelationships(relationships);
  const groups = incomingGroups(edges);
  const balanced = new Map([...groups].map(([target, group]) => [target, new Map(balanceGroup(group).map(edge => [edge.source, edge]))]));
  return edges.map(edge => balanced.get(edge.target).get(edge.source));
}

// Old matrix IDs grouped equal equipment parameters across all route steps.
// Only remap an old edge when each grouped endpoint uniquely identifies an
// occurrence; ambiguous or conflicting links remain visible as legacy links.
export function migrateUnambiguousMatrixRelationships(edges, occurrences) {
  const candidates = new Map();
  for (const option of occurrences) {
    if (!candidates.has(option.labelIdentifier)) candidates.set(option.labelIdentifier, []);
    candidates.get(option.labelIdentifier).push(option.value);
  }
  const resolve = id => {
    if (!id.startsWith('["equipment",')) return id;
    const matches = candidates.get(id) ?? [];
    return matches.length === 1 ? matches[0] : null;
  };
  let result = edges;
  for (const [oldTarget, group] of incomingGroups(edges)) {
    const mapped = group.map(edge => ({ ...edge, source: resolve(edge.source), target: resolve(edge.target) }));
    if (mapped.some(edge => !edge.source || !edge.target || edge.source === edge.target)) continue;
    if (mapped.every((edge, index) => edge.source === group[index].source && edge.target === group[index].target)) continue;
    const target = mapped[0].target;
    const outside = result.filter(edge => edge.target !== oldTarget && edge.target === target);
    const sources = [...outside, ...mapped].map(edge => edge.source);
    if (sources.length > MAX_INFLUENCES || new Set(sources).size !== sources.length) continue;
    const byOldSource = new Map(group.map((edge, index) => [edge.source, mapped[index]]));
    result = result.map(edge => edge.target === oldTarget ? byOldSource.get(edge.source) ?? edge : edge);
  }
  return result === edges ? edges : initializeMatrixWeights(result);
}

export function matrixWeightsValid(relationships) {
  return [...incomingGroups(relationships).values()].every(group =>
    group.length <= MAX_INFLUENCES && group.every(edge => Number.isInteger(weightUnits(edge.weight)) && edge.weight >= .1 && edge.weight <= 1 && Math.abs(edge.weight * WEIGHT_UNITS - weightUnits(edge.weight)) < 1e-8) &&
    group.reduce((sum, edge) => sum + weightUnits(edge.weight), 0) === WEIGHT_UNITS);
}

function replaceGroup(edges, target, group) {
  const replacements = new Map(group.map(edge => [edge.source, edge]));
  const result = edges.flatMap(edge => {
    if (edge.target !== target) return [edge];
    const replacement = replacements.get(edge.source);
    replacements.delete(edge.source);
    return replacement ? [replacement] : [];
  });
  return [...result, ...replacements.values()];
}

export function setMatrixWeight(edges, source, target, units) {
  const group = edges.filter(edge => edge.target === target);
  const selected = group.find(edge => edge.source === source);
  const others = group.filter(edge => edge.source !== source);
  const max = WEIGHT_UNITS - others.length;
  if (!selected || group.length > MAX_INFLUENCES || !Number.isInteger(units) || units < (others.length ? 1 : WEIGHT_UNITS) || units > max) return edges;
  if (weightUnits(selected.weight) === units && matrixWeightsValid(group)) return edges;
  return replaceGroup(edges, target, [{ ...selected, weight: units / WEIGHT_UNITS }, ...distribute(others, WEIGHT_UNITS - units)]);
}

// Relative uncertainty is a percentage of the nominal weight, not percentage points.
// Zero/absent preserves legacy deterministic behavior. The scientific simplex
// calculation applies the joint sum-to-one constraint to all admissible weights.
export function setMatrixWeightUncertainty(edges, source, target, percent) {
  if (!Number.isInteger(percent) || percent < 0 || percent > 99) return edges;
  return edges.map(edge => {
    if (edge.source !== source || edge.target !== target || !edge.weight) return edge;
    const { weight_uncertainty: previous, ...rest } = edge;
    return percent ? { ...rest, weight_uncertainty: percent } : rest;
  });
}

export function setMatrixSensitivity(edges, source, target, category) {
  if (!["", "weak", "moderate", "strong"].includes(category)) return edges;
  return edges.map(edge => {
    if (edge.source !== source || edge.target !== target || !edge.weight) return edge;
    const { sensitivity_category: previous, ...rest } = edge;
    return category ? { ...rest, sensitivity_category: category } : rest;
  });
}

// Older server snapshots cannot store sensitivity categories. Recover only
// missing categories for unchanged source/target/direction/weight tuples from
// the same scenario's browser draft; never restore deleted or altered edges.
export function restoreMissingSensitivityCategories(snapshot, cachedDraft) {
  const cached = new Map(normalizeMatrixRelationships(cachedDraft).map(edge => [JSON.stringify([edge.source, edge.target]), edge]));
  return initializeMatrixWeights(snapshot).map(edge => {
    if (edge.sensitivity_category) return edge;
    const previous = cached.get(JSON.stringify([edge.source, edge.target]));
    return previous?.sensitivity_category && previous.weight === edge.weight && previous.direction === edge.direction
      ? { ...edge, sensitivity_category: previous.sensitivity_category } : edge;
  });
}

export function updateMatrixDependency(edges, source, target, direction) {
  if (!source || !target || source === target || ![null, "increase", "decrease"].includes(direction)) return edges;
  const group = edges.filter(edge => edge.target === target);
  const existing = group.find(edge => edge.source === source);
  if (direction === null) return existing ? replaceGroup(edges, target, balanceGroup(group.filter(edge => edge.source !== source))) : edges;
  if (existing) return edges.map(edge => edge === existing ? { ...edge, direction } : edge);
  if (group.length >= MAX_INFLUENCES) return edges;
  const newEdge = { source, target, direction };
  const currentUnits = group.map(edge => weightUnits(edge.weight));
  if (!group.length || Math.max(...currentUnits) - Math.min(...currentUnits) <= 1) {
    return replaceGroup(edges, target, distribute([...group, newEdge].map(edge => ({ ...edge, weight: .1 })), WEIGHT_UNITS));
  }
  const newUnits = Math.round(WEIGHT_UNITS / (group.length + 1));
  return replaceGroup(edges, target, [...distribute(group, WEIGHT_UNITS - newUnits), { ...newEdge, weight: newUnits / WEIGHT_UNITS }]);
}
