export const KPI_SERIES = [
  {label:"Cost",perCell:"cost_per_cell",daily:"daily_cost",unit:"€",color:"#315a9a"},
  {label:"CO₂ emissions",perCell:"carbon_per_cell",daily:"daily_carbon",unit:"kg CO₂-eq",color:"#28795f"},
  {label:"Energy consumption",perCell:"energy_per_cell",daily:"daily_energy",unit:"kWh",color:"#9d661c"},
];

const finite = value => typeof value === "number" && Number.isFinite(value);
export const formatKpi = value => !finite(value) ? "—" : Number(value).toLocaleString(undefined,{maximumSignificantDigits:7});

export function kpiChartData(result, key) {
  const summary = result?.metrics?.[key];
  if (!summary || ![summary.min,summary.max,summary.p50,summary.deterministic].every(finite) || summary.min > summary.max) return null;
  const keys = ["min","p5","p25","p50","p75","p95","max"];
  const values = keys.map(k=>summary[k]);
  const boxAvailable = values.every(finite) && values.every((v,i)=>!i || v>=values[i-1]);
  let low = Math.min(summary.min,summary.deterministic), high = Math.max(summary.max,summary.deterministic);
  if (low === high) {
    const pad = Math.abs(low)*.05 || 1;
    low -= pad; high += pad;
  }
  const source = result.histograms?.[key] ?? (key === "cost_per_cell" ? result.cost_histogram : null);
  const bins = Array.isArray(source) ? source.filter(b=>[b.min,b.max,b.count].every(finite) && b.min<=b.max && b.count>=0) : [];
  const total = bins.reduce((s,b)=>s+b.count,0);
  const histogram = total>0 ? bins.map(b=>({...b,share:100*b.count/total})) : [];
  return {summary,boxAvailable,low,high,histogram,total,maxShare:Math.max(1,...histogram.map(b=>b.share))};
}
