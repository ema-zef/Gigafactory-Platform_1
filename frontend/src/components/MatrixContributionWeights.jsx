import { directionalParameterName, parameterExportLabel } from "./parameterLabels.js";
import { MAX_INFLUENCES, starRating, weightUnits } from "./matrixWeights.js";
import { weightBounds } from "./scientificWeights.js";
import TargetResponseValues, { responseValueFields } from "./TargetResponseValues.jsx";
import { sensitivityCategories, sensitivityLabel } from "./relationshipSensitivity.js";

export default function MatrixContributionWeights({ targetOption, relationships, parameterById, responseTerms, onResponseTermChange, onWeightChange, onUncertaintyChange, onSensitivityChange, onRemove, readOnly = false, responseReady = true }) {
  const total = relationships.reduce((sum, edge) => sum + (edge.weight ? weightUnits(edge.weight) : 0), 0);
  const groupHasLegacy = targetOption?.legacy || relationships.some(edge => !parameterById.has(edge.source) || parameterById.get(edge.source).legacy);
  const adjustable = relationships.length <= MAX_INFLUENCES && !groupHasLegacy && !readOnly;
  const min = relationships.length === 1 ? 10 : 1;
  const max = 10 - (relationships.length - 1);
  let bounds = [];
  if (adjustable && total === 10 && relationships.length) {
    try { bounds = weightBounds(relationships); } catch { /* Invalid legacy group. */ }
  }

  return <div className="matrix-contribution-weights" style={{ marginTop: 24 }}>
    <h3>Contribution weights</h3>
    <p>Choose nominal contribution weights using stars. Half a star is 10%; active influences are automatically rebalanced to 100%. Direction is independent of contribution.</p>
    <p>Scientific weight uncertainty is a relative ± percentage of each nominal weight (0% means fixed). The feasible range accounts for all incoming weights remaining positive and summing to one (Equation 2).</p>
    <p>Assign a sensitivity category once per relationship: Weak (0.25), Moderate (0.50), or Strong (1.00). These dimensionless coefficients describe the assumed relative response before applying its star weight and direction.</p>
    {!targetOption ? <p>Select a target parameter to assign contribution ratings.</p> : <>
      <h4 title={parameterExportLabel(targetOption)}>{directionalParameterName(targetOption)}</h4>
      {!readOnly && responseReady && <TargetResponseValues targetOption={targetOption} edges={relationships} terms={responseTerms} />}
      {!readOnly && !responseReady && <p role="status">A numeric value is required for the selected target and every influencing source before calculating scientific responses. Direction, weights and sensitivity categories can still be defined.</p>}
      {relationships.length === 0 ? <p>No incoming influences. Define a directional relationship to begin.</p> : <>
        {groupHasLegacy && <p role="status">Replace any legacy grouped or unavailable influence in this group before editing its ratings.</p>}
        <div style={{ overflowX: "auto" }}>
          <table className="results-table">
            <thead><tr><th>Influencing parameter</th><th>Direction</th><th>Star rating</th><th>Contribution</th><th>Relative uncertainty (%)</th><th>Feasible contribution</th><th>Sensitivity</th><th>Action</th></tr></thead>
            <tbody>{relationships.map((edge, index) => {
              const source = parameterById.get(edge.source);
              const sourceName = source ? parameterExportLabel(source) : edge.source;
              return <tr key={edge.source}>
                <td title={sourceName}>{source ? directionalParameterName(source) : edge.source}</td>
                <td>{edge.direction === "increase" ? "↑ Increase" : "↓ Decrease"}</td>
                <td>{adjustable ? <select aria-label={`Contribution rating for ${sourceName} to ${parameterExportLabel(targetOption)}`} value={weightUnits(edge.weight)}
                  disabled={min === max} onChange={event => onWeightChange(edge.source, edge.target, Number(event.target.value))}>
                  {Array.from({ length: max - min + 1 }, (_, index) => min + index).map(units => <option key={units} value={units}>{`${starRating(units)} (${units * 10}%)`}</option>)}
                </select> : edge.weight ? starRating(weightUnits(edge.weight)) : "—"}</td>
                <td>{edge.weight ? `${weightUnits(edge.weight) * 10}%` : "—"}</td>
                <td>{adjustable && onUncertaintyChange ? <input type="number" min="0" max="99" step="1" aria-label={`Relative uncertainty for ${sourceName} to ${parameterExportLabel(targetOption)}`} value={edge.weight_uncertainty ?? 0} onChange={event => onUncertaintyChange(edge.source, edge.target, Number(event.target.value))} /> : `${edge.weight_uncertainty ?? 0}%`}</td>
                <td>{bounds[index] ? `${(bounds[index].lower * 100).toFixed(2)}–${(bounds[index].upper * 100).toFixed(2)}%` : "—"}</td>
                <td>{adjustable && onSensitivityChange ? <select aria-label={`Sensitivity for ${sourceName} to ${parameterExportLabel(targetOption)}`} value={edge.sensitivity_category ?? ""} onChange={event => onSensitivityChange(edge.source, edge.target, event.target.value)}><option value="">Not assigned</option>{Object.entries(sensitivityCategories).map(([category, coefficient]) => <option key={category} value={category}>{sensitivityLabel(category)} ({coefficient.toFixed(2)})</option>)}</select> : sensitivityLabel(edge.sensitivity_category)}</td>
                <td><button type="button" disabled={readOnly} aria-label={`Remove contribution from ${sourceName}`} onClick={() => onRemove(edge.source, edge.target)}>Remove</button></td>
              </tr>;
            })}</tbody>
            <tfoot><tr><th colSpan={3}>Total contribution</th><td colSpan={5}><strong aria-live="polite">{`${(total / 10).toFixed(2)} (${total * 10}%)`}</strong></td></tr></tfoot>
          </table>
        </div>
        {readOnly ? <p>Stored shares of visible influences. Resolve the unavailable source before editing or calculating.</p> : <p>{relationships.length} of {MAX_INFLUENCES} influencing parameters. Ratings that would leave another active influence below 10% are unavailable.</p>}
        {adjustable && responseReady && onResponseTermChange && <details><summary>Advanced Scientific Settings — individual responses</summary><div style={{ overflowX: "auto" }}>
          <h4>Reference-calibrated individual response functions (Equation 1)</h4>
          <p>Enter baseline and current individual responses in the target variable's units. The signed, weighted differences are added to the original target reference (not used to split it). Leave an entire row empty for an unchanged input. Optionally enter both minimum and maximum current responses. The direction above applies the sign; do not apply it again. Response inputs are session-only.</p>
          <table className="results-table"><thead><tr><th>Influencing parameter</th>{responseValueFields.map(([key, title]) => <th key={key}>{title}</th>)}</tr></thead><tbody>
            {relationships.map(edge => <tr key={edge.source}><th title={parameterExportLabel(parameterById.get(edge.source))}>{directionalParameterName(parameterById.get(edge.source))}</th>{responseValueFields.map(([key, title]) => <td key={key}><input type="number" step="any" aria-label={`${title} for ${parameterExportLabel(parameterById.get(edge.source))} to ${parameterExportLabel(targetOption)}`} value={responseTerms?.[edge.source]?.[key] ?? ""} onChange={event => onResponseTermChange(edge.source, edge.target, key, event.target.value)} /></td>)}</tr>)}
          </tbody></table>
        </div></details>}
      </>}
    </>}
  </div>;
}
