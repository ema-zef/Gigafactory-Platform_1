import { canCompareReference, dailyProducedKwh } from "./scenarioReference.js";
import { influencePoint } from "./parameterChangeInfluence.js";

export const KPI_OBJECTIVES = Object.freeze([
  { key:"cost_per_kwh", label:"Cost per produced kWh", unit:"€/kWh", importance:40 },
  { key:"carbon_per_kwh", label:"GHG per produced kWh", unit:"kg CO₂e/kWh", importance:30 },
  { key:"energy_per_kwh", label:"Factory energy per produced kWh", unit:"kWh/kWh", importance:20 },
  { key:"machines", label:"Total equipment required", unit:"machines", importance:10 },
]);
export const DEFAULT_KPI_WEIGHTS = Object.freeze(Object.fromEntries(KPI_OBJECTIVES.map(k=>[k.key,k.importance])));
const numeric = v => (typeof v==="number" || (typeof v==="string" && v.trim())) && Number.isFinite(Number(v)) ? Number(v) : null;
const mode = result => result?.production_mode ?? "finished_cells";

export function kpiValues(result) {
  const output = dailyProducedKwh(result);
  const divided = value => {
    const n=numeric(value);
    return n===null || n<0 || !(output>0) || !Number.isFinite(n/output) ? null : n/output;
  };
  return {
    cost_per_kwh: divided(result?.overall?.costs?.total),
    carbon_per_kwh: divided(result?.overall?.carbon?.total),
    energy_per_kwh: divided(result?.overall?.energy?.total),
    machines: numeric(result?.overall?.machines),
  };
}
export function kpiReferenceKey(reference) {
  return JSON.stringify([reference?.id??null,mode(reference?.result),dailyProducedKwh(reference?.result),kpiValues(reference?.result)]);
}
export function validateKpiWeights(weights) {
  const values=KPI_OBJECTIVES.map(({key})=>numeric(weights[key]));
  if(values.some(v=>v===null||v<0||v>100) || Math.abs(values.reduce((a,b)=>a+b,0)-100)>1e-8)
    throw new Error("Objective importance must be nonnegative and total 100%.");
  return values.map(x=>x/100);
}
function requireValues(values,label,positive=false) {
  const missing=KPI_OBJECTIVES.filter(({key})=>!Number.isFinite(values[key]) || values[key]<0 || (positive && values[key]===0));
  if(missing.length) throw new Error(label+" needs "+(positive?"positive":"nonnegative")+" values for: "+missing.map(o=>o.label).join(", ")+". Load or rerun a complete simulation.");
}
export function captureKpiCase(reference,result,name="Current result") {
  if(!canCompareReference(reference,result)) throw new Error("Load R0 and an analysed simulation result first.");
  if(mode(reference.result)!==mode(result)) throw new Error("Finished-cell output and cell-equivalent electrode output cannot be compared on the same KPI map.");
  const baseline=kpiValues(reference.result), nominal=kpiValues(result);
  requireValues(baseline,"R0",true); requireValues(nominal,"Analysed result");
  const uncertainty=result.uncertainty;
  let draws=null, iterations=0, seed=null;
  if(uncertainty) {
    iterations=uncertainty.iterations; seed=uncertainty.seed??null;
    const series=uncertainty.kpi_draws;
    if(!Number.isInteger(iterations)||iterations<1 || !series || KPI_OBJECTIVES.some(({key})=>!Array.isArray(series[key])||series[key].length!==iterations||series[key].some(v=>typeof v!=="number"||!Number.isFinite(v)||v<0)))
      throw new Error("This Monte Carlo result lacks complete aligned KPI draws. Rerun it with the updated backend; individual KPI percentiles cannot be combined into a valid joint score.");
    // Freeze original paired draws; keep them independent of later simulation runs.
    draws=Object.fromEntries(KPI_OBJECTIVES.map(({key})=>[key,[...series[key]]]));
  }
  const referenceOutput=dailyProducedKwh(reference.result), output=dailyProducedKwh(result);
  return {name:String(name).trim()||"Current result", nominal, draws, iterations, seed, mode:uncertainty?.mode??(uncertainty?"equipment":"deterministic"), referenceKey:kpiReferenceKey(reference), output, referenceOutput,
    differentOutput:Math.abs(output-referenceOutput)>1e-8*Math.max(output,referenceOutput,1)};
}
function percentile(sorted,p) {
  const index=(sorted.length-1)*p, lower=Math.floor(index);
  return sorted[lower]+(sorted[Math.ceil(index)]-sorted[lower])*(index-lower);
}
export function scoreKpiCase(point,reference,weights) {
  if(point.referenceKey!==kpiReferenceKey(reference)) throw new Error("This case was captured against a different R0.");
  const baseline=kpiValues(reference.result);
  const shares=validateKpiWeights(weights);
  requireValues(baseline,"R0",true); requireValues(point.nominal,"Analysed result");
  // All four KPIs are minimized; positive score means improvement.
  const score=values=>{
    const value=KPI_OBJECTIVES.reduce((sum,{key},i)=>sum+shares[i]*(baseline[key]-values[key])/baseline[key],0);
    return Math.abs(value)<=1e-12?0:value;
  };
  const nominal=score(point.nominal);
  if(!Number.isFinite(nominal)) throw new Error("Composite KPI score is not finite.");
  const contributions=KPI_OBJECTIVES.map(({key,label,unit},i)=>({key,label,unit,weight:100*shares[i],reference:baseline[key],current:point.nominal[key],improvement:(baseline[key]-point.nominal[key])/baseline[key],weighted:shares[i]*(baseline[key]-point.nominal[key])/baseline[key]}));
  if(!point.draws) return {...point,nominal,contributions,margin:null,lower:null,upper:null,p5:null,p50:null,p95:null,favourableShare:null,region:nominal>0?"favourable":nominal<0?"unfavourable":"neutral"};
  const scores=Array.from({length:point.iterations},(_,i)=>score(Object.fromEntries(KPI_OBJECTIVES.map(({key})=>[key,point.draws[key][i]]))));
  if(scores.some(s=>!Number.isFinite(s))||!Number.isFinite(nominal)) throw new Error("Composite KPI score is not finite.");
  const sorted=[...scores].sort((a,b)=>a-b);
  // Include deterministic value in envelope, even if it falls outside the observed samples.
  const lower=Math.min(nominal,sorted[0]),upper=Math.max(nominal,sorted.at(-1));
  return {...point,...influencePoint({change:nominal,lower,upper}),contributions,sampleMin:sorted[0],sampleMax:sorted.at(-1),p5:percentile(sorted,.05),p50:percentile(sorted,.5),p95:percentile(sorted,.95),favourableShare:scores.filter(s=>s>0).length/scores.length};
}

export function kpiStudySheets(points,reference,weights) {
  return [
    {name:"KPI influence points",headers:["Point","Scenario","Mode","Iterations","Seed","Nominal ΔP","Observed envelope min","Observed envelope max","Empirical margin","P5","P50","P95","Favourable sample share (%)","Region","Produced kWh/day","Different output"],rows:points.map(p=>[p.id,p.name,p.mode,p.iterations,p.seed,p.nominal,p.lower,p.upper,p.margin,p.p5,p.p50,p.p95,p.favourableShare==null?null:100*p.favourableShare,p.draws?p.region:"deterministic "+p.region,p.output,p.differentOutput?"Yes":"No"])},
    {name:"KPI contributions",headers:["Point","Objective","Unit","Importance (%)","R0","Analysed nominal","Relative improvement (%)","Weighted score"],rows:points.flatMap(p=>p.contributions.map(o=>[p.id,o.label,o.unit,o.weight,o.reference,o.current,100*o.improvement,o.weighted]))},
    {name:"Basis",headers:["Item","Value"],rows:[["Reference R0",reference?.name??"Captured reference"],["Reference ID",reference?.id??null],["Reference produced kWh/day",dailyProducedKwh(reference?.result)??null],["Score","Sum of importance × (R0 − case) / R0; all objectives minimized"],["Margin","Signed direction across nominal and observed sample extrema; not a guaranteed bound"],["Intervals","P5/P50/P95 of aligned composite KPI samples; R0 held fixed"],...KPI_OBJECTIVES.map(o=>[o.label+" weight (%)",Number(weights[o.key])])]},
  ];
}
