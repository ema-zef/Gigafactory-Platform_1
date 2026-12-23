// A saved reference is a stored result for comparison, not a live backend
// reference token. Its selection must never replace the active route payload.
export const isSavedScenarioReference = reference => reference?.source === "saved";
export const simulationReferenceFor = reference => isSavedScenarioReference(reference) ? null : reference;

const isResult = value => value !== null && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length > 0;

export function savedScenarioReference(snapshot, requestedId) {
  const id = snapshot?.scenario_id;
  if (id == null || String(id) !== String(requestedId) || !isResult(snapshot.result_json)) {
    throw new Error("The saved scenario has no valid result snapshot for use as a reference.");
  }
  return {
    source: "saved",
    id: `saved:${id}`,
    scenarioId: String(id),
    name: snapshot.scenario_name || `Scenario ${id}`,
    lineType: snapshot.line_type ?? "",
    result: snapshot.result_json,
    routeSnapshot: snapshot.route_json ?? null,
  };
}

export function canCompareReference(reference, result) {
  if (!isResult(reference?.result) || !isResult(result)) return false;
  return isSavedScenarioReference(reference) || (reference.id != null && result.reference_scenario_id === reference.id);
}

// Use only the values in each saved/run result. Missing historical
// product data must not be reconstructed from today's configurator values.
const finiteMetric = value => {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
};

export function resultCellCapacity(result) {
  const capacity=finiteMetric(result?.product?.cell_capacity_kwh);
  return capacity > 0 ? capacity : undefined;
}

export function dailyProducedKwh(result) {
  const cells = finiteMetric(result?.capacity?.required_good_cells_day);
  const cellCapacity = resultCellCapacity(result);
  if (!(cells > 0) || !(cellCapacity > 0)) return undefined;
  const output = cells * cellCapacity;
  return Number.isFinite(output) && output > 0 ? output : undefined;
}

export function costPerProducedKwh(result) {
  const cost = finiteMetric(result?.overall?.costs?.total);
  const output = dailyProducedKwh(result);
  if (cost === undefined || output === undefined) return undefined;
  const intensity = cost / output;
  return Number.isFinite(intensity) ? intensity : undefined;
}

export function productionOutputDiffers(baseline, current) {
  const differs = (a,b) => Number.isFinite(a) && Number.isFinite(b) && !nearlyEqual(a,b);
  return differs(finiteMetric(baseline?.capacity?.required_good_cells_day),finiteMetric(current?.capacity?.required_good_cells_day)) ||
    differs(dailyProducedKwh(baseline),dailyProducedKwh(current));
}

const nearlyEqual=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-10*Math.max(Math.abs(a),Math.abs(b),1e-12);

// The capacity engine computes cells/day from a fixed annual kWh target.
// Only use returned quantities; never substitute a requested override for
// the result, even if the request was marked applied.
export function fixedEnergyOutputComparison(baseline,current) {
  const before=resultCellCapacity(baseline), after=resultCellCapacity(current);
  const oldOutput=dailyProducedKwh(baseline), newOutput=dailyProducedKwh(current);
  return Number.isFinite(before)&&Number.isFinite(after)&&!nearlyEqual(before,after)&&nearlyEqual(oldOutput,newOutput);
}

export function cellCapacityCaseCheck(selectedCase,result,pending=false) {
  const requested=(Array.isArray(selectedCase?.changes)?selectedCase.changes:[]).filter(change=>change.scope==="product"&&change.field==="cell_capacity_kwh");
  if (!requested.length) return null;
  const expected=finiteMetric(requested[0].value), actual=resultCellCapacity(result);
  const summary={expected,actual,caseName:selectedCase.name};
  if (requested.length!==1||!(expected>0)) return {...summary,state:"invalid"};
  if (pending||result?.simulation_case?.name!==selectedCase.name) return {...summary,state:"pending"};
  const relevant=change=>change?.field==="cell_capacity_kwh"&&(!change.scope||change.scope==="product")&&
    (change.record_id==null||String(change.record_id)===String(requested[0].record_id));
  if (Array.isArray(result?.simulation_case?.skipped)&&result.simulation_case.skipped.some(relevant))
    return {...summary,state:"skipped"};
  if (actual===undefined) return {...summary,state:"missing"};
  if (!nearlyEqual(expected,actual)) return {...summary,state:"mismatch"};
  return {...summary,state:"matched"};
}

const metrics = [
  ["Required output (cells/day)", result => result?.capacity?.required_good_cells_day],
  ["Battery energy produced (kWh/day)", dailyProducedKwh],
  ["Cost (€/day)", result => result?.overall?.costs?.total],
  ["Cost per kWh (€/kWh)", costPerProducedKwh],
  ["Energy (kWh/day)", result => result?.overall?.energy?.total],
  ["Emissions (kg CO₂e/day)", result => result?.overall?.carbon?.total],
  ["Cathode upstream slurry (kg/day)", result => result?.geometry?.cathode?.slurry_demand?.upstream_slurry_input_kg_day],
  ["Anode upstream slurry (kg/day)", result => result?.geometry?.anode?.slurry_demand?.upstream_slurry_input_kg_day],
];

export function referenceComparisonRows(reference, result) {
  const comparable = canCompareReference(reference, result);
  return metrics.map(([label, read]) => {
    const baseline = read(reference?.result);
    const current = comparable ? read(result) : undefined;
    return { label, baseline, current, ...referenceDifference(baseline, current) };
  });
}

export function referenceKpiSheets(reference, result) {
  if (!canCompareReference(reference, result)) throw new Error("Run or load an analysed result before exporting the KPI comparison.");
  const saved = isSavedScenarioReference(reference);
  const rows = referenceComparisonRows(reference, result);
  const numeric = value => Number.isFinite(value) ? value : null;
  if (!rows.some(row => Number.isFinite(row.baseline) && Number.isFinite(row.current))) throw new Error("No comparable KPI values to export.");
  const fixedOutput = fixedEnergyOutputComparison(reference.result,result);
  const differentOutput = saved && productionOutputDiffers(reference.result, result) && !fixedOutput;
  return [
    { name: "KPI comparison", headers: ["KPI", "Reference (R0)", saved ? "Analysed result" : "Current run", "Difference", "Change (%)"], rows: rows.map(row => [row.label, numeric(row.baseline), numeric(row.current), numeric(row.change), numeric(row.percent)]) },
    { name: "Comparison context", headers: ["Item", "Value"], rows: [
      ["Reference scenario (R0)", reference.name || "Captured reference"],
      ["Reference type", saved ? "Saved result snapshot" : "Captured simulation"],
      ["Reference line type", reference.lineType || null],
      ["Analysed KPI case", result?.simulation_case?.name || null],
      ["Change (%)", "100 × (analysed − reference) / reference; blank for zero or unavailable reference"],
      ["Cost per kWh", "Total cost (€/day) ÷ (required good cells/day × cell capacity in kWh/cell). Uses each result's own battery energy output; does not divide by factory energy consumption. Blank if required data are missing or output is nonpositive."],
      ...(differentOutput ? [["Production volume", "Different production output (cells/day or produced kWh/day); daily totals alone are not a like-for-like efficiency comparison."]] : []),
      ...(fixedOutput?[["Fixed energy output","Cell capacity differs, but produced kWh/day is unchanged. With the same energy-output target, the cost per kWh changes only when total daily cost changes."]]:[]),
    ] },
  ];
}

export function referenceDifference(baseline, current) {
  if (!Number.isFinite(baseline) || !Number.isFinite(current)) return { change: undefined, percent: undefined };
  const change = current - baseline;
  return { change, percent: baseline === 0 ? undefined : 100 * change / baseline };
}
