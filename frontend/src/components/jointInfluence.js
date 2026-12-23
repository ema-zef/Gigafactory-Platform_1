import { extremalWeights, numericReference } from "./scientificWeights.js";
import { processObjective } from "./automaticInfluence.js";
import { isSensitivityCategory, sensitivityCategories } from "./relationshipSensitivity.js";
import { electrodeEdgeScope } from "./electrodeInfluence.js";

export function discoverJointInfluence(groups, rootIds, parameterById) {
  const roots = new Set(rootIds);
  const reachable = new Set(roots);
  const inScope = electrodeEdgeScope(groups, roots);
  const isActive = (target, edge) => reachable.has(edge.source) && inScope(target, edge);
  let changed = true;
  while (changed) {
    changed = false;
    for (const [target, edges] of groups) if (!reachable.has(target) && edges.some(edge => isActive(target, edge))) {
      reachable.add(target); changed = true;
    }
  }
  // Every chosen input is externally controlled; incoming links to it cannot
  // overwrite its requested value, even when another chosen input affects it.
  const affected = groups.filter(([target]) => reachable.has(target) && !roots.has(target));
  const objectives = [...roots].filter(id => processObjective(parameterById.get(id)) !== null).map(id => [id, [{source:id,target:id,direction:"increase",weight:1}]]);
  objectives.push(...affected.filter(([id]) => processObjective(parameterById.get(id)) !== null));
  const ordered = [], resolved = new Set(roots), pending = new Map(affected);
  while (pending.size) {
    const available = [...pending].filter(([target,edges]) => edges.every(edge => !isActive(target, edge) || resolved.has(edge.source)));
    if (!available.length) break;
    for (const [id,edges] of available) { ordered.push([id,edges]); pending.delete(id); resolved.add(id); }
  }
  return { roots, reachable, affected, objectives, ordered, cyclic:pending.size>0, isActive };
}

const zero=Object.freeze({nominal:0,lower:0,upper:0});
const constant=value=>({nominal:value,lower:value,upper:value});
function multiply(interval,k) {
  const a=interval.lower*k,b=interval.upper*k;
  return {nominal:interval.nominal*k,lower:Math.min(a,b),upper:Math.max(a,b)};
}

// Joint variations use one common set of uncertain weights. Instead of adding
// separately computed scenario bounds, propagate the combined signed inputs.
// Relative coordinates keep qualitative coefficients bounded by one; convert
// back to physical units only when producing each response term.
export function propagateJointInfluence(plan, changes, getScale) {
  if (changes.size !== plan.roots.size || [...plan.roots].some(id=>!changes.has(id))) throw new RangeError("Every selected input requires one finite change");
  const scales=new Map();
  const scale=id=>{
    if (!scales.has(id)) {
      const value=numericReference(getScale(id));
      if (!(value>0)) throw new RangeError("Joint propagation requires positive reference scales for active parameters");
      scales.set(id,value);
    }
    return scales.get(id);
  };
  const relative=new Map([...plan.roots].map(id=>{
    const delta=changes.get(id);
    if (!Number.isFinite(delta)) throw new RangeError("Every selected input requires one finite change");
    const normalized=delta/scale(id);
    if (!Number.isFinite(normalized)) throw new RangeError("Joint relative variation is not finite");
    return [id,constant(normalized)];
  }));
  const makeRow=([target,edges])=>({target,edges,beta:edges.map(edge=>{
    if (!plan.isActive(target, edge)) return 0;
    if (!isSensitivityCategory(edge.sensitivity_category)) throw new RangeError("Assign a matrix sensitivity category for every active relationship");
    scale(edge.source); scale(target);
    return sensitivityCategories[edge.sensitivity_category];
  })});
  const rows=plan.affected.map(makeRow), rowById=new Map(rows.map(row=>[row.target,row]));
  const evaluateRow=(row,values)=>{
    const coefficients=row.edges.map((edge,i)=>multiply(values.get(edge.source)??zero,row.beta[i]*(edge.direction==="increase"?1:-1)));
    const nominal=row.edges.reduce((sum,edge,i)=>sum+edge.weight*coefficients[i].nominal,0);
    return {nominal,lower:Math.min(nominal,extremalWeights(row.edges,coefficients.map(c=>c.lower)).value),upper:Math.max(nominal,extremalWeights(row.edges,coefficients.map(c=>c.upper),true).value)};
  };
  if (!plan.cyclic) {
    for (const [id] of plan.ordered) relative.set(id,evaluateRow(rowById.get(id),relative));
  } else {
    const nodes=rows.map(row=>row.target);
    let differences=new Map(nodes.map(id=>[id,1])), contraction=1,horizon=0;
    for(let i=1;i<=Math.max(1,nodes.length*2);i++) {
      differences=new Map(rows.map(row=>[row.target,extremalWeights(row.edges,row.edges.map((edge,j)=>row.beta[j]*(differences.get(edge.source)??0)),true).value]));
      contraction=Math.max(0,...differences.values());
      if(contraction<1-1e-9){horizon=i;break;}
    }
    if(!horizon)throw new RangeError("Joint feedback is not guaranteed stable for all admissible weights");
    const radius=Math.max(0,...[...relative.values()].map(v=>Math.abs(v.nominal)));
    if(!Number.isFinite(radius))throw new RangeError("Joint relative variation is not finite");
    for(const id of nodes)relative.set(id,{nominal:0,lower:-radius,upper:radius});
    let converged=false;
    const tolerance=Math.max(1,radius)*1e-10;
    for(let i=0;i<4096;i++) {
      const updates=rows.map(row=>{
        const next=evaluateRow(row,relative),previous=relative.get(row.target);
        const pad=Math.max(1,radius)*1e-12;
        return [row.target,{nominal:next.nominal,lower:Math.min(next.nominal,Math.max(previous.lower,next.lower-pad)),upper:Math.max(next.nominal,Math.min(previous.upper,next.upper+pad))}];
      });
      const difference=Math.max(0,...updates.map(([id,next])=>Math.abs(next.nominal-relative.get(id).nominal)));
      for(const [id,next] of updates)relative.set(id,next);
      if(i>=horizon && difference*horizon/(1-contraction)<tolerance){converged=true;break;}
    }
    if(!converged)throw new RangeError("Joint feedback converges too slowly for a reliable automatic result");
  }
  const physical=new Map([...relative].map(([id,value])=>[id,plan.roots.has(id)?constant(changes.get(id)):multiply(value,scale(id))]));
  if ([...physical.values()].some(value=>![value.nominal,value.lower,value.upper].every(Number.isFinite))) throw new RangeError("Joint response change is not finite");
  const termsByTarget=new Map([...plan.roots].map(id=>[id,[{yReference:0,y:changes.get(id),dyDx:1,dxDxj:changes.get(id)}]]));
  for(const row of rows)termsByTarget.set(row.target,row.edges.map((edge,i)=>{
    const local=plan.isActive(row.target, edge)?row.beta[i]*scale(row.target)/scale(edge.source):0;
    const upstream=physical.get(edge.source)??zero,individual=multiply(upstream,local);
    return {yReference:0,y:individual.nominal,yLower:individual.lower,yUpper:individual.upper,dyDx:local,dxDxj:upstream.nominal};
  }));
  return {changes:physical,termsByTarget,feedback:plan.cyclic};
}
