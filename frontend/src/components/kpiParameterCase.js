import { numericReference } from "./scientificWeights.js";

export function kpiParameterChanges(parameterById, changes) {
  return changes.flatMap(([id, delta]) => {
    const option = parameterById.get(id);
    const reference = numericReference(option?.referenceValue);
    if (!option || reference === null || !Number.isFinite(delta) || delta === 0) return [];
    const [scope, recordOrBranch, fieldOrOccurrence] = JSON.parse(id);
    const value = reference + delta;
    if (scope === "equipment_occurrence") return [{ scope: "equipment", record_id: Number(option.equipmentId), field: option.parameterName, branch: recordOrBranch, occurrence_id: fieldOrOccurrence, value }];
    if (scope === "product_configuration" || scope === "production_configuration") {
      return [{ scope: scope === "product_configuration" ? "product" : "production", record_id: Number(recordOrBranch), field: fieldOrOccurrence, value }];
    }
    return [];
  });
}
