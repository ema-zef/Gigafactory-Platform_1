import { useState } from "react";
import { influenceRegions, influenceMapContext } from "./parameterChangeInfluence.js";
import { FigureDownload, ResultsDownload } from "./ScientificResultDownloads.jsx";
import { capturedResultSheets } from "./scientificResultExport.js";

const fmt = value => Number(value.toPrecision(5)).toString();
const width = 720, height = 400, left = 80, right = 26, top = 36, bottom = 65;
const plotWidth = width - left - right, plotHeight = height - top - bottom;
const domain = values => {
  const extent = Math.max(0, ...values.map(Math.abs));
  return extent > 0 ? extent * 1.15 : 1;
};
const horizontal = (value, extent) => left + (value / extent + 1) * plotWidth / 2;
const vertical = (value, extent) => top + (1 - value / extent) * plotHeight / 2;

function Axes({ xExtent, yExtent, xLabel, yLabel }) {
  const x = value => horizontal(value, xExtent), y = value => vertical(value, yExtent);
  return <g fontSize="12" fill="#334155">
    {[-1, -.5, 0, .5, 1].map(t => <g key={t}>
      <line x1={x(t * xExtent)} x2={x(t * xExtent)} y1={top} y2={top + plotHeight} stroke="#94a3b8" strokeOpacity=".35" />
      <text x={x(t * xExtent)} y={top + plotHeight + 20} textAnchor="middle">{fmt(t * xExtent)}</text>
      <line x1={left} x2={left + plotWidth} y1={y(t * yExtent)} y2={y(t * yExtent)} stroke="#94a3b8" strokeOpacity=".35" />
      <text x={left - 8} y={y(t * yExtent) + 4} textAnchor="end">{fmt(t * yExtent)}</text>
    </g>)}
    <line x1={left} x2={left + plotWidth} y1={y(0)} y2={y(0)} stroke="#334155" strokeWidth="1.5" />
    <line x1={x(0)} x2={x(0)} y1={top} y2={top + plotHeight} stroke="#334155" strokeWidth="1.5" />
    <text x={left + plotWidth / 2} y={height - 13} textAnchor="middle">{xLabel}</text>
    <text transform={`translate(17 ${top + plotHeight / 2}) rotate(-90)`} textAnchor="middle">{yLabel}</text>
  </g>;
}
const view = { width: "100%", maxWidth: 960, display: "block", background: "#fff" };
const describe = point => `${point.changes ? point.changes.map(change=>`${change.fullLabel ?? change.label}: Δx ${fmt(change.delta)} ${change.unit ?? ""}`).join("; ") : `${point.fullLabel ?? point.label}; Δx ${fmt(point.deltaX)} ${point.unit}`}; nominal ΔP ${fmt(point.nominal)}; admissible [${fmt(point.lower)}, ${fmt(point.upper)}]; ${influenceRegions[point.region].label}`;

function BaselineMarker({ x, y, marker }) {
  return <g><title>{marker.title}</title>
    <rect x={x - 13} y={y - 13} width="26" height="26" fill="none" stroke="#172033" strokeWidth="2" />
    <text x={x + 15} y={y - 18} fontSize="12" fontWeight="bold" fill="#172033">{marker.label}</text>
  </g>;
}

function KpiReferenceCaption({ name }) {
  if (!name) return null;
  const shortName = name.length > 52 ? `${name.slice(0, 49)}…` : name;
  return <text x={left} y="30" fontSize="11" fill="#334155"><title>Saved KPI reference (R0): {name} · not plotted</title>Saved KPI reference (R0): {shortName} · not plotted</text>;
}

export function RegionPlot({ cases, showReference = false, baselineMarker, savedName, commonReferenceName }) {
  const baseline = baselineMarker ?? (showReference ? { label: "R0", title: "Reference Scenario R0 · zero parameter variation" } : null);
  const xExtent = domain(cases.map(p => p.nominal)), yExtent = domain(cases.map(p => p.margin));
  const x = value => horizontal(value, xExtent), y = value => vertical(value, yExtent);
  const areas = [["unfavourable", left, top], ["favourable", x(0), top], ["conditionalUnfavourable", left, y(0)], ["conditionalFavourable", x(0), y(0)]];
  const locations = new Map();
  for (const point of cases) {
    const key = `${point.nominal}:${point.margin}`;
    if (!locations.has(key)) locations.set(key, []);
    locations.get(key).push(point);
  }
  return <svg viewBox={`0 0 ${width} ${height}`} style={view} role="img" aria-label="Four-region parameter change influence map">
    {areas.map(([region, rx, ry]) => <g key={region}><rect x={rx} y={ry} width={plotWidth / 2} height={plotHeight / 2} fill={influenceRegions[region].fill} /><text x={rx + plotWidth / 4} y={ry + 18} textAnchor="middle" fontSize="13" fontWeight="bold" fill={influenceRegions[region].color}>{influenceRegions[region].label}</text></g>)}
    <Axes xExtent={xExtent} yExtent={yExtent} xLabel="Nominal performance change ΔP" yLabel="Robustness Margin" />
    {baseline && <BaselineMarker x={x(0)} y={y(0)} marker={baseline} />}
    {[...locations.values()].map(points => {
      const [point] = points;
      const cx = x(point.nominal), cy = y(point.margin);
      const marker = { fill: influenceRegions[point.region].color, stroke: "white", strokeWidth: 1.5 };
      const single = points.filter(item => !item.changes), joint = points.filter(item => item.changes);
      const title = points.map(item => `${item.id}: ${item.scenarioName ? `${item.scenarioName} · ` : ""}${describe(item)}`).join("\n");
      const pointId = item => `${item.id}${item.captureType === "joint" && commonReferenceName ? " (J)" : ""}${item.comparisonIssues?.length || item.excludedRelationshipGroups?.length || item.ignoredRelationshipGroupCount || item.unavailableObjectiveCount ? "*" : ""}`;
      const pointIds = items => items.length > 3 ? `${items.slice(0, 3).map(pointId).join(", ")} +${items.length - 3}` : items.map(pointId).join(", ");
      const anchor = cx > left + plotWidth / 2 ? "end" : "start";
      const labelX = cx + (anchor === "end" ? -14 : 14);
      return <g key={point.id}><title>{title}</title>
        {single.length > 0 && <><circle cx={cx} cy={cy} r="7" {...marker} /><text x={labelX} y={cy - 7} textAnchor={anchor} fontSize="11" fill="#0f172a">{pointIds(single)}</text></>}
        {joint.length > 0 && <><path d={`M ${cx} ${cy - 12} l 12 12 -12 12 -12 -12 Z`} fill="none" stroke={marker.fill} strokeWidth="2.5" /><text x={labelX} y={cy + 13} textAnchor={anchor} fontSize="11" fill="#0f172a">{pointIds(joint)}</text></>}
      </g>;
    })}
    <text x={left} y="16" fontSize="12" fill="#334155">{commonReferenceName ? "◆ Scenario (S) · (J) Joint scientific result · □ Common reference (R0)" : "● Single-parameter change (C) · ◆ Joint change (J)"}{savedName && " · □ Scientific baseline (S0)"}</text>
    {cases.some(item => item.comparisonIssues?.length || item.excludedRelationshipGroups?.length || item.ignoredRelationshipGroupCount || item.unavailableObjectiveCount) && <text x={left} y="31" fontSize="11" fill="#334155">* Restricted comparison; classification applies only to retained model</text>}
    <KpiReferenceCaption name={savedName} />
  </svg>;
}

export function ChangePlot({ cases, unit, baselineMarker, savedName }) {
  const xExtent = domain(cases.map(p => p.deltaX)), yExtent = domain(cases.flatMap(p => [p.nominal, p.lower, p.upper]));
  const x = value => horizontal(value, xExtent), y = value => vertical(value, yExtent);
  return <svg viewBox={`0 0 ${width} ${height}`} style={view} role="img" aria-label="Parameter change versus dimensionless performance change with uncertainty intervals">
    <rect x={left} y={top} width={plotWidth} height={plotHeight / 2} fill="#ecfdf5" /><rect x={left} y={y(0)} width={plotWidth} height={plotHeight / 2} fill="#fef2f2" />
    <Axes xExtent={xExtent} yExtent={yExtent} xLabel={`Parameter change Δx${unit ? ` (${unit})` : ""}`} yLabel="Performance change ΔP" />
    {baselineMarker && <BaselineMarker x={x(0)} y={y(0)} marker={baselineMarker} />}
    {savedName && <text x={left} y="16" fontSize="12" fill="#334155">□ Scientific baseline (S0)</text>}
    <KpiReferenceCaption name={savedName} />
    {cases.map(point => { const cx = x(point.deltaX), color = influenceRegions[point.region].color; return <g key={point.id} stroke={color} strokeWidth="2"><title>{describe(point)}</title><line x1={cx} x2={cx} y1={y(point.lower)} y2={y(point.upper)} /><line x1={cx - 6} x2={cx + 6} y1={y(point.lower)} y2={y(point.lower)} /><line x1={cx - 6} x2={cx + 6} y1={y(point.upper)} y2={y(point.upper)} /><circle cx={cx} cy={y(point.nominal)} r="6" fill={color} stroke="white" /><text x={cx + 8} y={y(point.nominal) - 7} stroke="none" fontSize="11" fill="#0f172a">{point.id}</text></g>; })}
  </svg>;
}

export default function ParameterChangeInfluenceMap({ cases, onRemove, onClear, onUseSimulationCase, referenceId, savedKpiReferenceName, analysedScenarioName, commonReferenceName, localComparison, hidePlot = false, commonReferenceFrozenAt }) {
  const [selected, setSelected] = useState("");
  const { plotted, savedName, analysedName, marker: originalMarker } = influenceMapContext(cases, referenceId, savedKpiReferenceName, analysedScenarioName);
  const marker = commonReferenceName && originalMarker ? { ...originalMarker, title: `Common R0 · ${commonReferenceName} · zero variation` } : originalMarker;
  const singleCases = plotted.filter(point => !point.changes);
  const parameters = [...new Map(singleCases.map(point => [point.parameterId, point])).values()];
  const active = parameters.find(p => p.parameterId === selected) ?? parameters[0];
  const bases = [...new Set(cases.flatMap(point => point.basis ? [point.basis.signature] : []))];
  return <section aria-label="Parameter change influence map" style={{ marginTop: 20 }}>
    <h4>{hidePlot ? "Local KPI simulation cases" : localComparison ? "Local route influence map (KPI case selection)" : "Shared parameter change influence map (Equation 12)"}</h4>
    {commonReferenceName && <p>All plotted scenario points use <strong>{commonReferenceName} (R0)</strong> as the parameter reference. Each point retains its own scientific model.</p>}
    {savedName && <div role="status">
      <p>Saved KPI reference (R0): <strong>{savedName}</strong> · Comparison only; not a scientific data point.</p>
      <p>Scientific baseline (S0): <strong>{analysedName}</strong> · Δx = 0, ΔP = 0.</p>
    </div>}
    {hidePlot ? <p>Use these local captured cases for KPI simulations. The scientific comparison chart is in Scenario comparison against R0 below.</p> : <>
      <p>Capture a single or joint change to add it here. A positive Robustness Margin guarantees the nominal direction across the admissible bounds.</p>
      <FigureDownload filename="shared-parameter-change-influence-map" enabled={plotted.length > 0 || !!marker}><RegionPlot cases={plotted} baselineMarker={marker} savedName={savedName} commonReferenceName={commonReferenceName} /></FigureDownload>
    </>}
    {cases.length > plotted.length && <p role="status">Cases calculated against a previous comparison reference: {cases.filter(point => !plotted.includes(point)).map(point => point.id).join(", ")}. Capture them again to plot against the current reference.</p>}
    <p>Conditional regions include zero-touching intervals. If the nominal change is zero, a nonzero interval is inconclusive; an all-zero interval is neutral. Conditional labels indicate nominal tendency, not probability.</p>
    {cases.length === 0 ? <p>Capture a modelled parameter change to populate the map.</p> : <>
      {bases.length > 1 && <p role="status">These cases use different comparison bases. Compare ΔP and Robustness Margin magnitudes within the same basis. A basis includes the objectives, their importance, and the model settings.</p>}
      <div style={{ overflowX: "auto" }}><table className="results-table"><thead><tr>{["Point", "Parameter changes (reference → current)", "Nominal ΔP", "P⁻", "P⁺", "Robustness Margin", "Region", "Comparison basis", "Action"].map(h => <th key={h}>{h}</th>)}</tr></thead><tbody>
        {cases.map(p => <tr key={p.id}><th>{p.id}{p.scenarioName && <div>{p.scenarioName}</div>}{p.captureType === "joint" && <div>Joint scientific result</div>}{((p.excludedRelationshipGroups?.length ?? 0) + (p.ignoredRelationshipGroupCount ?? 0) > 0) && <div>Restricted model ({(p.excludedRelationshipGroups?.length ?? 0) + (p.ignoredRelationshipGroupCount ?? 0)} affected groups)</div>}{(p.comparisonIssues?.length > 0 || p.unavailableObjectiveCount > 0) && <div>{fmt(p.objectiveCoverage * 100)}% original objective weight retained</div>}</th><td>{p.changes?.length === 0 && (p.comparisonIssues?.length ? "No differences among retained parameters" : "No parameter differences from R0")}{(p.changes ?? [p]).map(input => <div key={input.id} title={input.fullLabel ?? input.label}>{input.label}: {fmt(input.reference)} → {fmt(input.current)} {input.unit} (Δx {fmt(input.delta ?? input.deltaX)}){p.controlledInputIds?.includes(input.id) && " · Controlled input"}</div>)}</td><td>{fmt(p.nominal)}</td><td>{fmt(p.lower)}</td><td>{fmt(p.upper)}</td><td>{fmt(p.margin)}</td><td style={{ color: influenceRegions[p.region].color, background: influenceRegions[p.region].fill }}>{influenceRegions[p.region].label}{p.comparisonIssues?.length > 0 && <div>Retained contributions only</div>}</td><td>{p.basis && <details><summary>Basis {bases.indexOf(p.basis.signature) + 1}</summary><div>{p.basis.model}</div>{p.comparisonIssues?.length > 0 && <div role="status"><strong>Unmatched and incomplete pathways</strong><ul>{p.comparisonIssues.map(issue => <li key={issue.id}>{issue.label}: {issue.reason}; R0 {issue.reference == null ? "—" : fmt(issue.reference)} → current {issue.current == null ? "—" : fmt(issue.current)} {issue.unit}</li>)}</ul>{p.excludedObjectives?.length > 0 && <><strong>Omitted objectives (original importance)</strong><ul>{p.excludedObjectives.map(objective => <li key={objective.id}>{objective.label} · {fmt(objective.importance*100)}%</li>)}</ul></>}<p>R0-unmatched pathways retain their original objective importance; partial current groups use proportional contribution weights only in analysis.</p></div>}{((p.excludedRelationshipGroups?.length ?? 0) + (p.ignoredRelationshipGroupCount ?? 0) > 0) && <div role="status">{(p.excludedRelationshipGroups?.length ?? 0) + (p.ignoredRelationshipGroupCount ?? 0)} affected relationship group(s). {p.renormalizedGroupCount ?? 0} proportionally normalized for analysis only. Saved relationships are unchanged.</div>}{p.basis.objectives.map(objective => <div key={objective.id}>{objective.name} · {objective.goal} · {fmt(objective.importance * 100)}%</div>)}</details>}</td><td>{onUseSimulationCase && plotted.includes(p) && (p.simulationChanges?.length > 0 || p.scientificModel) && <button type="button" onClick={() => onUseSimulationCase({ name: p.scenarioName ? `${p.id} · ${p.scenarioName}`.slice(0, 200) : p.id, changes: p.simulationChanges ?? [], ...(p.scientificModel ? {scientific_model:p.scientificModel} : {}), ...(p.scientificUncertaintyIssue ? {scientificUncertaintyIssue:p.scientificUncertaintyIssue} : {}) })}>Use in KPI simulation</button>} <button type="button" aria-label={`Remove point ${p.id}`} onClick={() => onRemove(p.id)}>Remove</button></td></tr>)}
      </tbody></table></div>
      <ResultsDownload sheets={() => [...capturedResultSheets(cases), ...(commonReferenceName ? [{ name: "R0 context", headers: ["Item", "Value"], rows: [["Reference scenario", commonReferenceName], ["Reference source", "Reconstructed from configurator values and saved overrides"], ["Frozen at", commonReferenceFrozenAt], ["Model", "Scenario-specific scientific model, not a KPI simulation"]] }] : [])]} filename={commonReferenceName ? "common-r0-scenario-comparison" : "parameter-change-influence-results"} label="Download captured points (Excel)" />
      <button type="button" onClick={onClear}>{hidePlot ? "Clear local KPI cases" : "Clear influence map"}</button>
      {!hidePlot && active && <>
        <h4>Parameter change versus performance</h4>
        <label>Plot parameter <select value={active.parameterId} title={active.fullLabel ?? active.label} onChange={event => setSelected(event.target.value)}>{parameters.map(p => <option key={p.parameterId} value={p.parameterId} title={p.fullLabel ?? p.label} aria-label={p.fullLabel ?? p.label}>{p.label}</option>)}</select></label>
        <FigureDownload filename={`parameter-change-versus-performance-${active.label.replace(/[^a-z0-9_-]/gi, "_")}`}><ChangePlot cases={singleCases.filter(p => p.parameterId === active.parameterId)} unit={active.unit} baselineMarker={savedName ? marker : null} savedName={savedName} /></FigureDownload>
        <p>Vertical bars show admissible performance bounds at each captured single-parameter change.</p>
      </>}
    </>}
  </section>;
}
