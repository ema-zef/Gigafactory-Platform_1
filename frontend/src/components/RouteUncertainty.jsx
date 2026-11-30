import "./RouteUncertainty.css";
import { eligibleParameter } from "./routeUncertainty";

const fmt = value => value == null || value === "" ? "—" : Number(value).toLocaleString(undefined, {maximumFractionDigits: 6});

export function RouteUncertainty({options, onOptions, routes, equipment, onSelect, running}) {
    const records = new Map(equipment.map(e => [String(e.id), e]));
    const candidates = Object.entries(routes).flatMap(([branch, steps]) => steps.map((step, index) => ({branch, index, step,
        parameter: eligibleParameter(records.get(String(step.equipment_id ?? step.technology_id)))}))
        .filter(({step}) => (step.execution_mode ?? "in_house") === "in_house" && (step.equipment_id ?? step.technology_id) != null));
    return <section className="chart-card uncertainty-panel">
        <div className="uncertainty-title"><h3>Uncertainty analysis</h3><label><input type="checkbox" checked={options.enabled} disabled={running}
            onChange={e => onOptions({...options, enabled:e.target.checked})} /> Enable Monte Carlo</label></div>
        {!options.enabled ? <p>Off — the existing deterministic simulation is used.</p> : <>
            <p>Select individual in-house steps. Each iteration independently samples the effective sizing parameter from its equipment's uniform minimum–maximum range.</p>
            <div className="uncertainty-controls"><label>Iterations <select value={options.iterations} disabled={running} onChange={e => onOptions({...options, iterations:Number(e.target.value)})}>
                {[100,1000,10000].map(n => <option key={n} value={n}>{n.toLocaleString()}</option>)}</select></label>
                <label>Random seed <input type="number" min="0" max="4294967295" step="1" value={options.seed} disabled={running}
                    onChange={e => onOptions({...options, seed:e.target.value === "" ? "" : Number(e.target.value)})} /></label></div>
            <div className="uncertainty-table-wrap"><table className="uncertainty-table"><thead><tr><th>Use</th><th>Route step</th><th>Parameter</th><th>Min</th><th>Max</th></tr></thead><tbody>
                {candidates.map(({branch,index,step,parameter}) => <tr key={`${branch}:${step.id}`}><td><input aria-label={`Use uncertainty for ${branch} step ${index+1}`} type="checkbox" disabled={running || (!parameter?.valid && !step.uncertainty_parameter)}
                    checked={Boolean(step.uncertainty_parameter)} onChange={e => onSelect(branch,index,e.target.checked ? parameter?.kind : null)} /></td>
                    <td>{branch} {index+1} · {step.technology_name || step.process}</td><td>{parameter ? (parameter.kind === "speed" ? "Speed" : "Processing time") : "Not eligible"}{parameter && !parameter.valid && <small> · Invalid bounds</small>}</td>
                    <td>{parameter ? `${fmt(parameter.low)} ${parameter.unit}` : "—"}</td><td>{parameter ? `${fmt(parameter.high)} ${parameter.unit}` : "—"}</td></tr>)}
                {!candidates.length && <tr><td colSpan="5">Select in-house equipment in the manufacturing routes first.</td></tr>}
            </tbody></table></div>
        </>}
    </section>;
}

const metrics = {machines:"Number of machines",operators:"Operators",cost_per_cell:"Cost per cell (€)",energy_per_cell:"Energy per cell (kWh)",carbon_per_cell:"GHG per cell (kg CO₂-eq)",daily_cost:"Daily cost (€)",daily_energy:"Daily energy (kWh)",daily_carbon:"Daily GHG (kg CO₂-eq)"};

export function UncertaintyResults({result}) {
    if (!result?.metrics) return null;
    const histogram = result.cost_histogram || [];
    const maxCount = Math.max(1,...histogram.map(b => b.count));
    const ranked = [...(result.steps || [])].sort((a,b) => Math.abs(b.cost_correlation ?? 0)-Math.abs(a.cost_correlation ?? 0));
    return <section className="chart-card uncertainty-panel"><h3>Monte Carlo uncertainty results</h3>
        <p>Uniform · {result.iterations.toLocaleString()} iterations · seed {result.seed}. P5–P95 is the central 90% simulated range.</p>
        {result.production_mode === "cell_equivalent_electrodes" && <p>Per-cell metrics refer to cell-equivalent electrode output, not finished cells.</p>}
        <div className="uncertainty-table-wrap"><table className="uncertainty-table"><thead><tr><th>KPI</th><th>Deterministic</th><th>P5</th><th>P50</th><th>P95</th></tr></thead><tbody>
            {Object.entries(metrics).map(([key,title]) => { const m = result.metrics[key]; return m && <tr key={key}><th>{title}</th>{[m.deterministic,m.p5,m.p50,m.p95].map((v,i)=><td key={i}>{fmt(v)}</td>)}</tr>; })}
        </tbody></table></div>
        {histogram.length > 0 && <><h4>Cost per cell distribution</h4><div className="uncertainty-histogram" role="img" aria-label="Histogram of simulated cost per cell">
            {histogram.map((b,i)=><div key={i} style={{height:`${100*b.count/maxCount}%`}} title={`${fmt(b.min)}–${fmt(b.max)} €: ${b.count} iterations`} />)}
        </div><div className="uncertainty-axis"><span>{fmt(histogram[0].min)} €</span><span>{fmt(histogram.at(-1).max)} €</span></div></>}
        <h4>Selected process steps</h4><div className="uncertainty-table-wrap"><table className="uncertainty-table"><thead><tr><th>Process</th><th>Sampled P50</th><th>Machines P5/P50/P95</th><th>Cost correlation</th></tr></thead><tbody>
            {ranked.map(s=><tr key={`${s.branch}:${s.step_id}`}><td>{s.branch} · {s.technology_name || s.process}</td><td>{fmt(s.sampled_parameter.p50)} {s.unit}</td><td>{[s.machines.p5,s.machines.p50,s.machines.p95].map(fmt).join(" / ")}</td><td>{fmt(s.cost_correlation)}</td></tr>)}
        </tbody></table></div><p>Correlation is a screening indicator, not a causal attribution.</p>
    </section>;
}
