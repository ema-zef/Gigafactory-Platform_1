import { numericReference } from "./scientificWeights.js";

export function resolveParameterVariation(reference, input, mode) {
  const value = numericReference(input), baseline = numericReference(reference);
  if (value === null || baseline === null) throw new RangeError("Select a parameter and enter its new value or variation");
  let delta;
  if (mode === "value") delta = value - baseline;
  else if (mode === "percent") {
    if (baseline === 0) throw new RangeError("Percentage change is undefined for a zero reference; enter an absolute value or change");
    delta = baseline * value / 100;
  } else if (mode === "change") delta = value;
  else throw new RangeError("Select a variation type");
  if (!Number.isFinite(delta) || !Number.isFinite(baseline + delta)) throw new RangeError("Parameter variation must be finite");
  return { delta, current: baseline + delta };
}

export const variationTypeLabel = {
  value: "new absolute value",
  percent: "percentage change (%)",
  change: "absolute change (Δx)",
};

export function evaluateVariationBatch(text, columnCount, evaluate) {
  const points = [];
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    const values = line.split(",").map(value => value.trim());
    if (values.length !== columnCount || values.some(value => numericReference(value) === null)) {
      throw new RangeError(`Line ${index + 1}: enter ${columnCount === 1 ? "one number" : `${columnCount} comma-separated numbers`}.`);
    }
    try {
      points.push(evaluate(values));
    } catch (failure) {
      throw new RangeError(`Line ${index + 1}: ${failure.message}`);
    }
  }
  if (!points.length) throw new RangeError("Enter at least one case.");
  return points;
}

// An explicitly supplied effective sensitivity is the full chain-rule product
// dy_i/dx_i * dx_i/dx_j before the matrix's sign and weight. Treat it as a
// constant local slope; the two artificial factors below only pass its product
// into the existing solver. They are never presented as measured derivatives.
export function linearResponseTerm(sensitivity, delta) {
  const slope = numericReference(sensitivity);
  if (slope === null) throw new RangeError("Enter an effective sensitivity for every influencing relationship; enter 0 only for a known unchanged response");
  const y = slope * delta;
  if (!Number.isFinite(y)) throw new RangeError("Modelled response change must be finite");
  return { yReference: 0, y, dyDx: slope, dxDxj: 1 };
}
