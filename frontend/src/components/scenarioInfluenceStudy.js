import { buildInterdependencySteps, buildOccurrenceEquipmentParameters, getEligibleRecordParameters, getEligibleEquipmentParameters, MATRIX_EXCLUDED_FIELDS } from "./interdependencyMatrix.js";
import { equipmentUnits } from "./equipmentUnits.js";
import { productUnits } from "./productUnits.js";
import { productionUnits } from "./productionUnits.js";
import { numericReference, objectiveImportance, weightBounds } from "./scientificWeights.js";
import { processObjective } from "./automaticInfluence.js";
import { discoverJointInfluence, propagateJointInfluence } from "./jointInfluence.js";
import { cathodeAnodePairs, electrodeBranch, inheritElectrodeRelationships, scientificParameterName } from "./electrodeInfluence.js";
import { incomingGroups } from "./matrixWeights.js";
import { isUnweightedLegacyGroup, validationParameterLabel } from "./matrixWeightValidation.js";
import { comparisonBasis, influencePoint } from "./parameterChangeInfluence.js";
import { currentAnalysisScope, isCurrentParameterId, requireResolvedSources } from "./currentAnalysisScope.js";

const tuple = id => { try { const value = JSON.parse(id); return Array.isArray(value) ? value : []; } catch { return []; } };
const label = option => scientificParameterName(option);
const numeric = value => numericReference(value);

// Only used for frozen reference inventory, not matrix eligibility. A real
// configured value is a possible baseline even if the R0 matrix did not
// select that field. Never offer these fields in current analysis selectors.
function configuredReferenceFields(record) {
  if (!record || typeof record !== "object" || Array.isArray(record)) return [];
  return Object.entries(record).filter(([field])=>!MATRIX_EXCLUDED_FIELDS.has(field)).map(([name,value])=>({name,value:numeric(value)}));
}

function recordOptions(record, scope, units, prefix, selector) {
  return selector(record).map(parameter => ({
    value: JSON.stringify([scope, String(scope === "production_configuration" ? record.id : record.row_id ?? record.id), parameter.name]),
    label: `${prefix} / ${parameter.name}`,
    referenceValue: parameter.value,
    referenceUnit: units[parameter.name] ?? "",
  }));
}

// A saved simulation case stores absolute overrides. Apply only exact record
// and occurrence matches; never silently apply changes to another scenario.
export function applyScenarioCase(parameters, simulationCase) {
  if (!simulationCase?.changes?.length) return parameters;
  const values = new Map(parameters.map(option => [option.value, { ...option }]));
  for (const change of simulationCase.changes) {
    const matches = [...values.values()].filter(option => {
      const [scope, record, field] = tuple(option.value);
      if (change.scope === "equipment") return scope === "equipment_occurrence" && record === change.branch && String(field) === String(change.occurrence_id) && String(option.equipmentId) === String(change.record_id) && option.parameterName === change.field;
      return scope === (change.scope === "product" ? "product_configuration" : change.scope === "production" ? "production_configuration" : "") && String(record) === String(change.record_id) && field === change.field;
    });
    if (matches.length !== 1 || numeric(change.value) === null) throw new Error(`Cannot resolve saved parameter override ${change.field} unambiguously in this configuration.`);
    matches[0].referenceValue = numeric(change.value);
  }
  return [...values.values()];
}

export function reconstructReferenceParameters(route, { equipment, production, products }, {includeUnassigned = true} = {}) {
  if (!route) throw new Error("Reload the saved R0 scenario to retrieve its configuration.");
  const plant = production.find(row => String(row.id) === String(route.plant_id));
  const product = products.find(row => String(row.row_id ?? row.id) === String(route.product_id));
  if (!plant || !product) throw new Error("The reference plant or product record is no longer available.");
  const routes = Object.fromEntries(["cathode", "anode", "assembly"].map(branch => [branch, (route[`${branch}_route`] ?? []).map((step, index) => {
    const id = step.matrix_occurrence_id ?? step.id ?? `reference-${branch}-${index}`;
    return { ...step, id, matrix_occurrence_id: id, equipment_id: step.equipment_id ?? step.technology_id };
  })]));
  const steps = buildInterdependencySteps(routes, equipment);
  if (steps.some(step => !step.equipmentRecord)) throw new Error("One or more R0 equipment records are unavailable.");
  const equipmentSelector = includeUnassigned ? configuredReferenceFields : getEligibleEquipmentParameters;
  const recordSelector = includeUnassigned ? configuredReferenceFields : getEligibleRecordParameters;
  const parameters = [...buildOccurrenceEquipmentParameters(steps, equipmentSelector).map(option => ({ ...option, referenceUnit: equipmentUnits[option.parameterName] ?? "" })), ...recordOptions(plant,"production_configuration",productionUnits,"Production",recordSelector), ...recordOptions(product,"product_configuration",productUnits,"Product",recordSelector)];
  return applyScenarioCase(parameters, route.simulation_case);
}

function semanticKey(option) {
  const [scope, branch, field, canonical] = tuple(option.value);
  return scope === "equipment_occurrence" ? JSON.stringify([scope, branch, canonical]) : JSON.stringify([scope, field]);
}

// Same saved occurrence is preferred. Otherwise require a unique equivalent
// parameter in both scenarios; repeated unrelated occurrences are not guessed.
export function alignReferenceParameters(reference, current) {
  const buckets = params => {
    const out = new Map();
    for (const option of params) {
      const key = semanticKey(option);
      if (!out.has(key)) out.set(key, []);
      out.get(key).push(option);
    }
    return out;
  };
  const old = buckets(reference), fresh = buckets(current);
  const byId = new Map();
  for (const option of reference) {
    if (!byId.has(option.value)) byId.set(option.value, []);
    byId.get(option.value).push(option);
  }
  return new Map(current.flatMap(option => {
    const exact = byId.get(option.value) ?? [];
    const key = semanticKey(option);
    if (exact.length > 1 || fresh.get(key)?.filter(item => item.value === option.value).length > 1) return [];
    const counterpart = exact[0] ?? (old.get(key)?.length === 1 && fresh.get(key)?.length === 1 ? old.get(key)[0] : null);
    return counterpart && (counterpart.referenceUnit ?? "") === (option.referenceUnit ?? "") ? [[option.value, counterpart]] : [];
  }));
}

// A read-only check of today's reference records. It never amends the frozen
// R0 or its plotted points. A new freeze requires the user's existing explicit
// reconstruction action.
export function inspectR0Recovery(issues, reconstructed, current) {
  const match = alignReferenceParameters(reconstructed, current);
  return issues.map(issue => {
    const candidate = match.get(issue.id);
    const value = numeric(candidate?.referenceValue);
    const recoverable = candidate && value !== null && value > 0;
    return {
      ...issue, reconstructedValue: value,
      reconstructedUnit: candidate?.referenceUnit ?? issue.unit,
      recovery: recoverable ? "A usable value exists in today's R0 configuration. Reconstruct R0 to use it; this starts a new comparison." :
        candidate ? "The currently configured R0 value is missing, nonnumeric or nonpositive. Verify its actual value." :
        "No unambiguous corresponding field with compatible units was found in today's R0 configuration.",
    };
  });
}

// A current route's eligible identities are authoritative. Historical groups
// are retained in storage, not exposed or automatically attached to another route.
export function scopeScenarioRelationships(relationships, byId, {controlledIds=[]} = {}) {
  return currentAnalysisScope(relationships, byId, {requireNumeric:true, controlledIds});
}

function validGroups(relationships, byId) {
  return [...incomingGroups(relationships)].filter(([target, edges]) => {
    if (isUnweightedLegacyGroup(edges)) return false;
    if (!byId.has(target) || edges.some(edge => !byId.has(edge.source))) throw new Error("The current scientific model changed during comparison. Recalculate using current eligible parameters.");
    weightBounds(edges);
    return true;
  });
}

// State why each model parameter cannot be compared; do not infer missing values.
function referenceIssue(id, byId, match, reference, current, originalValues, asIs) {
  const option = byId.get(id), r0 = match.get(id);
  const old = numeric(r0?.referenceValue), value = numeric(option?.referenceValue);
  let reason = null, code = null, resolution = null;
  if (!r0) {
    const candidates = option ? reference.filter(item => semanticKey(item) === semanticKey(option)) : [];
    const exact = candidates.filter(item => item.value === id);
    const counterparts = option ? current.filter(item => semanticKey(item) === semanticKey(option)) : [];
    if (!candidates.length) {
      code = "missing_reference_parameter";
      reason = "No equivalent parameter exists in frozen R0";
      resolution = "Check that the reference route or product actually contains this field. If it does, verify its configured value and reconstruct R0; otherwise select a compatible reference scenario.";
    } else if (exact.length > 1 || (!exact.length && (candidates.length !== 1 || counterparts.length !== 1))) {
      code = "ambiguous_reference";
      reason = "Ambiguous route occurrence: multiple possible counterparts";
      resolution = "Use a reference with an unambiguous corresponding saved route occurrence. Do not select a counterpart by position alone.";
    } else {
      code = "reference_identity_or_units";
      reason = "R0/current units or identity do not match";
      resolution = "Verify the parameter identity and compatible units in both scenarios before reconstructing R0.";
    }
  } else if (old === null) {
    code = "missing_reference_value";
    reason = "Frozen R0 value is missing or not numeric";
    resolution = "Enter the verified numeric value in the reference configuration, then reconstruct R0. Do not substitute today's analysed value.";
  } else if (value === null || originalValues.get(id) === null) {
    code = "missing_current_value";
    reason = "Current scenario value is missing or not numeric";
    resolution = "Restore the parameter's numeric value in the current route or configurator.";
  } else if (asIs && !(old > 0)) {
    code = "nonpositive_reference_scale";
    reason = "A positive R0 value is required for relative scientific propagation";
    resolution = "Verify the reference value. If zero or negative is scientifically correct, this relative-change model cannot use it as its normalization scale; select a valid scientific model or compatible R0.";
  }
  return reason ? {id, label: option ? label(option) : validationParameterLabel(id, byId), reference: old, current: value, unit: option?.referenceUnit ?? "", reason, code, resolution, kind: "Unmatched parameter"} : null;
}

function pathwayDependencies(groups, byId) {
  const pairs = cathodeAnodePairs(byId);
  return new Map(groups.map(([target, edges]) => {
    const sources = [...new Set(edges.map(edge => edge.source))];
    if (!electrodeBranch(target)) for (const edge of edges) {
      const anode = pairs.get(edge.source);
      if (anode && anode !== target && !sources.includes(anode)) sources.push(anode);
    }
    return [target, sources];
  }));
}

// Trace each blocked selected input/objective back to the actual numeric or
// identity mismatch(es), including multiple levels of dependencies and cycles.
export function requiredR0Issues(required, groups, byId, issues, blocked) {
  const roots = new Map(issues.map(issue => [issue.id, issue]));
  const dependencies = pathwayDependencies(groups, byId);
  const affected = new Map();
  for (const id of required) {
    if (!blocked.has(id)) continue;
    const visited = new Set(), pending = [id];
    while (pending.length) {
      const current = pending.pop();
      if (visited.has(current)) continue;
      visited.add(current);
      if (roots.has(current)) {
        if (!affected.has(current)) affected.set(current, { ...roots.get(current), affected: [] });
        affected.get(current).affected.push({id, label:blocked.get(id).label});
      }
      // A root can itself have additional missing ancestors; report every
      // genuine mismatch in the required ancestor graph, not unrelated groups.
      pending.push(...(dependencies.get(current) ?? []));
    }
  }
  return [...affected.values()];
}

export class R0PathwayError extends Error {
  constructor(missing, roots) {
    super(`Cannot plot the joint result against R0: ${issueMessage(missing)}. Required reference/source values: ${issueMessage(roots)}. Resolve the specific R0 mismatch(es) in Review R0 reference pathways, or deliberately edit the current matrix if a relationship is not scientifically required. No shared point added; saved relationships, objective weights and R0 are unchanged.`);
    this.name = "R0PathwayError";
    this.referenceIssues = roots;
    this.blockedRequired = missing;
  }
}

// A missing input makes its downstream weighted target incomplete. Remove the
// entire incoming group, never individual weights. Continue downstream until
// every remaining objective is supported by complete numeric pathways.
function incompletePathways(groups, byId, issues) {
  const blocked = new Map(issues.map(issue => [issue.id, issue]));
  const dependencies = pathwayDependencies(groups, byId);
  let changed = true;
  while (changed) {
    changed = false;
    for (const [target, sources] of dependencies) {
      if (blocked.has(target)) continue;
      const missing = sources.filter(id => blocked.has(id));
      if (!missing.length) continue;
      const option = byId.get(target);
      blocked.set(target, {id:target,label:option ? label(option) : target, reference:null, current:numeric(option?.referenceValue), unit:option?.referenceUnit ?? "", kind:"Incomplete downstream pathway", reason:`Depends on unavailable pathway(s): ${missing.map(id => blocked.get(id).label).join(", ")}`});
      changed = true;
    }
  }
  return blocked;
}

const issueMessage = issues => issues.map(issue => `${issue.label}: ${issue.reason}`).join("; ");

export function evaluateScenarioAgainstR0({ reference, snapshot, simulationCase, captured, name }) {
  const current = applyScenarioCase(snapshot.parameters.filter(option => !option.legacy && isCurrentParameterId(option.value)), simulationCase);
  const originalById = new Map(current.map(option => [option.value, option]));
  const requested = captured ? captured.changes ?? [captured] : [];
  const isJoint = captured?.captureType === "joint";
  const controlled = new Set(requested.map(input => input.parameterId ?? input.id));
  const scope = scopeScenarioRelationships(snapshot.relationships, originalById, {controlledIds:controlled});
  requireResolvedSources(scope);
  const scopedRelationships = scope.inheritanceEdges;
  const byId = new Map([...scope.eligible].map(([id, option]) => [id, { ...option }]));
  const originalValues = new Map(current.map(option => [option.value, numeric(option.referenceValue)]));
  const referenceOptions = reference.parameters.filter(option => !option.legacy && isCurrentParameterId(option.value));
  const match = alignReferenceParameters(referenceOptions, [...byId.values()]);
  if (captured?.basis?.model === "Advanced scientific model") throw new Error("Advanced calibrated response terms cannot be rebased automatically. Capture this case in simple scientific mode.");
  if (isJoint && (controlled.size < 2 || controlled.size !== requested.length || !captured.basis?.objectives?.length)) throw new Error("Recalculate the joint result with distinct inputs and valid objective importance before plotting.");
  for (const input of requested) {
    const id = input.parameterId ?? input.id;
    if (!byId.has(id) || numeric(input.current) === null) throw new Error("A captured input is no longer available in the current analysis. Recalculate using eligible parameters.");
    byId.get(id).referenceValue = numeric(input.current);
  }
  const excludedRelationshipGroups = [];
  const expanded = inheritElectrodeRelationships(scopedRelationships, byId, []).filter(edge=>!controlled.has(edge.target));
  const availableGroups = validGroups(expanded, byId);
  const modelIds = new Set(availableGroups.flatMap(([target, edges]) => [target, ...edges.map(edge => edge.source)]));
  for (const [cathode, anode] of cathodeAnodePairs(byId)) if (modelIds.has(cathode)) modelIds.add(anode);
  for (const input of requested) modelIds.add(input.parameterId ?? input.id);
  let objectives = captured?.basis?.objectives?.map(objective => [objective.id, objective.importance]);
  if (objectives?.some(([id]) => !byId.has(id))) throw new Error("A captured objective is no longer available in the current analysis. Recalculate using eligible objectives.");
  if (!objectives?.length) {
    // Preserve the original objective importance of complete current objectives;
    // a fully unavailable incoming group is not an independent objective.
    const ids = [...new Set([...modelIds, ...scope.blockedTargets])].filter(id => processObjective(originalById.get(id)) !== null);
    if (!ids.length) ids.push(...[...byId.keys()].filter(id => processObjective(byId.get(id)) !== null));
    if (!ids.length) throw new Error("This scenario has no eligible Processing Time or Speed objectives. Check the matrix parameter configuration.");
    const importance = objectiveImportance(ids.map(id => [id, []]), id => snapshot.models?.[id]?.lambda);
    if (!importance.valid) throw new Error("The scenario's objective importance does not total 100%. Adjust its scientific importance or capture a specific parameter case.");
    objectives = [...importance.weights];
  }
  for (const [id] of objectives) if (byId.has(id)) modelIds.add(id);
  if (objectives.some(([,weight]) => !Number.isFinite(weight) || weight <= 0) || Math.abs(objectives.reduce((sum,[,weight]) => sum+weight,0)-1)>1e-10) throw new Error("Objective importance must total 100%.");
  const unmatched = [...modelIds].map(id => referenceIssue(id, byId, match, referenceOptions, current, originalValues, !captured || isJoint)).filter(Boolean);
  const unavailableObjectiveCount = objectives.filter(([id]) => !byId.has(id)).length;
  // Ordinary variants keep their existing strict policy. A joint result can
  // exclude unrelated incomplete pathways, but never a selected input or one
  // of the actual objectives in the displayed calculation.
  if (captured && !isJoint && unmatched.length) throw new Error(`No unambiguous numeric R0/current match for: ${issueMessage(unmatched)}. Resolve these before capturing a parameter-change variant.`);
  const blocked = incompletePathways(availableGroups, byId, unmatched);
  if (isJoint) {
    const required = new Set([...controlled, ...objectives.map(([id]) => id)]);
    const missing = [...blocked.values()].filter(issue => required.has(issue.id));
    if (missing.length) throw new R0PathwayError(missing, requiredR0Issues(required, availableGroups, byId, unmatched, blocked));
  }
  const comparisonIssues = [...blocked.values()].map(issue => ({...issue, reference: numeric(match.get(issue.id)?.referenceValue), current:numeric(byId.get(issue.id)?.referenceValue)}));
  const excludedObjectives = objectives.filter(([id]) => blocked.has(id)).map(([id,importance]) => ({id,importance,label:label(byId.get(id)),reason:blocked.get(id).reason}));
  objectives = objectives.filter(([id]) => byId.has(id) && !blocked.has(id));
  const objectiveCoverage = objectives.reduce((sum,[,weight]) => sum+weight,0);
  if (!objectives.length) throw new Error(`No complete common scientific objective can be evaluated.${comparisonIssues.length ? ` No unambiguous numeric R0/current match: ${issueMessage(comparisonIssues)}.` : " No eligible objective has a complete current pathway."} No point plotted; the saved scenarios and R0 are unchanged.`);
  const retainedGroup = ([target,edges]) => !blocked.has(target) && edges.every(edge => !blocked.has(edge.source));
  for (const [target,edges] of availableGroups.filter(group => !retainedGroup(group))) {
    excludedRelationshipGroups.push({target,targetLabel:validationParameterLabel(target,byId),sources:edges.map(edge => validationParameterLabel(edge.source,byId)),reason:blocked.get(target)?.reason ?? "Incomplete numeric pathway"});
  }
  const baseline = new Map();
  const deltas = new Map();
  const asIsDeltas = new Map();
  const incrementalDeltas = new Map();
  for (const id of modelIds) {
    if (blocked.has(id)) continue;
    const option = byId.get(id);
    const r0 = match.get(id);
    const old = numeric(r0?.referenceValue), value = numeric(option?.referenceValue);
    if (old === null || value === null) throw new Error(`No unambiguous numeric R0/current match for ${option ? label(option) : id}. This case cannot be compared.`);
    baseline.set(id, old);
    if (value !== old || (isJoint && controlled.has(id))) deltas.set(id, value - old);
    const original = originalValues.get(id);
    if (original === null) throw new Error(`The loaded scenario has no numeric initial value for ${label(option)}.`);
    // A selected joint input is controlled even when its change is zero.
    if (original !== old || (isJoint && controlled.has(id))) asIsDeltas.set(id, original - old);
    if (value !== original || (isJoint && controlled.has(id))) incrementalDeltas.set(id, value - original);
  }
  const createPlan = changes => {
    const groups = validGroups(inheritElectrodeRelationships(scopedRelationships, byId, [...changes.keys()]).filter(edge=>!controlled.has(edge.target)), byId).filter(retainedGroup);
    return { groups, plan: discoverJointInfluence(groups, [...changes.keys()], byId) };
  };
  const combined = createPlan(deltas);
  const incremental = createPlan(incrementalDeltas);
  // A loaded route can already have an explicit downstream adjustment (e.g.
  // a saved KPI case). Don't let that controlled baseline hide new influences.
  // In that case preserve the as-is impact, then add the incremental scientific
  // response, keeping the normalization values fixed to R0 in both stages.
  const sequential = incremental.plan.affected.some(([target]) => asIsDeltas.has(target));
  const initial = sequential ? createPlan(asIsDeltas) : combined;
  const scale = id => {
    const value = baseline.get(id);
    if (!(value > 0)) throw new Error(`A positive R0 reference is required to propagate ${label(byId.get(id))}.`);
    return value;
  };
  const propagate = (entry, changes) => changes.size ? propagateJointInfluence(entry.plan, changes, scale).changes : new Map();
  const first = propagate(initial, sequential ? asIsDeltas : deltas);
  const second = sequential ? propagate(incremental, incrementalDeltas) : new Map();
  const responseAt = id => {
    const a = first.get(id) ?? { nominal:0, lower:0, upper:0 };
    const b = second.get(id) ?? { nominal:0, lower:0, upper:0 };
    return { nominal:a.nominal+b.nominal, lower:a.lower+b.lower, upper:a.upper+b.upper };
  };
  let nominal = 0, lower = 0, upper = 0;
  const responses = objectives.map(([id, lambda]) => {
    const q = processObjective(byId.get(id)), reference = baseline.get(id);
    if (![1,-1].includes(q) || !(lambda > 0) || !(reference > 0)) throw new Error("Every objective needs a positive R0 value and valid importance.");
    const coefficient = q * lambda / reference;
    const value = responseAt(id);
    nominal += coefficient * value.nominal;
    lower += Math.min(coefficient * value.lower, coefficient * value.upper);
    upper += Math.max(coefficient * value.lower, coefficient * value.upper);
    return { id, q, lambda, targetReference: reference, reference };
  });
  if (Math.abs(responses.reduce((sum,row)=>sum+row.lambda,0)-objectiveCoverage)>1e-10) throw new Error("Retained objective importance is inconsistent.");
  const basis = comparisonBasis({ responses, groups: initial.groups, referenceScale:id=>baseline.get(id) ?? null, name:id=>label(byId.get(id)), model:sequential ? "Scenario-specific model: as-is impact plus incremental variation against R0 (conservative combined bounds)" : initial.groups.length ? "Scenario-specific matrix sensitivity model against common R0" : "Direct objective changes against common R0 (no weighted relationships)" });
  if (sequential) basis.signature = JSON.stringify([basis.signature, incremental.groups]);
  if (scope.omittedGroupCount || excludedRelationshipGroups.length || unavailableObjectiveCount) {
    basis.model += " (restricted to available relationships)";
    if (scope.renormalizedGroupCount) basis.model += " — surviving contribution weights proportionally normalized for analysis only";
    basis.signature = JSON.stringify([basis.signature, scope.omittedGroupCount, scope.omittedRelationshipCount, scope.renormalizedGroupCount, unavailableObjectiveCount, excludedRelationshipGroups.length]);
  }
  if (comparisonIssues.length || unavailableObjectiveCount) {
    basis.model += ` — complete common pathways only (${Math.round(objectiveCoverage*10000)/100}% original objective weight retained; no reweighting)`;
    basis.signature = JSON.stringify([basis.signature, objectiveCoverage, comparisonIssues.map(({id,kind,reason})=>[id,kind,reason]), excludedObjectives]);
  }
  const point = influencePoint({ change:nominal, lower:Math.min(lower,nominal), upper:Math.max(upper,nominal) });
  return { ...point, excludedRelationshipGroups, ignoredRelationshipGroupCount:scope.omittedGroupCount, ignoredRelationshipCount:scope.omittedRelationshipCount, renormalizedGroupCount:scope.renormalizedGroupCount, unavailableObjectiveCount, comparisonIssues, excludedObjectives, objectiveCoverage, scenarioName:name, studyCase: isJoint ? "Joint scientific result" : captured ? "Parameter-change variant" : "As-is scenario", ...(isJoint ? { captureType: "joint", controlledInputIds: [...controlled] } : {}), basis, changes:[...deltas].map(([id, delta]) => ({ id, label:label(byId.get(id)), fullLabel:byId.get(id).label, unit:byId.get(id).referenceUnit ?? "", reference:baseline.get(id), delta, current:byId.get(id).referenceValue })) };
}
