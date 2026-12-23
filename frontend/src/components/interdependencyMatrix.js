
/**
 * Build matrix rows from the original manufacturing routes.
 *
 * Preserves step identity, branch, and original position.
 * Does not modify the source route arrays.
 */

export function buildInterdependencySteps(routes, equipmentRecords = []) {
  const equipmentById = new Map(
    (Array.isArray(equipmentRecords) ? equipmentRecords : [])
      .filter(record => record?.id != null)
      .map(record => [String(record.id), record])
  );

  const branches = [
    ["cathode", routes?.cathode],
    ["anode", routes?.anode],
    ["assembly", routes?.assembly],
  ];

  return branches.flatMap(([branch, steps]) =>
    (Array.isArray(steps) ? steps : []).flatMap((step, index) => {
      if (step?.id == null || (step.execution_mode ?? "in_house") !== "in_house") {
        return [];
      }

      if (step.equipment_id == null || step.equipment_id === "") {
        return [];
      }

      return [{
        stepId: step.id,
        occurrenceId: step.matrix_occurrence_id || step.id,
        branch,
        originalIndex: index,
        position: index + 1,
        equipmentId: step.equipment_id,
        equipmentRecord: equipmentById.get(String(step.equipment_id)) ?? null,
        technologyId: step.technology_id ?? null,
        technologyName: step.technology_name ?? "",
        process: step.process || equipmentById.get(String(step.equipment_id))?.process || "",
        processCategory: step.process_category ?? "",
      }];
    })
  );


}

export const MATRIX_EXCLUDED_FIELDS = new Set([
  "id",
  "row_id",
  "seq",
  "owner_id",
  "created_at",
  "updated_at",
  "is_sota",
  "read_only",
  "sota_line_type",
  "interdependency_parameters",
  "productcode",
  "code",
  "submitted_by",
  "submitted_on",
  "plantcode",
    "created_by",
  "date_created",
  "technology_code",
  "technology_name",
  "plant_code",
  "process",
  "process_category",
]);

export function getEligibleEquipmentParameters(equipmentRecord) {
  if (!equipmentRecord || typeof equipmentRecord !== "object" || Array.isArray(equipmentRecord)) {
    return [];
  }

  const flags = equipmentRecord.interdependency_parameters;
  const eligibility =
    flags && typeof flags === "object" && !Array.isArray(flags)
      ? flags
      : {};

  return Object.entries(equipmentRecord)
    .filter(([name]) => !MATRIX_EXCLUDED_FIELDS.has(name))
    .filter(([name]) => eligibility[name] === true)
    .map(([name, value]) => ({
      name,
      value,
    }));
}


export function getMatrixParameterValue(step, parameterName, overrides = {}) {
  const stepOverrides = overrides[step.stepId] ?? {};

  if (Object.prototype.hasOwnProperty.call(stepOverrides, parameterName)) {
    return stepOverrides[parameterName];
  }

  return step.equipmentRecord?.[parameterName] ?? null;
}

export function getEligibleRecordParameters(record) {
    if (!record || typeof record !== "object" || Array.isArray(record)) {
        return [];
    }

    const flags = record.interdependency_parameters;

    const eligibility =
        flags &&
        typeof flags === "object" &&
        !Array.isArray(flags)
            ? flags
            : {};

    return Object.entries(record)
        .filter(([name]) => !MATRIX_EXCLUDED_FIELDS.has(name))
        .filter(([name]) => eligibility[name] === true)
        .map(([name, value]) => ({ name, value }));
}

export function canonicalMatrixParameterName(process, parameterName) {
  const normalize = value =>
    String(value ?? "")
      .trim()
      .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
      .split(/[^A-Za-z0-9]+/)
      .filter(Boolean)
      .map(word =>
        word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
      )
      .join("_");

  const processPart = normalize(process);
  const parameterPart = normalize(parameterName);

  if (!processPart || !parameterPart) {
    return null;
  }

  return `${processPart}_${parameterPart}`;
}

// Inspect all configured route fields, including excluded ones, to distinguish
// a missing legacy group from an unresolved match on an eligible occurrence.
export function routeEquipmentGroupNames(steps) {
  if (!Array.isArray(steps) || steps.some(step => !step?.equipmentRecord ||
      typeof step.equipmentRecord !== "object" || Array.isArray(step.equipmentRecord) ||
      !String(step.process ?? "").trim())) return null;
  return [...new Set(steps.flatMap(step => Object.keys(step.equipmentRecord)
    .filter(field => !MATRIX_EXCLUDED_FIELDS.has(field))
    .map(field => canonicalMatrixParameterName(step.process, field))
    .filter(Boolean)))].sort();
}

export function groupCanonicalEquipmentParameters(steps = []) {
  const groups = new Map();

  for (const step of steps) {
    for (const parameter of getEligibleEquipmentParameters(
      step.equipmentRecord
    )) {
      const name = canonicalMatrixParameterName(
        step.process,
        parameter.name
      );

      if (!name) continue;

      if (!groups.has(name)) {
        groups.set(name, {
          name,
          value: JSON.stringify(["equipment", name]),
          label: name,
          sources: [],
        });
      }

      groups.get(name).sources.push({
        branch: step.branch,
        stepId: step.stepId,
        position: step.position,
        equipmentId: step.equipmentId,
        process: step.process,
        parameterName: parameter.name,
      });
    }
  }

return [...groups.values()];

}

// Electrode equivalence ignores the side and a trailing machine number, not
// the parameter field or internal process-stage names (e.g. Coating vs Drying).
export function electrodeProcessKey(process) {
  return String(process ?? "").trim().replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase().split(/[^a-z0-9]+/)
    .filter(token => token && !/^(?:cathode|cath|anode|ano)$/.test(token))
    .join("_").replace(/_\d+$/, "");
}

// Count ALL in-house route occurrences before filtering parameters. This keeps
// the electrode pairing stable if a repeated machine has no eligible or numeric
// fields. Repeated equivalent processes require equal counts and clear order.
function electrodeProcessSlots(steps) {
  const groups = new Map(), slots = new Map();
  for (const step of steps) {
    if (!["cathode", "anode"].includes(step.branch)) continue;
    const process = electrodeProcessKey(step.process);
    if (!process) continue;
    const key = JSON.stringify([step.branch, process]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(step);
  }
  for (const group of groups.values()) {
    const ordered = [...group].sort((a, b) => Number(a.position) - Number(b.position));
    const validOrder = group.length === 1 || (
      ordered.every(step => Number.isInteger(Number(step.position)) && Number(step.position) > 0) &&
      new Set(ordered.map(step => Number(step.position))).size === group.length);
    ordered.forEach((step, index) => {
      slots.set(step, { process: electrodeProcessKey(step.process), count: group.length, index: validOrder ? index : null });
    });
  }
  return slots;
}

// Occurrence identity is distinct from the shared parameter-label identity.
// Use the saved step UUID, not position or equipment ID, so moving a step or
// repeating identical equipment does not move weights between processes.
export function buildOccurrenceEquipmentParameters(steps = [], parameterSelector = getEligibleEquipmentParameters) {
  const slots = electrodeProcessSlots(steps);
  return steps.flatMap(step => parameterSelector(step.equipmentRecord).flatMap(parameter => {
    const name = canonicalMatrixParameterName(step.process, parameter.name);
    const occurrenceId = step.occurrenceId ?? step.stepId;
    if (!name || !step.branch || occurrenceId == null) return [];
    const branch = String(step.branch);
    const position = step.position ?? "?";
    return [{
      name,
      value: JSON.stringify(["equipment_occurrence", branch, String(occurrenceId), name]),
      labelIdentifier: JSON.stringify(["equipment", name]),
      parameterName: parameter.name,
      process: step.process,
      electrodeProcessSlot: slots.get(step),
      stepId: step.stepId,
      equipmentId: step.equipmentId,
      referenceValue: parameter.value,
      occurrenceLabel: `${branch.charAt(0).toUpperCase() + branch.slice(1)} ${position}`,
      label: `${branch.charAt(0).toUpperCase() + branch.slice(1)} ${position} / ${name}`,
    }];
  }));
}

// Route-specific overrides are the effective reference for this analysis.
// Keep the original configured value alongside it, and reject stale overrides
// from an equipment occurrence that has since been replaced.
export function resolveMatrixReferenceOption(option, overrides, overrideEquipmentIds) {
  if (option.stepId == null || option.equipmentId == null) return option;
  const id = String(option.stepId);
  if (String(overrideEquipmentIds[id]) !== String(option.equipmentId) || !Object.hasOwn(overrides[id] ?? {}, option.parameterName)) return option;
  return { ...option, originalReferenceValue: option.referenceValue, referenceValue: overrides[id][option.parameterName], referenceOverridden: true };
}
// JSON tuple whitespace must not change parameter identity after serialization.
function normalizeParameterIdentifier(value) {
  if (typeof value !== "string") return "";
  const identifier = value.trim();
  try {
    const tuple = JSON.parse(identifier);
    if (Array.isArray(tuple) && tuple.every(part => typeof part === "string")) {
      return JSON.stringify(tuple);
    }
  } catch { /* Plain legacy identifiers remain intact for diagnosis. */ }
  return identifier;
}

export const currentMatrixParameters = parameters => parameters.filter(parameter => !parameter.legacy);

export function normalizeMatrixRelationships(relationships) {
  if (!Array.isArray(relationships)) return [];

  const seen = new Set();
  const normalized = [];
  for (const relationship of relationships) {
    const source = normalizeParameterIdentifier(relationship?.source);
    const target = normalizeParameterIdentifier(relationship?.target);
    const direction = relationship?.direction;
    if (!source || !target || source === target || !["increase", "decrease"].includes(direction)) {
      continue;
    }

    const pair = JSON.stringify([source, target]);
    if (seen.has(pair)) continue;

    seen.add(pair);
    const weight = relationship?.weight;
    const units = Math.round(weight * 10);
    const validWeight = typeof weight === "number" && units >= 1 && units <= 10 && Math.abs(weight * 10 - units) < 1e-8;
    const uncertainty = relationship?.weight_uncertainty;
    const validUncertainty = Number.isInteger(uncertainty) && uncertainty >= 0 && uncertainty <= 99;
    const category = relationship?.sensitivity_category;
    const validCategory = ["weak", "moderate", "strong"].includes(category);
    normalized.push({ source, target, direction, ...(validWeight ? { weight: units / 10, ...(validUncertainty && uncertainty > 0 ? { weight_uncertainty: uncertainty } : {}), ...(validCategory ? { sensitivity_category: category } : {}) } : {}) });
  }
  return normalized;
}
