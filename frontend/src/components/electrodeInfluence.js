import { directionalParameterName } from "./parameterLabels.js";
import { numericReference } from "./scientificWeights.js";
import { electrodeProcessKey } from "./interdependencyMatrix.js";

const electrodeSides = new Set(["cathode", "anode"]);

function identity(id) {
  try {
    const value = JSON.parse(id);
    return Array.isArray(value) ? value : [];
  } catch { return []; }
}

export function electrodeBranch(id) {
  const [scope, branch, field] = identity(id);
  if (scope === "equipment_occurrence" && electrodeSides.has(branch)) return branch;
  if (scope === "product_configuration") {
    const name = String(field).toLowerCase();
    if (/(^|_)(cathode|cath)(_|$)/.test(name)) return "cathode";
    if (/(^|_)(anode|ano)(_|$)/.test(name)) return "anode";
  }
  return null;
}

const fieldKey = value => String(value ?? "").replace(/([a-z0-9])([A-Z])/g, "$1_$2")
  .toLowerCase().split(/[^a-z0-9]+/).filter(token => token && !/^(?:cathode|cath|anode|ano)$/.test(token)).join("_");

// Historical option snapshots have the canonical name and raw parameter field
// but not the process slot. Recover the process prefix without guessing a field.
function historicalProcess(option, canonical) {
  if (option.process) return electrodeProcessKey(option.process);
  const field = fieldKey(option.parameterName);
  const name = fieldKey(canonical);
  if (!field || !name.endsWith("_" + field)) return null;
  return electrodeProcessKey(name.slice(0, -field.length - 1));
}

export function cathodeAnodePairs(parameterById) {
  const buckets = new Map();
  const add = (key, side, id) => {
    if (!buckets.has(key)) buckets.set(key, { cathode: [], anode: [] });
    buckets.get(key)[side].push(id);
  };
  const equipment = [], occurrences = new Map();
  for (const [id, option] of parameterById) {
    const side = electrodeBranch(id);
    if (!side || !option || option.legacy) continue;
    const [scope, record, field, canonical] = identity(id);
    if (scope !== "equipment_occurrence") {
      add(JSON.stringify([scope, record, fieldKey(field)]), side, id);
      continue;
    }
    const slot = option.electrodeProcessSlot;
    const process = slot?.process ?? historicalProcess(option, canonical);
    equipment.push({id, side, field, canonical, option, slot, process});
    if (process) {
      const key = JSON.stringify([side, process]);
      if (!occurrences.has(key)) occurrences.set(key, new Set());
      occurrences.get(key).add(field);
    }
  }
  for (const {id, side, canonical, option, slot, process} of equipment) {
    if (process && option.parameterName) {
      // New slots use the full route's count, not the number of fields
      // surviving numeric/eligibility filters. Old snapshots only allow an
      // unambiguous single occurrence on both electrodes.
      const count = slot?.count ?? occurrences.get(JSON.stringify([side, process])).size;
      const index = slot ? slot.index : count === 1 ? 0 : null;
      if (!Number.isInteger(count) || count < 1 || !Number.isInteger(index) || index < 0 || index >= count) continue;
      const name = fieldKey(option.parameterName);
      if (name) add(JSON.stringify(["equipment_occurrence", process, count, index, name]), side, id);
    } else if (!slot) {
      // Compatibility with older tests/snapshots lacking raw field metadata:
      // only an exact canonical identifier can be paired, never a numbered
      // process guess.
      add(JSON.stringify(["equipment_canonical", fieldKey(canonical)]), side, id);
    }
  }
  return new Map([...buckets.values()].filter(({ cathode, anode }) => cathode.length === 1 && anode.length === 1)
    .map(({ cathode, anode }) => [cathode[0], anode[0]]));
}


export function inheritElectrodeRelationships(relationships, parameterById, rootIds = []) {
  const pairs = cathodeAnodePairs(parameterById);
  const groups = new Map();
  for (const edge of relationships) {
    if (!groups.has(edge.target)) groups.set(edge.target, []);
    groups.get(edge.target).push(edge);
  }
  const inherited = [];
  for (const [target, edges] of groups) {
    const anodeTarget = pairs.get(target);
    if (!anodeTarget || groups.has(anodeTarget)) continue;
    if (!edges.every(edge => parameterById.has(edge.source) && !parameterById.get(edge.source).legacy && electrodeBranch(edge.source) !== "anode" && Number.isFinite(edge.weight) && edge.weight > 0)) continue;
    const mapped = edges.map(edge => ({ ...edge, source: pairs.get(edge.source) ?? edge.source, target: anodeTarget, inheritedFrom: { source: edge.source, target: edge.target } }));
    if (mapped.some(edge => edge.source === edge.target) || new Set(mapped.map(edge => edge.source)).size !== mapped.length) continue;
    inherited.push(...mapped);
  }
  const base = [...relationships, ...inherited];
  const sharedPairs = new Map();
  for (const [target, edges] of groups) {
    if (electrodeBranch(target) || !parameterById.has(target) || parameterById.get(target).legacy) continue;
    if (!edges.every(edge => parameterById.has(edge.source) && !parameterById.get(edge.source).legacy && Number.isFinite(edge.weight) && edge.weight > 0)) continue;
    for (const edge of edges) {
      const anodeSource = pairs.get(edge.source);
      if (!anodeSource || anodeSource === target || edges.some(other => other.source === anodeSource)) continue;
      sharedPairs.set(edge, { ...edge, source: anodeSource, inheritedFrom: { source: edge.source, target: edge.target } });
    }
  }
  if (!sharedPairs.size || !rootIds.length) return base;

  // First identify which electrode paths can actually reach the shared
  // response. This provisional graph is used only for reachability, not
  // weight calculations.
  const provisional = new Map();
  for (const edge of [...base, ...sharedPairs.values()]) {
    if (!provisional.has(edge.target)) provisional.set(edge.target, []);
    provisional.get(edge.target).push(edge);
  }
  const graph = [...provisional].filter(([target, edges]) => parameterById.has(target) && !parameterById.get(target).legacy && edges.every(edge => parameterById.has(edge.source) && !parameterById.get(edge.source).legacy && Number.isFinite(edge.weight) && edge.weight > 0));
  const roots = new Set(rootIds.filter(Boolean));
  const reachable = new Set(roots);
  const scope = electrodeEdgeScope(graph, roots);
  let changed = true;
  while (changed) {
    changed = false;
    for (const [target, edges] of graph) {
      if (!reachable.has(target) && edges.some(edge => reachable.has(edge.source) && scope(target, edge))) {
        reachable.add(target);
        changed = true;
      }
    }
  }
  return base.flatMap(edge => {
    const mirror = sharedPairs.get(edge);
    if (!mirror || roots.has(edge.target) || !reachable.has(mirror.source) || !scope(edge.target, mirror)) return [edge];
    if (!reachable.has(edge.source) || !scope(edge.target, edge)) return [mirror];
    // Both paths are active: split this existing nominal contribution equally.
    // Relative uncertainty stays on each share, yielding conservative bounds.
    return [{ ...edge, weight: edge.weight / 2, sharedElectrodeWeight: true }, { ...mirror, weight: edge.weight / 2, sharedElectrodeWeight: true }];
  });
}


export function originalElectrodeRelationship(edge) {
  return edge.inheritedFrom ?? { source: edge.source, target: edge.target };
}


export function scientificParameterName(option) {
  const name = directionalParameterName(option);
  if (option.occurrenceLabel) return `${option.occurrenceLabel} · ${name}`;
  const branch = electrodeBranch(option.value);
  return branch ? `${branch === "cathode" ? "Cathode" : "Anode"} · ${name}` : name;
}

export function unavailableAnodeInputs(product, parameters) {
  if (!product) return [];
  const recordId = String(product.row_id ?? product.id);
  return Object.keys(product).flatMap(field => {
    if (!/^(?:anode_thickness(?:_mm|_m)?|anode_(?:coll_)?area(?:_m_?2)?|anode_solid_content.*|mass_load_anode(?:_kg_m_?2)?)$/i.test(field)) return [];
    const value = JSON.stringify(["product_configuration", recordId, field]);
    const option = parameters.get(value);
    if (option && !option.legacy && numericReference(option.referenceValue) !== null) return [];
    return [{ value, label: `Anode · ${field}`, reason: option ? "set a numeric nominal value" : "enable in Interdependency Parameters" }];
  });
}

// Trace root origins through shared nodes so a shared downstream response
// cannot feed the opposite electrode. Mixed responses remain available as
// shared outputs; electrode inputs must come from an unambiguous path.
export function electrodeEdgeScope(groups, roots) {
  const branches = new Map([...new Set([...roots, ...groups.flatMap(([target, edges]) => [target, ...edges.map(edge => edge.source)])])].map(id => [id, electrodeBranch(id)]));
  const origins = new Map([...roots].map(id => [id, new Set([branches.get(id)])]));
  const permits = (origin, targetBranch) => !targetBranch || !origin || targetBranch === origin;
  let changed = true;
  while (changed) {
    changed = false;
    for (const [target, edges] of groups) {
      if (roots.has(target)) continue;
      const targetBranch = branches.get(target);
      for (const { source } of edges) {
        const sourceBranch = branches.get(source);
        if (sourceBranch && targetBranch && sourceBranch !== targetBranch) continue;
        for (const origin of origins.get(source) ?? []) {
          if (!permits(origin, targetBranch)) continue;
          if (!origins.has(target)) origins.set(target, new Set());
          const targetOrigins = origins.get(target);
          const nextOrigin = targetBranch || origin;
          if (!targetOrigins.has(nextOrigin)) {
            targetOrigins.add(nextOrigin);
            changed = true;
          }
        }
      }
    }
  }
  return (target, edge) => {
    const targetBranch = branches.get(target), sourceBranch = branches.get(edge.source);
    if (sourceBranch && targetBranch && sourceBranch !== targetBranch) return false;
    return [...(origins.get(edge.source) ?? [])].every(origin => permits(origin, targetBranch));
  };
}
