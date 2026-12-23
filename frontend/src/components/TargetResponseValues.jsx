import { calculateTargetResponse, numericReference } from "./scientificWeights.js";

export const responseValueFields = [["yReference", "Baseline individual response yᵢ(xᵢ,₀)"], ["y", "Current nominal response yᵢ(xᵢ)"], ["yLower", "Current response minimum (optional)"], ["yUpper", "Current response maximum (optional)"]];

export function formatResponse(value, unit = "") {
  return value == null ? "Not available" : `${Number(value.toPrecision(10))}${unit ? ` ${unit}` : ""}`;
}

export default function TargetResponseValues({ targetOption, edges, terms = {} }) {
  const reference = numericReference(targetOption?.referenceValue);
  const unit = targetOption?.referenceUnit ?? "";
  let calculated = null;
  let reason = "Define incoming influences to calculate a calibrated response.";
  if (edges.length && !targetOption?.legacy) {
    try { calculated = calculateTargetResponse(edges, edges.map(edge => terms[edge.source] ?? {}), reference); }
    catch (error) { reason = error.message; }
  }
  return <div aria-label="Target response values" style={{ margin: "12px 0" }}>
    <dl style={{ display: "grid", gridTemplateColumns: "minmax(160px, 1fr) 2fr", gap: "6px 12px" }}>
      <dt>Reference nominal value (original configuration)</dt><dd style={{ margin: 0 }}>{formatResponse(reference, unit)}</dd>
      <dt>Calculated nominal value (Equation 1)</dt><dd style={{ margin: 0 }}>{calculated ? formatResponse(calculated.nominal, unit) : "Not calculated"}</dd>
      <dt>Nominal change from reference (ΔY)</dt><dd style={{ margin: 0 }}>{calculated ? formatResponse(calculated.change, unit) : "Not calculated"}</dd>
      <dt>Uncertain response value (admissible range)</dt><dd style={{ margin: 0 }}>{calculated ? `${formatResponse(calculated.lower, unit)} – ${formatResponse(calculated.upper, unit)}` : "Not calculated"}</dd>
    </dl>
    {targetOption?.referenceOverridden && <p>Reference uses this route's configured matrix value. Original equipment record: {formatResponse(numericReference(targetOption.originalReferenceValue), unit)}.</p>}
    <p>{calculated ? (!calculated.hasResponseInputs ? "Reference operating condition: no individual response changes have been entered. All contributions to change are zero, regardless of the star ratings." : calculated.hasInputUncertainty ? "Range includes the entered individual response intervals and normalized contribution-weight uncertainty." : "Range includes normalized contribution-weight uncertainty only. Enter current response bounds to include modelled input uncertainty.") : reason}</p>
    <p>The original configuration is read-only here. Calculated values are analytical results and are not written to equipment, product or production records.</p>
  </div>;
}
