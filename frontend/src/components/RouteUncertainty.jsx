import "./RouteUncertainty.css";
import { eligibleParameter } from "./routeUncertainty";
import KpiUncertaintyCharts from "./KpiUncertaintyCharts";
import RouteSectionDisclosure from "./RouteSectionDisclosure.jsx";
import { usesScientificUncertainty, usesEquipmentUncertainty, equipmentScientificOverlap, uncertaintyResultRows, uncertaintyResultSheets } from "./scientificMonteCarlo.js";
import { ResultsDownload } from "./ScientificResultDownloads.jsx";

const fmt = value => value == null || value === "" ? "—" : Number(value).toLocaleString(undefined, {maximumFractionDigits: 6});

export function RouteUncertainty({options, onOptions, routes, equipment, onSelect, running, simulationCase}) {
    const scientific=usesScientificUncertainty(options), equipmentMode=usesEquipmentUncertainty(options);
    const records = new Map(equipment.map(e => [String(e.id), e]));
    const candidates = Object.entries(routes).flatMap(([branch, steps]) => steps.map((step, index) => ({branch, index, step,
        parameter: eligibleParameter(records.get(String(step.equipment_id ?? step.technology_id)))}))
        .filter(({step}) => (step.execution_mode ?? "in_house") === "in_house" && (step.equipment_id ?? step.technology_id) != null));
    return <section className="chart-card uncertainty-panel">
        <div className="uncertainty-title"><h3>Uncertainty analysis</h3><label><input type="checkbox" checked={options.enabled} disabled={running}
            onChange={e => onOptions({...options, enabled:e.target.checked})} /> Enable Monte Carlo</label></div>
        {!options.enabled ? <p>Off — the existing deterministic simulation is used.</p> : <>
            <label>Uncertainty source <select value={options.mode ?? "equipment"} disabled={running} onChange={e=>onOptions({...options,mode:e.target.value})}>
                <option value="equipment">Equipment operating ranges</option>
                <option value="scientific">Scientific contribution weights</option>
                <option value="combined">Combined: weights and equipment ranges</option>
            </select></label>
            {scientific && <div role="status">{simulationCase?.scientific_model ?
                <p><strong>{simulationCase.name}</strong> · {simulationCase.scientific_model.groups.length} original weight groups. Each draw preserves 100% contribution and shared electrode weights; controlled inputs remain fixed. Uniform feasible weights are a modelling assumption, not measured probabilities.</p> :
                <p>{simulationCase?.scientificUncertaintyIssue || "Capture a new simple or simultaneous scientific case and click Use in KPI simulation. Earlier captured cases require recapture."}</p>}</div>}
            {equipmentMode&&<p>Select in-house steps to sample their sizing input from its uniform equipment range. {scientific&&"Deselect fields already controlled or propagated by the scientific case to avoid double counting."}</p>}
            <div className="uncertainty-controls"><label>Iterations <select value={options.iterations} disabled={running} onChange={e => onOptions({...options, iterations:Number(e.target.value)})}>
                {[100,1000,10000].map(n => <option key={n} value={n}>{n.toLocaleString()}</option>)}</select></label>
                <label>Random seed <input type="number" min="0" max="4294967295" step="1" value={options.seed} disabled={running}
                    onChange={e => onOptions({...options, seed:e.target.value === "" ? "" : Number(e.target.value)})} /></label></div>
            {equipmentMode&&<div className="uncertainty-table-wrap"><table className="uncertainty-table"><thead><tr><th>Use</th><th>Route step</th><th>Parameter</th><th>Min</th><th>Max</th></tr></thead><tbody>
                {candidates.map(({branch,index,step,parameter}) => {const overlap=scientific&&equipmentScientificOverlap(simulationCase,branch,step,parameter);return <tr key={`${branch}:${step.id}`}><td><input aria-label={`Use uncertainty for ${branch} step ${index+1}`} type="checkbox" disabled={running || ((!parameter?.valid || overlap) && !step.uncertainty_parameter)}
                    checked={Boolean(step.uncertainty_parameter)} onChange={e => onSelect(branch,index,e.target.checked ? parameter?.kind : null)} /></td>
                    <td>{branch} {index+1} · {step.technology_name || step.process}</td><td>{parameter ? (parameter.kind === "speed" ? "Speed" : "Processing time") : "Not eligible"}{parameter && !parameter.valid && <small> · Invalid bounds</small>}{overlap&&<small> · Already modelled scientifically (deselect)</small>}</td>
                    <td>{parameter ? `${fmt(parameter.low)} ${parameter.unit}` : "—"}</td><td>{parameter ? `${fmt(parameter.high)} ${parameter.unit}` : "—"}</td></tr>;})}
                {!candidates.length && <tr><td colSpan="5">Select in-house equipment in the manufacturing routes first.</td></tr>}
            </tbody></table></div>}
        </>}
    </section>;
}

export function UncertaintyResults({result,referenceResult}) {
    if (!result?.metrics) return null;
    const ranked = [...(result.steps || [])].sort((a,b) => Math.abs(b.cost_correlation ?? 0)-Math.abs(a.cost_correlation ?? 0));
    const rows=uncertaintyResultRows(result,referenceResult);
    const mode=result.mode==="scientific"?"Scientific weights":result.mode==="combined"?"Combined scientific and equipment uncertainty":"Equipment operating ranges";
    return <section className="chart-card uncertainty-panel"><RouteSectionDisclosure title="Monte Carlo uncertainty results">
        <p><strong>{mode}</strong> · {result.iterations.toLocaleString()} iterations · seed {result.seed}. P5–P95 is the central 90% simulated range, not a worst-case bound.</p>
        {result.scientific&&<><p>Case: <strong>{result.scientific.case}</strong> · {result.scientific.variable_groups} variable normalized weight groups of {result.scientific.weight_groups} · {result.scientific.mapped_parameters} KPI-mapped parameters. Each original weight group is shared across its inherited paths.</p>
        {result.scientific.replayed_captured_nominals>0&&<p>{result.scientific.replayed_captured_nominals} KPI-mapped fields differed from the current input records; their captured nominal values were replayed before applying scientific changes.</p>}
        {result.scientific.variable_groups===0&&<p role="status">No feasible weight variability in this scientific case; only selected equipment ranges (if any) vary.</p>}
        {result.scientific.unmapped_fields?.length>0&&<p>Matrix-only fields not directly mapped to the KPI engine: {result.scientific.unmapped_fields.join(", ")}. Their downstream effects are still propagated.</p>}</>}
        {result.production_mode === "cell_equivalent_electrodes" && <p>Per-cell and produced-energy metrics refer to cell-equivalent electrode output, not finished cells.</p>}
        <KpiUncertaintyCharts result={result} />
        <ResultsDownload filename="monte-carlo-kpi-uncertainty" label="Download uncertainty results (Excel)" sheets={()=>uncertaintyResultSheets(result,referenceResult)} />
        <div className="uncertainty-table-wrap"><table className="uncertainty-table"><thead><tr><th>KPI</th>{referenceResult&&<th>Reference R0</th>}<th>Deterministic</th><th>P5</th><th>P50</th><th>P95</th></tr></thead><tbody>
            {rows.map(({key,label,reference,summary}) => <tr key={key}><th>{label}</th>{referenceResult&&<td>{fmt(reference)}</td>}{[summary.deterministic,summary.p5,summary.p50,summary.p95].map((v,i)=><td key={i}>{fmt(v)}</td>)}</tr>)}
        </tbody></table></div>
        {!!result.equipment_requirements?.length&&<><h4>Equipment requirements by route occurrence</h4><div className="uncertainty-table-wrap"><table className="uncertainty-table"><thead><tr><th>Process</th><th>Deterministic machines</th><th>P5</th><th>P50</th><th>P95</th></tr></thead><tbody>
            {result.equipment_requirements.map(s=><tr key={s.position}><th>{s.branch} · {s.technology_name || s.process}</th>{[s.baseline,s.p5,s.p50,s.p95].map((v,i)=><td key={i}>{fmt(v)}</td>)}</tr>)}
        </tbody></table></div></>}
        {!!ranked.length&&<><h4>Selected equipment ranges</h4><div className="uncertainty-table-wrap"><table className="uncertainty-table"><thead><tr><th>Process</th><th>Sampled P50</th><th>Machines P5/P50/P95</th><th>Cost correlation</th></tr></thead><tbody>
            {ranked.map(s=><tr key={`${s.branch}:${s.step_id}`}><td>{s.branch} · {s.technology_name || s.process}</td><td>{fmt(s.sampled_parameter.p50)} {s.unit}</td><td>{[s.machines.p5,s.machines.p50,s.machines.p95].map(fmt).join(" / ")}</td><td>{fmt(s.cost_correlation)}</td></tr>)}
        </tbody></table></div><p>Correlation is a screening indicator, not a causal attribution.</p></>}
    </RouteSectionDisclosure></section>;
}
