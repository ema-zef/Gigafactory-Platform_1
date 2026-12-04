import { parameterExportLabel } from "./parameterLabels.js";
import { MAX_INFLUENCES, starRating, weightUnits } from "./matrixWeights.js";

export default function MatrixContributionWeights({ targetOption, relationships, parameterById, onWeightChange, onRemove }) {
  const total = relationships.reduce((sum, edge) => sum + (edge.weight ? weightUnits(edge.weight) : 0), 0);
  const groupHasLegacy = targetOption?.legacy || relationships.some(edge => !parameterById.has(edge.source) || parameterById.get(edge.source).legacy);
  const adjustable = relationships.length <= MAX_INFLUENCES && !groupHasLegacy;
  const min = relationships.length === 1 ? 10 : 1;
  const max = 10 - (relationships.length - 1);

  return <div className="matrix-contribution-weights" style={{ marginTop: 24 }}>
    <h3>Contribution weights</h3>
    <p>Choose the star rating for each incoming influence. Half a star is 10%; active influences are automatically rebalanced to 100%. Direction is independent of contribution.</p>
    {!targetOption ? <p>Select a target parameter to assign contribution ratings.</p> : <>
      <h4>{parameterExportLabel(targetOption)}</h4>
      {relationships.length === 0 ? <p>No incoming influences. Define a directional relationship to begin.</p> : <>
        {groupHasLegacy && <p role="status">Replace any legacy grouped or unavailable influence in this group before editing its ratings.</p>}
        <div style={{ overflowX: "auto" }}>
          <table className="results-table">
            <thead><tr><th>Influencing parameter</th><th>Direction</th><th>Star rating</th><th>Contribution</th><th>Action</th></tr></thead>
            <tbody>{relationships.map(edge => {
              const source = parameterById.get(edge.source);
              const sourceName = source ? parameterExportLabel(source) : edge.source;
              return <tr key={edge.source}>
                <td>{sourceName}</td>
                <td>{edge.direction === "increase" ? "↑ Increase" : "↓ Decrease"}</td>
                <td>{adjustable ? <select aria-label={`Contribution rating for ${sourceName} to ${parameterExportLabel(targetOption)}`} value={weightUnits(edge.weight)}
                  disabled={min === max} onChange={event => onWeightChange(edge.source, edge.target, Number(event.target.value))}>
                  {Array.from({ length: max - min + 1 }, (_, index) => min + index).map(units => <option key={units} value={units}>{`${starRating(units)} (${units * 10}%)`}</option>)}
                </select> : edge.weight ? starRating(weightUnits(edge.weight)) : "—"}</td>
                <td>{edge.weight ? `${weightUnits(edge.weight) * 10}%` : "—"}</td>
                <td><button type="button" aria-label={`Remove contribution from ${sourceName}`} onClick={() => onRemove(edge.source, edge.target)}>Remove</button></td>
              </tr>;
            })}</tbody>
            <tfoot><tr><th colSpan={3}>Total contribution</th><td colSpan={2}><strong aria-live="polite">{`${(total / 10).toFixed(2)} (${total * 10}%)`}</strong></td></tr></tfoot>
          </table>
        </div>
        <p>{relationships.length} of {MAX_INFLUENCES} influencing parameters. Ratings that would leave another active influence below 10% are unavailable.</p>
      </>}
    </>}
  </div>;
}
