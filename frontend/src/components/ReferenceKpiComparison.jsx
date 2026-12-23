import { canCompareReference, isSavedScenarioReference, referenceComparisonRows, referenceKpiSheets, productionOutputDiffers, fixedEnergyOutputComparison } from "./scenarioReference.js";
import { ResultsDownload } from "./ScientificResultDownloads.jsx";

const format = (value,digits=4) => Number.isFinite(value) ? value.toLocaleString(undefined, { maximumFractionDigits: digits }) : "—";

export default function ReferenceKpiComparison({ reference, result, pendingCase=false }) {
  if (!reference?.result) return null;
  const saved = isSavedScenarioReference(reference);
  const comparable = canCompareReference(reference, result);
  const rows = referenceComparisonRows(reference, result);
  const exportable = comparable && rows.some(row => Number.isFinite(row.baseline) && Number.isFinite(row.current));
  const fixedOutput = comparable && fixedEnergyOutputComparison(reference.result,result);
  const differentOutput = saved && comparable && !fixedOutput && productionOutputDiffers(reference.result, result);
  return <section aria-label="Reference Scenario KPI comparison">
    <h3>Reference Scenario (R0) KPI comparison</h3>
    {saved && <p>Reference: <strong>{reference.name}</strong>{reference.lineType ? ` · ${reference.lineType}` : ""} · Saved result snapshot</p>}
    {result?.simulation_case?.name&&<p>Analysed KPI result: <strong>{result.simulation_case.name}</strong></p>}
    {pendingCase&&<p role="status">A new KPI case is selected but has not been run. Click <strong>Run Simulation</strong>; analysed values are hidden until the new result arrives.</p>}
    {!comparable && !pendingCase && <p>{saved ? "Load or run an analysed scenario to see KPI differences." : "Run a case against the current Reference Scenario to see KPI differences."}</p>}
    {differentOutput && <p role="status">Reference and analysed production output differs (cells/day or produced kWh/day). Daily totals alone are not a like-for-like efficiency comparison.</p>}
    {fixedOutput&&<p role="status">Cell capacity has changed, but battery energy produced per day is unchanged. At a fixed energy-production target, the cost per kWh changes only if total daily cost changes.</p>}
    <p>Cost per kWh is total daily cost divided by battery energy produced per day (good cells/day × cell capacity). It is unavailable when either result lacks the required data or has no positive output.</p>
    {exportable && <ResultsDownload filename="reference-scenario-kpi-comparison" label="Download KPI comparison (Excel)" sheets={() => referenceKpiSheets(reference, result)} />}
    <table className="results-table">
      <thead><tr>{["KPI", "Reference (R0)", saved ? "Analysed result" : "Current run", "Difference", "Change (%)"].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
      <tbody>{rows.map(({ label, baseline, current, change, percent }) =>
        <tr key={label}><th scope="row">{label}</th><td>{format(baseline,label==="Cost per kWh (€/kWh)"?6:4)}</td><td>{format(current,label==="Cost per kWh (€/kWh)"?6:4)}</td><td>{format(change,label==="Cost per kWh (€/kWh)"?6:4)}</td><td>{format(percent)}</td></tr>
      )}</tbody>
    </table>
  </section>;
}
