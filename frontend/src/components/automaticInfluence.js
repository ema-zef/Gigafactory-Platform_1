import { extremalWeights, numericReference } from "./scientificWeights.js";
import { electrodeEdgeScope } from "./electrodeInfluence.js";

export function processObjective(option) {
  const raw = option?.parameterName ?? option?.name ?? "";
  const name = String(raw).toLowerCase().replace(/[^a-z0-9]/g, "");
  if (/^(processingtime|processingtime(min|max)|processingtime(minute|minutes))$/.test(name)) return -1;
  if (/^(speed|speedmin|speedmax|speedmmin|speedmminute|processingspeed|processingspeedmin|processingspeedmax)$/.test(name)) return 1;
  return null;
}

export function discoverInfluence(groups, root, parameterById) {
  if (!root) return { affected: [], objectives: [], reachable: new Set(), ordered: [], cyclic: false, isActive: () => false };
  const reachable = new Set([root]);
  const inScope = electrodeEdgeScope(groups, new Set([root]));
  const isActive = (target, edge) => reachable.has(edge.source) && inScope(target, edge);
  let changed = true;
  while (changed) {
    changed = false;
    for (const [target, edges] of groups) if (!reachable.has(target) && edges.some(edge => isActive(target, edge))) {
      reachable.add(target); changed = true;
    }
  }
  const affected = groups.filter(([target]) => target !== root && reachable.has(target));
  const objectives = affected.filter(([target]) => processObjective(parameterById.get(target)) !== null);
  if (processObjective(parameterById.get(root)) !== null) objectives.unshift([root, [{ source: root, target: root, direction: "increase", weight: 1 }]]);
  const ordered = [], resolved = new Set([root]);
  const pending = new Map(affected);
  while (pending.size) {
    const available = [...pending].filter(([target, edges]) => edges.every(edge => !isActive(target, edge) || resolved.has(edge.source)));
    if (!available.length) break;
    for (const [target, edges] of available) { ordered.push([target, edges]); pending.delete(target); resolved.add(target); }
  }
  return { affected, objectives, reachable, ordered, cyclic: pending.size > 0, isActive };
}

const zero = Object.freeze({ nominal: 0, lower: 0, upper: 0 });
const signed = (interval, coefficient) => {
  const a = interval.lower * coefficient, b = interval.upper * coefficient;
  return { nominal: interval.nominal * coefficient, lower: Math.min(a, b), upper: Math.max(a, b) };
};

// For each incoming group, optimize the weighted sum over the simplex while
// propagating upstream slope intervals. Shared paths can correlate upstream
// uncertainty, so these are conservative outer bounds, not exact extrema.
export function propagateLinearInfluence(plan, root, delta, getSlope) {
  if (plan.cyclic) throw new RangeError("A downstream feedback cycle prevents automatic propagation. Use Advanced Scientific Settings with calibrated total derivatives for this study.");
  const slopes = new Map([[root, { nominal: 1, lower: 1, upper: 1 }]]);
  const termsByTarget = new Map([[root, [{ yReference: 0, y: delta, dyDx: 1, dxDxj: 1 }]]]), localCoefficients = [];
  for (const [target, edges] of plan.ordered) {
    const coefficients = [], terms = [];
    for (const edge of edges) {
      const active = plan.isActive(target, edge);
      const local = active ? numericReference(getSlope(target, edge.source, edge)) : 0;
      if (local === null || local < 0) throw new RangeError("Enter a nonnegative local sensitivity for each reachable relationship; enter 0 only for a known zero effect");
      if (active) localCoefficients.push([target, edge.source, local]);
      const upstream = slopes.get(edge.source) ?? zero;
      const individual = signed(upstream, local);
      const varied = signed(individual, delta);
      coefficients.push(signed(individual, edge.direction === "increase" ? 1 : -1));
      terms.push({ yReference: 0, y: varied.nominal, yLower: varied.lower, yUpper: varied.upper, dyDx: local, dxDxj: upstream.nominal });
    }
    const nominal = edges.reduce((sum, edge, i) => sum + edge.weight * coefficients[i].nominal, 0);
    const lower = Math.min(nominal, extremalWeights(edges, coefficients.map(c => c.lower)).value);
    const upper = Math.max(nominal, extremalWeights(edges, coefficients.map(c => c.upper), true).value);
    slopes.set(target, { nominal, lower, upper });
    termsByTarget.set(target, terms);
  }
  return { slopes, termsByTarget, localCoefficients };
}

export function objectiveSensitivityBounds(responses, slopes) {
  let lower = 0, upper = 0;
  for (const response of responses) {
    const scale = response.q * response.lambda / response.reference;
    const interval = signed(slopes.get(response.id) ?? zero, scale);
    lower += interval.lower; upper += interval.upper;
  }
  return { lower, upper };
}

// For qualitative elasticity categories the normalized local magnitudes are
// bounded by one. A feedback network can be solved only if its worst-case
// absolute update contracts after a finite number of steps. Interval updates
// start with the invariant [-1,1] box and only tighten, so shared feedback
// and weight correlations cannot falsely narrow the admissible range.
export function propagateCategoricalInfluence(plan, root, delta, getSlope, getScale) {
  if (!plan.cyclic) return propagateLinearInfluence(plan, root, delta, getSlope);
  const rootScale = getScale(root);
  const nodes = plan.affected.map(([id]) => id);
  const rows = plan.affected.map(([target, edges]) => ({ target, edges, local: edges.map(edge => plan.isActive(target, edge) ? getSlope(target,edge.source,edge) : 0) }));
  for (const row of rows) row.beta = row.edges.map((edge,i) => {
    if (!plan.isActive(row.target, edge)) return 0;
    const beta = row.local[i] * getScale(edge.source) / getScale(row.target);
    if (!Number.isFinite(beta) || beta < 0 || beta > 1 + 1e-10) throw new RangeError("Feedback calculation requires valid positive reference scales and qualitative sensitivity coefficients");
    return Math.min(1,beta);
  });
  let differences = new Map(nodes.map(id => [id,1]));
  let contraction = 1, horizon = 0;
  for (let step=1;step<=Math.max(1,nodes.length*2);step++) {
    differences = new Map(rows.map(row => [row.target, extremalWeights(row.edges,row.edges.map((edge,i)=>row.beta[i]*(differences.get(edge.source)??0)),true).value]));
    contraction = Math.max(0,...differences.values());
    if (contraction < 1-1e-9) { horizon=step; break; }
  }
  if (!horizon) throw new RangeError("The feedback loop is not guaranteed stable for all admissible weights. Reduce the modelled feedback sensitivity or use a calibrated Advanced Scientific model.");
  const relative = new Map(nodes.map(id=>[id,{nominal:0,lower:-1,upper:1}]));
  relative.set(root,{nominal:1,lower:1,upper:1});
  let converged = false;
  for (let iteration=0;iteration<4096;iteration++) {
    const updates = rows.map(row=>{
      const coefficients=row.edges.map((edge,i)=>signed(relative.get(edge.source)??zero,row.beta[i]*(edge.direction==="increase"?1:-1)));
      const nominal=row.edges.reduce((sum,edge,i)=>sum+edge.weight*coefficients[i].nominal,0);
      const previous=relative.get(row.target);
      const lower=Math.max(previous.lower,extremalWeights(row.edges,coefficients.map(c=>c.lower)).value-1e-12);
      const upper=Math.min(previous.upper,extremalWeights(row.edges,coefficients.map(c=>c.upper),true).value+1e-12);
      return [row.target,{nominal,lower,upper}];
    });
    const difference=Math.max(0,...updates.map(([id,value])=>Math.abs(value.nominal-relative.get(id).nominal)));
    for (const [id,value] of updates) relative.set(id,value);
    if (iteration>=horizon && difference*horizon/(1-contraction)<1e-10) { converged=true; break; }
  }
  if (!converged) throw new RangeError("The stable feedback model converges too slowly for a reliable automatic result; use Advanced Scientific Settings.");
  const slopes = new Map([[root,{nominal:1,lower:1,upper:1}]]);
  for (const id of nodes) {
    const r=relative.get(id), scale=getScale(id)/rootScale;
    slopes.set(id,signed({nominal:r.nominal,lower:Math.min(r.lower,r.nominal),upper:Math.max(r.upper,r.nominal)},scale));
  }
  const termsByTarget=new Map([[root,[{yReference:0,y:delta,dyDx:1,dxDxj:1}]]]),localCoefficients=[];
  for (const row of rows) termsByTarget.set(row.target,row.edges.map((edge,i)=>{
    const upstream=slopes.get(edge.source)??zero, local=row.local[i], varied=signed(signed(upstream,local),delta);
    if (plan.isActive(row.target, edge)) localCoefficients.push([row.target,edge.source,local]);
    return {yReference:0,y:varied.nominal,yLower:varied.lower,yUpper:varied.upper,dyDx:local,dxDxj:upstream.nominal};
  }));
  return {slopes,termsByTarget,localCoefficients,feedback:true};
}
