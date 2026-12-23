import { useState } from "react";
import { incomingGroups } from "./matrixWeights.js";
import { evaluateScientificResponses, numericReference, objectiveImportance, robustCandidate } from "./scientificWeights.js";
import { ImportanceInput, ImportanceSummary } from "./ObjectiveImportance.jsx";
import { parameterExportLabel } from "./parameterLabels.js";
import { scientificParameterName, inheritElectrodeRelationships, originalElectrodeRelationship } from "./electrodeInfluence.js";
import { buildLocalScientificSelection } from "./scientificParameterOptions.js";
import { requireResolvedSources } from "./currentAnalysisScope.js";
import ScientificParameterSelect from "./ScientificParameterSelect.jsx";
import TargetResponseValues, { formatResponse, responseValueFields } from "./TargetResponseValues.jsx";
import ParameterChangeInfluenceMap from "./ParameterChangeInfluenceMap.jsx";
import { appendInfluenceCases, classifyRegionalImpact, comparisonBasis, influenceRegions, makeInfluenceCase } from "./parameterChangeInfluence.js";
import { resolveParameterVariation, variationTypeLabel } from "./parameterVariation.js";
import InfluenceBatch from "./InfluenceBatch.jsx";
import { kpiParameterChanges } from "./kpiParameterCase.js";
import { captureScientificMonteCarlo } from "./scientificMonteCarlo.js";
import { discoverInfluence, objectiveSensitivityBounds, processObjective, propagateCategoricalInfluence } from "./automaticInfluence.js";
import { categoryLocalSlope, isSensitivityCategory, sensitivityCategories, sensitivityLabel } from "./relationshipSensitivity.js";
import { isUnweightedLegacyGroup } from "./matrixWeightValidation.js";
import JointParameterAnalysis from "./JointParameterAnalysis.jsx";
import { ResultsDownload } from "./ScientificResultDownloads.jsx";
import { calculatedResultSheets, candidateResultSheets } from "./scientificResultExport.js";

const requiredNumber = value => {
  if (value === undefined || String(value).trim() === "") throw new Error("Complete all selected scientific inputs before calculating.");
  const number = Number(value);
  if (!Number.isFinite(number)) throw new Error("All scientific inputs must be finite numbers.");
  return number;
};
const fmt = value => Number(value.toPrecision(6)).toString();
const derivativeFields = [["dyDx", "Individual derivative dy/dxᵢ"], ["dxDxj", "Total input derivative dxᵢ/dxⱼ"]];
const termFields = [...responseValueFields, ...derivativeFields];

export default function ScientificWeightAnalysis({ relationships: liveRelationships, parameterById: liveParameters, models: liveModels, setModels, onSensitivityChange, onUseSimulationCase, referenceId, savedKpiReferenceName, analysedScenarioName, onScenarioStudyCapture, onLatestJointResult }) {
  // The analysed scenario owns the local scientific model and baseline.
  // Shared R0 rebasing is performed independently by the scenario comparison.
  const [selectedParameter, setInvestigatedParameter] = useState("");
  const {scope, options: investigatedOptions, resolutionRequired} =
    buildLocalScientificSelection(liveRelationships, liveParameters, [selectedParameter]);
  const relationships = scope.inheritanceEdges;
  const parameterById = scope.eligible;
  const models = liveModels;
  const [open, setOpen] = useState(false);
  const [jointOpen, setJointOpen] = useState(false);
  const [deltaX, setDeltaX] = useState("");
  const [variationMode, setVariationMode] = useState("value");
  const [analysisMode, setAnalysisMode] = useState("simple");
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [candidateName, setCandidateName] = useState("");
  const [candidates, setCandidates] = useState([]);
  const [cases, setCases] = useState([]);
  const investigatedOption = investigatedOptions.find(option => option.value === selectedParameter);
  const investigatedParameter = investigatedOption?.value ?? "";
  // Reset a removed selection before rendering or calculating from stale data.
  if (selectedParameter && !investigatedOption) {
    setInvestigatedParameter("");
    setDeltaX("");
    setResult(null);
    setError("");
  }
  const calculationRoot = investigatedParameter;
  const groups = [...incomingGroups(inheritElectrodeRelationships(relationships, parameterById, [calculationRoot].filter(Boolean)))].filter(([target, edges]) => target !== calculationRoot && !isUnweightedLegacyGroup(edges) && parameterById.has(target) && !parameterById.get(target).legacy && edges.every(e => parameterById.has(e.source) && !parameterById.get(e.source).legacy));
  const referenceSignature = [...new Set([...groups.flatMap(([target, edges]) => [target, ...edges.map(edge => edge.source)]), ...(investigatedParameter ? [investigatedParameter] : [])])].sort().map(id => [id, parameterById.get(id)?.referenceValue, models[id]?.reference]);
  const relationshipSignature = JSON.stringify([groups, models, referenceSignature, analysisMode, investigatedParameter, investigatedOption?.scientificIssue, variationMode, deltaX]);
  const label = id => liveParameters.has(id) ? scientificParameterName(liveParameters.get(id)) : parameterById.has(id) ? scientificParameterName(parameterById.get(id)) : id;
  const fullLabel = id => liveParameters.has(id) ? parameterExportLabel(liveParameters.get(id)) : parameterById.has(id) ? parameterExportLabel(parameterById.get(id)) : id;
  const plan = discoverInfluence(groups, calculationRoot, parameterById);
  const inheritedActive = plan.affected.some(([target, edges]) => edges.some(edge => edge.inheritedFrom && plan.isActive(target, edge)));
  const includedCount = plan.objectives.length;
  const importance = objectiveImportance(plan.objectives, id => models[id]?.lambda);
  const referenceScale = id => {
    const configured = numericReference(parameterById.get(id)?.referenceValue);
    return configured > 0 ? configured : numericReference(models[id]?.reference);
  };
  const getSensitivity = (target, source, edge) => {
    try { return categoryLocalSlope(edge.sensitivity_category, referenceScale(source), referenceScale(target)); }
    catch (error) { throw new RangeError(`${label(source)} → ${label(target)}: ${error.message}`); }
  };
  let variation = null;
  try { if (investigatedOption && !investigatedOption.scientificIssue) variation = resolveParameterVariation(investigatedOption.referenceValue, deltaX, variationMode); } catch { /* Input is incomplete. */ }
  const objective = responses => JSON.stringify(responses.map(r => [r.id, r.lambda, r.targetReference, r.reference, r.q]).sort((a, b) => a[0].localeCompare(b[0])));
  const activeEdges = analysisMode === "simple" ? plan.affected.flatMap(([target, edges]) => edges.filter(edge => plan.isActive(target, edge))) : [];
  const categoryIssues = activeEdges.filter(edge => !isSensitivityCategory(edge.sensitivity_category));
  const modelScaleIds = [...new Set(activeEdges.flatMap(edge => [edge.source, edge.target]))].filter(id => !(numericReference(parameterById.get(id)?.referenceValue) > 0));
  const invalidScales = modelScaleIds.filter(id => !(referenceScale(id) > 0));
  const missingObjectiveBaselines = plan.objectives.filter(([id]) => numericReference(parameterById.get(id)?.referenceValue) === null);
  const invalidObjectiveScales = plan.objectives.filter(([id]) => !(referenceScale(id) > 0));
  const blocked = resolutionRequired || !investigatedOption || !!investigatedOption.scientificIssue || !importance.valid || missingObjectiveBaselines.length > 0 || invalidObjectiveScales.length > 0 || (analysisMode === "simple" && (categoryIssues.length > 0 || invalidScales.length > 0));

  function resetImportance() {
    setModels(previous => ({ ...previous, ...Object.fromEntries(plan.objectives.map(([id]) => [id, { ...previous[id], lambda: undefined }])) }));
    setResult(null);
    setError("");
  }

  function update(target, key, value) {
    setModels(previous => ({ ...previous, [target]: { ...previous[target], [key]: value } }));
    setResult(null);
    setError("");
  }
  function captureCases(points, joint = false) {
    // Joint cases and queued variants may control different inputs than the
    // single-parameter selection, so validate each case using its own roots.
    for (const point of points) {
      const inputs = (point.changes ?? [point]).map(input => input.parameterId ?? input.id);
      const selection = buildLocalScientificSelection(liveRelationships, liveParameters, inputs);
      if (inputs.some(id => !selection.scope.eligible.has(id))) throw new Error("A captured input is no longer available. Recalculate using current numeric parameters.");
      requireResolvedSources(selection.scope);
    }
    setCases(previous => appendInfluenceCases(previous, points, joint ? "J" : "C", null));
    if (onScenarioStudyCapture && !onScenarioStudyCapture(points)) {
      if (!joint) setError("Local case captured. The common R0 comparison could not add it; see the comparison status below.");
      return false;
    }
    return true;
  }
  function updateTerm(target, source, key, value) {
    setModels(previous => ({ ...previous, [target]: { ...previous[target], terms: { ...previous[target]?.terms, [source]: { ...previous[target]?.terms?.[source], [key]: value } } } }));
    setResult(null);
    setError("");
  }
  function buildResponses(inputChange, propagation) {
    if (!includedCount) throw new Error("This parameter has no affected Processing Time or Speed objective in the established matrix.");
    return plan.objectives.map(([target, edges]) => {
      const model = models[target] ?? {};
      const originalReference = numericReference(parameterById.get(target)?.referenceValue);
      return { id: target, edges: edges.map(e => ({ ...e })), lambda: importance.weights.get(target), targetReference: originalReference, reference: originalReference > 0 ? originalReference : requiredNumber(model.reference), q: processObjective(parameterById.get(target)), terms: edges.map((edge, index) => {
        if (analysisMode === "simple") return propagation.termsByTarget.get(target)?.[index] ?? { yReference: 0, y: 0, dyDx: 0, dxDxj: 0 };
        if (target === investigatedParameter) return { yReference: 0, y: inputChange, dyDx: 1, dxDxj: 1 };
        if (!plan.isActive(target, edge)) return { yReference: 0, y: 0, dyDx: 0, dxDxj: 0 };
        const term = model.terms?.[edge.source] ?? {};
        return { yReference: term.yReference, y: term.y, yLower: term.yLower, yUpper: term.yUpper, ...Object.fromEntries(derivativeFields.map(([key]) => [key, requiredNumber(term[key])])) };
      }) };
    });
  }
  function evaluateVariation(value) {
      requireResolvedSources(scope);
      if (!investigatedOption) throw new Error("Select the investigated parameter before calculating.");
      if (investigatedOption.scientificIssue) throw new Error(investigatedOption.scientificIssue);
      if (!includedCount) throw new Error("This parameter has no affected Processing Time or Speed objective in the established matrix.");
      if (!importance.valid) throw new Error("Objective importance must be positive and total 100%.");
      const { delta: inputChange } = resolveParameterVariation(investigatedOption.referenceValue, value, variationMode);
      const propagation = analysisMode === "simple" ? propagateCategoricalInfluence(plan, investigatedParameter, inputChange, getSensitivity, referenceScale) : null;
      const responses = buildResponses(inputChange, propagation);
      const analysis = evaluateScientificResponses(responses, inputChange);
      if (propagation) {
        const bounds = objectiveSensitivityBounds(responses, propagation.slopes);
        analysis.sensitivityLower = Math.min(analysis.sensitivity, bounds.lower);
        analysis.sensitivityUpper = Math.max(analysis.sensitivity, bounds.upper);
      }
      return { responses, analysis: { ...analysis, propagation: propagation ? [...propagation.slopes] : null, feedback: !!propagation?.feedback, inputChange, relationshipSignature } };
  }

  function createPoint({ analysis, responses }) {
    const reference = numericReference(investigatedOption.referenceValue);
    if (analysis.inputChange === 0 && analysis.change !== 0) throw new Error("A zero input change cannot have a nonzero nominal one-parameter impact. Check the baseline and current response values.");
    const point = makeInfluenceCase({ parameterId: investigatedParameter, label: label(investigatedParameter), unit: investigatedOption.referenceUnit, reference, deltaX: analysis.inputChange, analysis });
    const basis = comparisonBasis({ responses, groups, name: fullLabel, referenceScale, model: analysisMode === "advanced" ? "Advanced scientific model" : "Matrix sensitivity model" });
    const changes = new Map(analysis.propagation
      ? analysis.propagation.map(([id, slope]) => [id, slope.nominal * analysis.inputChange])
      : analysis.details.map(detail => [detail.id, detail.finiteChange]));
    changes.set(investigatedParameter, analysis.inputChange);
    return { ...point, fullLabel: fullLabel(investigatedParameter), basis, simulationChanges: kpiParameterChanges(parameterById, [...changes]),
      ...(analysisMode === "simple" ? captureScientificMonteCarlo({plan, parameterById, controlled: new Map([[investigatedParameter, analysis.inputChange]]), getScale: referenceScale}) : {scientificUncertaintyIssue: "Advanced calibrated response terms do not have a specified sampling distribution. Capture a simple matrix case for scientific Monte Carlo."}) };
  }

  function analyze(saveCandidate = false, captureInfluence = false) {
    try {
      const { analysis, responses } = evaluateVariation(deltaX);
      setResult(analysis);
      setError("");
      if (saveCandidate) {
        const id = candidateName.trim();
        if (!id) throw new Error("Enter a candidate name to compare feasible choices.");
        if (candidates.length && objective(responses) !== objective(candidates[0].realizations[0])) throw new Error("Compare candidates using identical response identities, importance, references and directions.");
        setCandidates(previous => previous.some(c => c.id === id) ? previous.map(c => c.id === id ? { ...c, realizations: [...c.realizations, responses] } : c) : [...previous, { id, realizations: [responses] }]);
      }
      if (captureInfluence) captureCases([createPoint({ analysis, responses })]);
    } catch (e) { setResult(null); setError(e.message); }
  }
  const best = candidates.length ? robustCandidate(candidates) : null;

  return <section style={{ marginTop: 24 }} aria-label="Scientific weight analysis">
    <h3>Scientific weight analysis (Equations 1–13)</h3>
    <button type="button" aria-expanded={open} onClick={() => setOpen(v => !v)}>{open ? "Close scientific analysis" : "Open scientific analysis"}</button>
    {open && <div>
      <h4>1. Choose a parameter and its variation</h4>
      <p>Choose any current Interdependency Matrix parameter with a numeric value. It is an externally controlled input: incoming relationships are not used in this calculation, and outgoing influences remain active. The original values and saved relationships are unchanged.</p>
      <label>Investigated parameter xⱼ <ScientificParameterSelect options={investigatedOptions} value={investigatedParameter} onChange={value => { setInvestigatedParameter(value); setDeltaX(""); setResult(null); setError(""); }} /></label>{" "}
      {!investigatedOptions.length && <p role="status">Enable parameters in the configurators and select the corresponding records or route equipment to populate the matrix.</p>}
      {investigatedOption && <>
        {investigatedOption.scientificIssue && <p role="status">{investigatedOption.scientificIssue}.</p>}
        <p>Original nominal value: <strong>{formatResponse(numericReference(investigatedOption.referenceValue), investigatedOption.referenceUnit)}</strong>{investigatedOption.referenceOverridden ? " (route-specific matrix value)" : ""}</p>
        <label>Variation type <select disabled={!!investigatedOption.scientificIssue} value={variationMode} onChange={e => { setVariationMode(e.target.value); setDeltaX(""); setResult(null); setError(""); }}><option value="value">New absolute value</option><option value="percent">Percentage change (%)</option><option value="change">Absolute change (Δx)</option></select></label>{" "}
        <label>{variationMode === "value" ? "New value" : variationMode === "percent" ? "Percentage change (%)" : "Absolute change"} <input disabled={!!investigatedOption.scientificIssue} type="number" step="any" value={deltaX} onChange={e => { setDeltaX(e.target.value); setResult(null); }} /></label>
        {variation && <p>New value: <strong>{formatResponse(variation.current, investigatedOption.referenceUnit)}</strong> · Change: {formatResponse(variation.delta, investigatedOption.referenceUnit)}</p>}
      </>}
      <h4>2. Automatically identified affected parameters</h4>
      {inheritedActive && <p role="status">Anode analysis uses equivalent cathode relationships where no explicit anode group is defined. The anode retains its own reference values; shared contributions are split when both paths are active. Inherited sensitivity edits update the original cathode relationship.</p>}
      <p>Local calculations use the current analysed route’s numeric values. R0 remains unchanged for reference comparisons.</p>
      <p>The existing matrix determines the affected parameters. Processing Time is minimized and Speed is maximized. Other downstream parameters propagate changes but do not add independent performance objectives. Affected performance objectives have equal importance by default. Electrode-specific changes stay on their selected electrode path and can contribute to shared outcomes.</p>
      <button type="button" aria-expanded={analysisMode === "advanced"} onClick={() => { setAnalysisMode(mode => mode === "simple" ? "advanced" : "simple"); setResult(null); setError(""); }}>{analysisMode === "advanced" ? "Close Advanced Scientific Settings" : "Advanced Scientific Settings"}</button>
      {analysisMode === "advanced" ? <p>Advanced mode: enter measured or modelled baseline and current individual responses, optional admissible bounds, and the total derivative factors for each automatic performance objective. This mode also supports explicitly modelled feedback relationships.</p> : <p>Simple mode uses the matrix's assigned Weak, Moderate or Strong sensitivity automatically. The dimensionless coefficient multiplies the relative source change, then the relationship direction and star weight. Positive original source and target reference scales are required. These are modelling assumptions, not measured sensitivities. Shared-path uncertainty bounds are conservative.</p>}
      {investigatedParameter && resolutionRequired ? <p role="alert">A required source for a non-controlled response is unavailable. Restore or remove it in Review unavailable influences before calculating.</p> : scope.omittedRelationshipCount > 0 && <p role="status">{scope.omittedRelationshipCount} inactive relationship(s) excluded.</p>}
      {!investigatedOption && <p>Select the investigated parameter to discover its downstream relationships.</p>}
      {investigatedOption && !investigatedOption.scientificIssue && !includedCount && <p role="status">No affected Processing Time or Speed objectives were found in the matrix.</p>}
      {investigatedOption && plan.cyclic && analysisMode === "simple" && <p role="status">A downstream feedback loop was detected. Calculation will check whether the qualitative model is stable for all admissible contribution weights before solving it.</p>}
      {investigatedOption && plan.objectives.length > 0 && <div><h5>Automatic performance objectives</h5><table className="results-table"><thead><tr><th>Parameter</th><th>Objective</th><th>Importance (%)</th><th>Reference</th></tr></thead><tbody>
        {plan.objectives.map(([target]) => { const model = models[target] ?? {}; const option = parameterById.get(target); const originalReference = numericReference(option?.referenceValue); return <tr key={target}><th title={fullLabel(target)}>{label(target)}{target === investigatedParameter ? " (directly changed)" : ""}</th><td>{processObjective(option) === -1 ? "Minimize" : "Maximize"}</td><td><ImportanceInput label={`Importance for ${fullLabel(target)}`} value={model.lambda} count={includedCount} onChange={value => update(target, "lambda", value)} /></td><td>{formatResponse(originalReference, option?.referenceUnit)}{!(originalReference > 0) && <label> Positive normalization reference <input type="number" step="any" value={model.reference ?? ""} onChange={e => update(target, "reference", e.target.value)} /></label>}</td></tr>; })}
      </tbody></table><ImportanceSummary importance={importance} onReset={resetImportance} /></div>}
      {investigatedOption && (analysisMode === "simple" ? plan.affected : plan.objectives.filter(([target]) => target !== investigatedParameter)).map(([target, edges]) => {
        const model = models[target] ?? {};
        const option = parameterById.get(target);
        const originalReference = numericReference(option?.referenceValue);
        return <fieldset key={target} style={{ marginTop: 12 }}>
          <legend title={fullLabel(target)}>{label(target)} {processObjective(option) === -1 ? "(Minimize)" : processObjective(option) === 1 ? "(Maximize)" : "(Intermediate)"}</legend>
          <>
            {analysisMode === "advanced" && <TargetResponseValues targetOption={option} edges={edges} terms={model.terms} />}
            {analysisMode === "advanced" ? <div style={{ overflowX: "auto" }}><table className="results-table"><thead><tr><th>Influence</th>{termFields.map(([key, title]) => <th key={key}>{title}</th>)}</tr></thead><tbody>
              {edges.map(edge => <tr key={edge.source}><th title={fullLabel(edge.source)}>{label(edge.source)} ({edge.direction})</th>{termFields.map(([key, title]) => <td key={key}>{plan.isActive(target, edge) ? <input aria-label={`${title} for ${fullLabel(edge.source)} to ${fullLabel(target)}`} type="number" step="any" value={model.terms?.[edge.source]?.[key] ?? ""} onChange={e => updateTerm(target, edge.source, key, e.target.value)} /> : "Fixed"}</td>)}</tr>)}
            </tbody></table></div> : <>
              <div style={{ overflowX: "auto" }}><table className="results-table"><thead><tr><th>Influencing parameter</th><th>Sensitivity (from matrix)</th><th>Weight and direction</th></tr></thead><tbody>
                {edges.map(edge => <tr key={edge.source}><th title={fullLabel(edge.source)}>{label(edge.source)}</th><td>{!plan.isActive(target, edge) ? "Held fixed" : edge.sensitivity_category ? `${sensitivityLabel(edge.sensitivity_category)} (${sensitivityCategories[edge.sensitivity_category].toFixed(2)})` : "Not assigned — set in Contribution Weights"}</td><td>{fmt(edge.weight * 100)}% · {edge.direction}</td></tr>)}
              </tbody></table></div>
            </>}
          </>
        </fieldset>;
      })}
      <h4>3. Calculate and map the influence</h4>
      {categoryIssues.length > 0 && <div role="status"><h5>Missing sensitivity categories ({categoryIssues.length})</h5><p>Only these relationships are unassigned. Set them here; the selection updates the same matrix and its browser draft.</p><ul>{categoryIssues.map(edge => <li key={JSON.stringify([edge.source,edge.target])} title={`${fullLabel(edge.source)} → ${fullLabel(edge.target)}`}>{label(edge.source)} → {label(edge.target)} {onSensitivityChange && <select aria-label={`Assign sensitivity for ${fullLabel(edge.source)} to ${fullLabel(edge.target)}`} value="" onChange={event => onSensitivityChange(originalElectrodeRelationship(edge).source,originalElectrodeRelationship(edge).target,event.target.value)}><option value="">Not assigned</option>{Object.entries(sensitivityCategories).map(([category, coefficient]) => <option key={category} value={category}>{sensitivityLabel(category)} ({coefficient.toFixed(2)})</option>)}</select>}</li>)}</ul></div>}
      {modelScaleIds.length > 0 && <div role="status"><h5>Model reference scales ({invalidScales.length} still missing)</h5><p>The categories may already be assigned. Relative-change calculations need a positive reference scale; enter a model scale here if the configured value is missing, zero, or negative. This does not change the original value or infer an absolute baseline.</p><ul>{modelScaleIds.map(id => <li key={id} title={fullLabel(id)}>{label(id)} — configured: {formatResponse(numericReference(parameterById.get(id)?.referenceValue), parameterById.get(id)?.referenceUnit)}. <label>Positive model scale <input type="number" min="0" step="any" aria-label={`Positive model scale for ${fullLabel(id)}`} value={models[id]?.reference ?? ""} onChange={event => update(id,"reference",event.target.value)} /></label></li>)}</ul></div>}
      {missingObjectiveBaselines.length > 0 && <div role="alert"><h5>Performance baseline missing</h5><p>Configure the actual original numeric value for {missingObjectiveBaselines.map(([id]) => label(id)).join(", ")} in its configurator or route-specific matrix field. A model scale alone cannot supply an unknown absolute response.</p></div>}
      <button type="button" disabled={blocked} onClick={() => analyze()}>Calculate scientific impact</button>{" "}
      <button type="button" disabled={blocked} onClick={() => analyze(false, true)}>Calculate and capture parameter change</button>
      {investigatedOption && analysisMode === "simple" && <InfluenceBatch key={`${investigatedParameter}:${variationMode}`} kind="single" disabled={blocked}
        columns={[`${label(investigatedParameter)} (${variationTypeLabel[variationMode]})`]}
        evaluate={([value]) => createPoint(evaluateVariation(value))} onCapture={captureCases} />}
      {error && <p role="alert">{error}</p>}
      {!resolutionRequired && !investigatedOption?.scientificIssue && result?.relationshipSignature === relationshipSignature && <div aria-live="polite"><h4>Scientific results</h4>
        <ResultsDownload filename="single-parameter-scientific-results" sheets={() => calculatedResultSheets({ analysis: result, inputs: [{ id: investigatedParameter, fullLabel: fullLabel(investigatedParameter), unit: investigatedOption.referenceUnit, reference: numericReference(investigatedOption.referenceValue), delta: result.inputChange, current: numericReference(investigatedOption.referenceValue) + result.inputChange }], parameterById, importance: importance.weights, propagation: result.propagation, mode: analysisMode })} />
        {result.feedback && <p>Stable feedback solution; reported uncertainty intervals are conservative bounds.</p>}
        <p>{analysisMode === "simple" ? "Local linear estimate · " : ""}Nominal P: {fmt(result.performance)} · Sensitivity Sₚⱼ: {fmt(result.sensitivity)} · {analysisMode === "simple" ? "Estimated" : "Modelled"} ΔP: {fmt(result.change)} · Linearized ΔP: {fmt(result.approximateChange)}</p>
        <p>Admissible P: [{fmt(result.worstPerformance)}, {fmt(result.bestPerformance)}] · Sensitivity range: [{fmt(result.sensitivityLower)}, {fmt(result.sensitivityUpper)}]</p>
        <p>Admissible ΔP: [{fmt(result.lower)}, {fmt(result.upper)}] · Classification: <strong>{influenceRegions[classifyRegionalImpact(result.change, result.lower, result.upper)].label}</strong> (Equation 12: {result.classification})</p>
        <table className="results-table"><thead><tr><th>Response</th><th>Original reference nominal</th><th>Calculated nominal Y</th><th>Admissible Y range</th><th>Total sensitivity</th><th>{analysisMode === "simple" ? "Estimated ΔY" : "Modelled ΔY"}</th><th>Linearized ΔY</th></tr></thead><tbody>{result.details.map(detail => {
          const option = parameterById.get(detail.id);
          const unit = option?.referenceUnit;
          return <tr key={detail.id}><th title={fullLabel(detail.id)}>{label(detail.id)}</th><td>{formatResponse(numericReference(option?.referenceValue), unit)}</td><td>{formatResponse(detail.absolute, unit)}</td><td>{formatResponse(detail.absoluteLower, unit)} – {formatResponse(detail.absoluteUpper, unit)}</td><td>{fmt(detail.totalSensitivity)}</td><td>{fmt(detail.finiteChange)}</td><td>{fmt(detail.approximateChange)}</td></tr>;
        })}</tbody></table>
        {result.propagation?.some(([id]) => id !== investigatedParameter && processObjective(parameterById.get(id)) === null) && <><h5>Propagated intermediate parameters</h5><table className="results-table"><thead><tr><th>Parameter</th><th>Original nominal value</th><th>Estimated change</th><th>Estimated current value</th><th>Admissible change range</th></tr></thead><tbody>
          {result.propagation.filter(([id]) => id !== investigatedParameter && processObjective(parameterById.get(id)) === null).map(([id, slope]) => { const option = parameterById.get(id); const reference = numericReference(option?.referenceValue); const delta = slope.nominal * result.inputChange; const a = slope.lower * result.inputChange, b = slope.upper * result.inputChange; return <tr key={id}><th title={fullLabel(id)}>{label(id)}</th><td>{formatResponse(reference, option?.referenceUnit)}</td><td>{formatResponse(delta, option?.referenceUnit)}</td><td>{formatResponse(reference === null ? null : reference + delta, option?.referenceUnit)}</td><td>{formatResponse(Math.min(a, b), option?.referenceUnit)} – {formatResponse(Math.max(a, b), option?.referenceUnit)}</td></tr>; })}
        </tbody></table></>}
      </div>}
      {analysisMode === "advanced" && <><h4>Robust comparison (Equation 13)</h4>
      <p>Enter a feasible candidate name and capture the current response model. Repeat that name for additional admissible input realizations. The comparison covers only captured realizations, not every possible real-world input.</p>
      <label>Candidate name <input value={candidateName} onChange={e => setCandidateName(e.target.value)} /></label>{" "}
      <button type="button" disabled={blocked} onClick={() => analyze(true)}>Capture candidate realization</button>
      {best && <p>Most robust of {candidates.length} captured candidate(s): <strong>{best.id}</strong> (worst P = {fmt(best.worstPerformance)})</p>}
      {candidates.length > 0 && <ResultsDownload sheets={() => candidateResultSheets(candidates)} filename="robust-candidate-comparison" label="Download candidate comparison (Excel)" />}
      {candidates.length > 0 && <button type="button" onClick={() => setCandidates([])}>Clear candidate comparison</button>}</>}
      <p>Scientific response inputs, captured influence points and candidate calculations are session-only. Nominal weights and their uncertainty are saved with the matrix draft and supported scenario snapshots.</p>
    </div>}
    {onScenarioStudyCapture && <p>Capturing a case also adds its R0-rebased point to the scenario comparison below, when the model and reference values are compatible.</p>}
    <JointParameterAnalysis relationships={liveRelationships} parameterById={liveParameters} models={models} onSensitivityChange={onSensitivityChange} open={jointOpen} setOpen={setJointOpen} commonReferenceActive={!!onScenarioStudyCapture} onLatestJointResult={onLatestJointResult} onCapture={points => captureCases(points, true)} />
    {(open || jointOpen || cases.length > 0 || referenceId || savedKpiReferenceName) && <ParameterChangeInfluenceMap cases={cases}
      savedKpiReferenceName={savedKpiReferenceName} analysedScenarioName={analysedScenarioName} localComparison={!!onScenarioStudyCapture} hidePlot={!!onScenarioStudyCapture} onUseSimulationCase={onUseSimulationCase}
      onRemove={id => setCases(previous => previous.filter(point => point.id !== id))}
      onClear={() => setCases([])} />}
  </section>;
}
