import { numericReference } from "./scientificWeights.js";

export const sensitivityCategories = Object.freeze({ weak: 0.25, moderate: 0.50, strong: 1.00 });
export const isSensitivityCategory = value => typeof value === "string" && Object.hasOwn(sensitivityCategories, value);
export const sensitivityLabel = category => isSensitivityCategory(category) ? `${category[0].toUpperCase()}${category.slice(1)}` : "Not assigned";

// Dimensionless elasticity model: ΔY/Y0 = s α β Δx/x0.
// Return the unsigned local slope; the propagation solver applies sign and α.
// Positive configured reference scales are required. No empirical coefficient
// or conversion for a zero/negative reference is inferred here.
export function categoryLocalSlope(category, sourceReference, targetReference) {
  if (!isSensitivityCategory(category)) throw new RangeError("Assign Weak, Moderate or Strong sensitivity in Contribution Weights first");
  const source = numericReference(sourceReference), target = numericReference(targetReference);
  if (source === null || source <= 0 || target === null || target <= 0) throw new RangeError("Qualitative sensitivity requires positive numeric source and target reference values; use an explicitly calibrated Advanced Scientific model otherwise");
  const slope = sensitivityCategories[category] * target / source;
  if (!Number.isFinite(slope)) throw new RangeError("The derived local sensitivity is not finite");
  return slope;
}
