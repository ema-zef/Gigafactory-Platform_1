import { numericReference, weightBounds } from "./scientificWeights.js";
import { sensitivityCategories } from "./relationshipSensitivity.js";

// Same occurrence identity as kpiParameterChanges. Zero nominal changes are
// retained here because weight uncertainty can make them nonzero in a draw.
function parameterDescriptor(id, option) {
  const [scope, recordOrBranch, fieldOrOccurrence] = JSON.parse(id);
  const value = numericReference(option?.referenceValue);
  if (value === null) throw new RangeError("Scientific Monte Carlo requires a numeric nominal value for every propagated parameter.");
  if (scope === "equipment_occurrence") return {
    scope: "equipment", record_id: Number(option.equipmentId), field: option.parameterName,
    branch: recordOrBranch, occurrence_id: fieldOrOccurrence, value,
  };
  if (scope === "product_configuration" || scope === "production_configuration") return {
    scope: scope === "product_configuration" ? "product" : "production",
    record_id: Number(recordOrBranch), field: fieldOrOccurrence, value,
  };
  throw new RangeError("Capture the case on current route occurrences instead of historical parameter groups.");
}

// Freeze the *local* scientific model at capture, not the R0-rebased plot.
// Each original incoming weight group is sampled once, including copies
// inherited by anode and shares of a shared downstream contribution.
export function buildScientificMonteCarloModel({ plan, parameterById, controlled, getScale }) {
  const ids = [...new Set([...controlled.keys(), ...plan.affected.map(([id]) => id)])];
  if (!ids.length || ids.length > 500) throw new RangeError("Scientific Monte Carlo supports up to 500 active parameters per case.");
  const index = new Map(ids.map((id, i) => [id, i]));
  const nodes = ids.map(id => {
    const option = parameterById.get(id);
    const scale = numericReference(getScale(id));
    const delta = controlled.has(id) ? controlled.get(id) : null;
    if (!(scale > 0) || (delta !== null && !Number.isFinite(delta))) throw new RangeError("Scientific Monte Carlo requires positive numeric reference scales and finite changes.");
    const parameter = parameterDescriptor(id, option);
    if (!Number.isInteger(parameter.record_id) || parameter.record_id < 1 || !parameter.field) throw new RangeError("A propagated parameter has an invalid configuration identity.");
    return { parameter, scale, delta };
  });
  const groups = [], groupKeys = new Map(), rows = [];
  for (const [target, edges] of plan.affected) {
    weightBounds(edges);
    const originalTargets = new Set(edges.map(edge => edge.inheritedFrom?.target ?? target));
    if (originalTargets.size !== 1) throw new RangeError("An inherited group has inconsistent original relationship identities.");
    const groupKey = [...originalTargets][0];
    const bySource = new Map();
    for (const edge of edges) {
      const key = edge.inheritedFrom?.source ?? edge.source;
      const previous = bySource.get(key);
      const uncertainty = edge.weight_uncertainty ?? 0;
      if (previous && previous.uncertainty !== uncertainty) throw new RangeError("Shared contributions must retain the same uncertainty.");
      bySource.set(key, { weight: (previous?.weight ?? 0) + edge.weight, uncertainty });
    }
    const keys = [...bySource.keys()].sort();
    const group = { weights: keys.map(key => bySource.get(key).weight), uncertainty: keys.map(key => bySource.get(key).uncertainty) };
    let groupIndex = groupKeys.get(groupKey);
    if (groupIndex === undefined) {
      groupIndex = groups.length;
      groups.push(group);
      groupKeys.set(groupKey, groupIndex);
      groupKeys.set(groupKey + "\u0000keys", keys);
    } else {
      const original = groups[groupIndex], originalKeys = groupKeys.get(groupKey + "\u0000keys");
      if (JSON.stringify(keys) !== JSON.stringify(originalKeys) ||
          group.weights.some((w,i) => Math.abs(w-original.weights[i]) > 1e-10 || group.uncertainty[i] !== original.uncertainty[i])) {
        throw new RangeError("Inherited relationship groups have different contribution weights; review the matrix before Monte Carlo.");
      }
    }
    const links = edges.map(edge => {
      const key = edge.inheritedFrom?.source ?? edge.source, active = plan.isActive(target, edge);
      const source = active ? index.get(edge.source) : null;
      const beta = active ? sensitivityCategories[edge.sensitivity_category] : 0;
      if (active && (source === undefined || !Number.isFinite(beta))) throw new RangeError("Complete all active relationship sensitivity settings.");
      return { source, weight_index: keys.indexOf(key), share: edge.weight / bySource.get(key).weight,
        coefficient: (edge.direction === "increase" ? 1 : -1) * beta };
    });
    rows.push({ target: index.get(target), group: groupIndex, links });
  }
  return { version: 1, nodes, groups, rows };
}

// An unavailable stochastic model never blocks ordinary deterministic capture.
export function captureScientificMonteCarlo(args) {
  try { return { scientificModel: buildScientificMonteCarloModel(args) }; }
  catch (error) { return { scientificUncertaintyIssue: error.message }; }
}
export const usesScientificUncertainty = options => options?.enabled !== false && ["scientific","combined"].includes(options?.mode);
export const usesEquipmentUncertainty = options => options?.enabled !== false && (options?.mode ?? "equipment") !== "scientific";

// Preserve the physical route of a signed reference while permitting a new
// scientific uncertainty experiment. The token is still verified by the API.
export function physicalReferenceKey(key) {
  try {
    const [routeId, draft] = JSON.parse(key);
    const { uncertainty, ...physical } = draft;
    for (const branch of ["cathode_route","anode_route","assembly_route"])
      physical[branch] = physical[branch].map(({ uncertainty_parameter, ...step }) => step);
    return JSON.stringify([routeId,physical]);
  } catch { return null; }
}
export function scientificReferencePayload(reference, draft) {
  const payload = { ...reference.payload, uncertainty: draft.uncertainty };
  for (const branch of ["cathode_route","anode_route","assembly_route"]) {
    payload[branch] = reference.payload[branch].map((step,i) => {
      const { uncertainty_parameter, ...physical } = step;
      return draft[branch][i]?.uncertainty_parameter ? { ...physical, uncertainty_parameter: draft[branch][i].uncertainty_parameter } : physical;
    });
  }
  return payload;
}

export function equipmentScientificOverlap(simulationCase,branch,step,parameter) {
  if(!parameter)return false;
  const fields=parameter.kind==="speed"?["speed_m_min","speed_max"]:["processingtime_min","processing_time_max"];
  return (simulationCase?.scientific_model?.nodes??[]).some(({parameter:p})=>
    p.scope==="equipment" && p.branch===branch && p.occurrence_id===(step.matrix_occurrence_id || step.id) && fields.includes(p.field));
}

const labels = {
  machines:"Number of machines",operators:"Operators",cost_per_cell:"Cost per cell (€)",
  cost_per_kwh:"Cost per kWh (€/kWh)",energy_per_cell:"Energy per cell (kWh)",energy_per_kwh:"Energy per produced kWh (kWh/kWh)",
  carbon_per_cell:"GHG per cell (kg CO₂-eq)",carbon_per_kwh:"GHG per produced kWh (kg CO₂-eq/kWh)",daily_cost:"Daily cost (€)",
  daily_energy:"Daily energy (kWh)",daily_carbon:"Daily GHG (kg CO₂-eq)",
};
function referenceMetric(result,key) {
  const overall=result?.overall, cells=numericReference(result?.capacity?.required_good_cells_day);
  const cost=numericReference(overall?.costs?.total), energy=numericReference(overall?.energy?.total), carbon=numericReference(overall?.carbon?.total);
  const cellCapacity=numericReference(result?.product?.cell_capacity_kwh);
  const divide=(value,denom)=>value!==null&&denom>0?value/denom:null;
  return {machines:numericReference(overall?.machines),operators:numericReference(overall?.operators),
    cost_per_cell:divide(cost,cells),cost_per_kwh:cells>0&&cellCapacity>0?divide(cost,cells*cellCapacity):null,
    energy_per_cell:divide(energy,cells),carbon_per_cell:divide(carbon,cells),
    energy_per_kwh:cells>0&&cellCapacity>0?divide(energy,cells*cellCapacity):null,
    carbon_per_kwh:cells>0&&cellCapacity>0?divide(carbon,cells*cellCapacity):null,
    daily_cost:cost,daily_energy:energy,daily_carbon:carbon}[key];
}
export function uncertaintyResultRows(result,reference) {
  return Object.entries(labels).flatMap(([key,label])=>result?.metrics?.[key]?
    [{key,label,reference:referenceMetric(reference,key),summary:result.metrics[key]}]:[]);
}
export function uncertaintyResultSheets(result,reference) {
  const value=v=>Number.isFinite(v)?v:null;
  return [{name:"KPI uncertainty",headers:["KPI",...(reference?["Reference R0"]:[]),"Deterministic","P5","P50","P95","Mean","Min","Max"],
    rows:uncertaintyResultRows(result,reference).map(({label,reference:r,summary:s})=>[label,...(reference?[value(r)]:[]),...[s.deterministic,s.p5,s.p50,s.p95,s.mean,s.min,s.max].map(value)])},
    {name:"Equipment requirements",headers:["Route position","Branch","Equipment","Deterministic","P5","P50","P95"],rows:(result.equipment_requirements??[]).map(s=>[s.position,s.branch,s.technology_name||s.process,...[s.baseline,s.p5,s.p50,s.p95].map(value)])},
    {name:"Simulation context",headers:["Item","Value"],rows:[["Mode",result.mode??"equipment"],["Distribution",result.distribution],["Iterations",result.iterations],["Seed",result.seed],["Scientific case",result.scientific?.case??null],["Variable weight groups",result.scientific?.variable_groups??null],["Replayed captured nominal fields",result.scientific?.replayed_captured_nominals??null],["Matrix-only fields",result.scientific?.unmapped_fields?.join(", ")??null],["P5–P95","Central 90% of sampled outcomes, not worst-case bounds"]]}];
}
