
import useParameterLabels from "./useParameterLabels.js";
import { parameterExportLabel } from "./parameterLabels.js";
import ParameterDependencyGrid from "./ParameterDependencyGrid.jsx";
import MatrixContributionWeights from "./MatrixContributionWeights.jsx";
import RouteSectionDisclosure from "./RouteSectionDisclosure.jsx";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import {
  getEligibleEquipmentParameters,
  getEligibleRecordParameters,
  getMatrixParameterValue,
  buildOccurrenceEquipmentParameters,
  groupCanonicalEquipmentParameters,
} from "./interdependencyMatrix.js";
import { initializeMatrixWeights, migrateUnambiguousMatrixRelationships, incomingGroups, matrixWeightsValid, MAX_INFLUENCES, setMatrixWeight, updateMatrixDependency } from "./matrixWeights.js";

const ParameterInfluenceMap = lazy(() => import("./ParameterInfluenceMap.jsx"));

const parseStoredManualDependencies = saved => {
  try {
    return initializeMatrixWeights(JSON.parse(saved));
  } catch (error) {
    console.warn("Could not restore manual dependencies:", error);
    return [];
  }
};

export default function InterdependencyMatrix({
    steps = [],
    productionRecord = null,
    productRecord = null,
    storage,
    routeId = null,
    isLoaded = false,
    initialRelationships = undefined,
    onRelationshipsChange = null
}) {

const productionParameters =
    getEligibleRecordParameters(productionRecord);

const productParameters =
    getEligibleRecordParameters(productRecord);

const manualDependenciesStorageKey = routeId
  ? `interdependencyMatrixManualDependencies:${routeId}`
  : "interdependencyMatrixManualDependencies";

const [manualDependencies, setManualDependencies] = useState(() => {
  if (initialRelationships !== undefined) {
    return initializeMatrixWeights(initialRelationships);
  }
  try {
    const saved = storage?.getItem(manualDependenciesStorageKey);
    if (saved != null) return parseStoredManualDependencies(saved);

    if (routeId && storage?.getItem("interdependencyMatrixLegacyMigrationRouteId") === null) {
      const legacyDependencies = parseStoredManualDependencies(
        storage.getItem("interdependencyMatrixManualDependencies")
      );

      try {
        storage.setItem(manualDependenciesStorageKey, JSON.stringify(legacyDependencies));
        storage.setItem("interdependencyMatrixLegacyMigrationRouteId", routeId);
      } catch (error) {
        console.warn("Could not migrate manual dependencies:", error);
      }
      return legacyDependencies;
    }
  } catch (error) {
    console.warn("Could not read manual dependency storage:", error);
  }
  return [];
});
const [dependencySource, setDependencySource] = useState("");
const [dependencyTarget, setDependencyTarget] = useState("");

useEffect(() => {
  if (!routeId || !isLoaded) return;

  try {
    storage?.setItem(
      manualDependenciesStorageKey,
      JSON.stringify(manualDependencies)
    );
  } catch (error) {
    console.warn("Could not save manual dependencies:", error);
  }
}, [
  manualDependencies,
  manualDependenciesStorageKey,
  routeId,
  isLoaded,
  storage
]);

useEffect(() => {
  if (!routeId || !isLoaded) return;

  onRelationshipsChange?.({
    routeId,
    relationships: manualDependencies
});
}, [manualDependencies, routeId, isLoaded, onRelationshipsChange]);

const occurrenceOptions = useMemo(() => buildOccurrenceEquipmentParameters(steps), [steps]);
useEffect(() => {
  setManualDependencies(previous => migrateUnambiguousMatrixRelationships(previous, occurrenceOptions));
}, [occurrenceOptions]);

const legacyIds = new Set(manualDependencies.flatMap(edge => [edge.source, edge.target]));
const legacyOptions = groupCanonicalEquipmentParameters(steps)
  .filter(option => legacyIds.has(option.value))
  .map(option => ({ ...option, legacy: true, label: `Legacy grouped / ${option.label}` }));
const rawDependencyParameterOptions = [
  ...occurrenceOptions,
  ...legacyOptions,

  ...(productionRecord
    ? productionParameters.map(parameter => ({
        value: JSON.stringify([
          "production_configuration",
          String(productionRecord.id),
          parameter.name
        ]),
        label: `Production / ${parameter.name}`,
      }))
    : []),

  ...(productRecord
    ? productParameters.map(parameter => ({
        value: JSON.stringify([
          "product_configuration",
          String(productRecord.row_id ?? productRecord.id),
          parameter.name
        ]),
        label: `Product / ${parameter.name}`,
      }))
    : []),
];

const { parameters: dependencyParameterOptions, status: parameterLabelStatus } = useParameterLabels(rawDependencyParameterOptions);

const availableIds = new Set(dependencyParameterOptions.map(option => option.value));
const unresolvedCount = manualDependencies.filter(relationship =>
  !availableIds.has(relationship.source) || !availableIds.has(relationship.target)
).length;

const editorOptions = [...dependencyParameterOptions, ...[...legacyIds]
  .filter(id => !availableIds.has(id))
  .map(id => ({ value: id, label: `Unavailable parameter / ${id}`, legacy: true }))];
const parameterById = new Map(editorOptions.map(option => [option.value, option]));
const incoming = incomingGroups(manualDependencies);
const targetRelationships = incoming.get(dependencyTarget) ?? [];
const weightsValid = matrixWeightsValid(manualDependencies);
const hasSelectedRelationship = targetRelationships.some(edge => edge.source === dependencySource);
const selectedSourceOption = parameterById.get(dependencySource);
const selectedTargetOption = parameterById.get(dependencyTarget);

const canDefineRelationship =
  dependencySource !== dependencyTarget &&
  availableIds.has(dependencySource) && availableIds.has(dependencyTarget) &&
  (hasSelectedRelationship || (!selectedSourceOption?.legacy && !selectedTargetOption?.legacy && targetRelationships.length < MAX_INFLUENCES));

const updateManualDependency = direction => {
  if (direction === null ? !hasSelectedRelationship : !canDefineRelationship) return;

  setManualDependencies(previous => updateMatrixDependency(previous, dependencySource, dependencyTarget, direction));
};

const [overrideEquipmentIds, setOverrideEquipmentIds] = useState(() => {
  try {
    const saved = storage?.getItem("interdependencyMatrixEquipmentIds");
    if (!saved) return {};

    const parsed = JSON.parse(saved);

    return parsed &&
      typeof parsed === "object" &&
      !Array.isArray(parsed)
      ? parsed
      : {};
  } catch (error) {
    console.warn("Could not restore matrix equipment IDs:", error);
    return {};
  }
});

  const [parameterOverrides, setParameterOverrides] = useState(() => {
  try {
    const saved = storage?.getItem("interdependencyMatrixOverrides");

    if (!saved) return {};

    const parsed = JSON.parse(saved);

    return parsed &&
      typeof parsed === "object" &&
      !Array.isArray(parsed)
      ? parsed
      : {};
  } catch (error) {
    console.warn("Could not restore matrix overrides:", error);
    return {};
  }
});

useEffect(() => {
  try {
    storage?.setItem(
      "interdependencyMatrixOverrides",
      JSON.stringify(parameterOverrides)
    );
  } catch (error) {
    console.warn("Could not save matrix overrides:", error);
  }
}, [parameterOverrides, storage]);

// Prune overrides only after the saved route has been restored.
if (isLoaded) {
  const currentEquipmentByStep = new Map(
    steps.map(step => [String(step.stepId), String(step.equipmentId)])
  );
  const matchingOverrides = Object.entries(parameterOverrides).filter(
    ([stepId]) =>
      currentEquipmentByStep.has(stepId) &&
      Object.hasOwn(overrideEquipmentIds, stepId) &&
      currentEquipmentByStep.get(stepId) === String(overrideEquipmentIds[stepId])
  );
  const remainingOverrides = Object.fromEntries(matchingOverrides);

  if (matchingOverrides.length !== Object.keys(parameterOverrides).length) {
    setParameterOverrides(remainingOverrides);
  }

  const matchingEquipmentIds = Object.entries(overrideEquipmentIds).filter(
    ([stepId]) => Object.keys(remainingOverrides[stepId] ?? {}).length > 0
  );

  if (matchingEquipmentIds.length !== Object.keys(overrideEquipmentIds).length) {
    setOverrideEquipmentIds(Object.fromEntries(matchingEquipmentIds));
  }
}

useEffect(() => {
  try {
    storage?.setItem(
      "interdependencyMatrixEquipmentIds",
      JSON.stringify(overrideEquipmentIds)
    );
  } catch (error) {
    console.warn("Could not save matrix equipment IDs:", error);
  }
}, [overrideEquipmentIds, storage]);

function resetParameterOverride(stepId, parameterName) {
  setParameterOverrides(previous => {
    if (!Object.prototype.hasOwnProperty.call(
      previous[stepId] ?? {},
      parameterName
    )) {
      return previous;
    }

    const next = { ...previous };
    const stepValues = { ...next[stepId] };

    delete stepValues[parameterName];

    if (Object.keys(stepValues).length === 0) {
      delete next[stepId];
    } else {
      next[stepId] = stepValues;
    }

    return next;
  });

  setOverrideEquipmentIds(previous => {
    const remainingParameters =
      parameterOverrides[stepId] ?? {};

    const remainingCount = Object.keys(
      remainingParameters
    ).filter(name => name !== parameterName).length;

    if (remainingCount > 0 || !(stepId in previous)) {
      return previous;
    }

    const next = { ...previous };
    delete next[stepId];
    return next;
  });
}

function updateParameterOverride(stepId, equipmentId, parameterName, value) {
  setOverrideEquipmentIds(previous => ({
    ...previous,
    [stepId]: String(equipmentId),
  }));

  setParameterOverrides(previous => ({
    ...previous,
    [stepId]: {
      ...(previous[stepId] ?? {}),
      [parameterName]: value,
    },
  }));
}

  return (
    <section
      className="chart-card interdependency-matrix"
      style={{ marginTop: 24, minWidth: 0 }}
    >
      <RouteSectionDisclosure title="Hybrid Interdependency Matrix" heading="h2">
      {parameterLabelStatus && <p role="status">{parameterLabelStatus}</p>}

      {unresolvedCount > 0 && <p role="status">
        {unresolvedCount} saved relationship(s) reference parameters that are unavailable
        or use older identifiers. They are preserved; check equipment and parameter eligibility.
      </p>}
      {legacyOptions.length > 0 && <p role="status">Legacy grouped relationships are retained. For independent process weights, replace ambiguous grouped links with the correct individual route occurrences.</p>}
      {!weightsValid && <p role="alert">Some saved targets exceed the five-influence limit or have invalid weights. Select those targets and remove excess relationships before saving.</p>}

      <ParameterDependencyGrid
        parameters={dependencyParameterOptions}
        relationships={manualDependencies}
      />

      <Suspense fallback={<p>Loading the Parameter Influence Map…</p>}>
        <ParameterInfluenceMap
          parameters={dependencyParameterOptions}
          relationships={manualDependencies}
        />
      </Suspense>

      <RouteSectionDisclosure title="Configured in-house manufacturing steps">
      <p>
        Configured in-house manufacturing steps across Cathode,
        Anode, and Assembly. Each route occurrence is shown separately.
      </p>

      {steps.length === 0 ? (
        <p>
          Select equipment for an in-house manufacturing step
          to populate the matrix.
        </p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table className="results-table">
            <thead>
              <tr>
                <th>Branch</th>
                <th>Position</th>
                <th>Process</th>
                <th>Equipment</th>
                <th>Step ID</th>
              </tr>
            </thead>

            <tbody>
              {steps.map(step => (
                <tr key={step.stepId}>
                  <td>{step.branch}</td>
                  <td>{step.position}</td>
                  <td>
                    {step.process ||
                      step.technologyName ||
                      step.processCategory ||
                      "Unnamed process"}
                  </td>

<td>
  <div>{step.equipmentRecord?.name || step.equipmentId}</div>
  <small>
    {getEligibleEquipmentParameters(step.equipmentRecord).length} eligible parameters
  </small>
  <details>
    <summary>View parameters</summary>
    {getEligibleEquipmentParameters(step.equipmentRecord).length === 0 ? (
      <p>No eligible equipment parameters available.</p>
    ) : (
      <ul>
        {getEligibleEquipmentParameters(step.equipmentRecord).map(parameter => (
          <li key={parameter.name}>
            <strong>{parameter.name}:</strong>{" "}

{typeof parameter.value === "number" && Number.isFinite(parameter.value) && (
  <input
    type="number"
    aria-label={`Matrix override for ${parameter.name}, step ${step.stepId}`}
    value={getMatrixParameterValue(step, parameter.name, parameterOverrides) ?? ""}
    onChange={event => {
      const raw = event.target.value;
      if (raw === "") {
        setParameterOverrides(previous => {
          const next = { ...previous };
          const stepValues = { ...(next[step.stepId] ?? {}) };
          delete stepValues[parameter.name];
          if (Object.keys(stepValues).length === 0) {
            delete next[step.stepId];
          } else {
            next[step.stepId] = stepValues;
          }
          return next;
        });
      } else {
        const numericValue = Number(raw);
        if (Number.isFinite(numericValue)) {
          updateParameterOverride(
  step.stepId,
  step.equipmentId,
  parameter.name,
  numericValue
);
        }
      }
    }}
    step="any"
    style={{ width: 110, marginLeft: 8, marginRight: 8 }}
  />
)}

{typeof parameter.value === "string" && (
  <input
    type="text"
    aria-label={`Matrix override for ${parameter.name}, step ${step.stepId}`}
    value={getMatrixParameterValue(step, parameter.name, parameterOverrides) ?? ""}
    onChange={event => {
      updateParameterOverride(
        step.stepId,
        step.equipmentId,
        parameter.name,
        event.target.value
      );
    }}
    style={{ width: 180, marginLeft: 8, marginRight: 8 }}
  />
)}

{Object.prototype.hasOwnProperty.call(
  parameterOverrides[step.stepId] ?? {},
  parameter.name
) && (
  <button
    type="button"
    onClick={() =>
      resetParameterOverride(step.stepId, parameter.name)
    }
    aria-label={`Reset ${parameter.name} for step ${step.stepId}`}
    style={{ marginLeft: 8, marginRight: 8 }}
  >
    Reset
  </button>
)}

{getMatrixParameterValue(step, parameter.name, parameterOverrides) == null
  ? "—"
  : typeof getMatrixParameterValue(step, parameter.name, parameterOverrides) === "object"
    ? JSON.stringify(getMatrixParameterValue(step, parameter.name, parameterOverrides))
    : String(getMatrixParameterValue(step, parameter.name, parameterOverrides))}

          </li>
        ))}
      </ul>
    )}
  </details>
</td>

                  <td>
                    <code>{step.stepId}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      </RouteSectionDisclosure>

<div
  className="interdependency-production-parameters"
  style={{ marginTop: 32 }}
>
  <h3>Production Configuration Parameters</h3>

  {!productionRecord ? (
    <p>Select a Plant to view its eligible parameters.</p>
  ) : (
    <>
      <p>
        {productionParameters.length} eligible production parameters
      </p>

      <details>
        <summary>View production parameters</summary>

        {productionParameters.length === 0 ? (
          <p>No eligible production parameters available.</p>
        ) : (
          <ul>
            {productionParameters.map(parameter => (
              <li key={parameter.name}>
                <strong>{parameter.name}:</strong>{" "}
                {parameter.value == null
                  ? "Not set"
                  : String(parameter.value)}
              </li>
            ))}
          </ul>
        )}
      </details>
    </>
  )}
</div>

<div
  className="interdependency-product-parameters"
  style={{ marginTop: 32 }}
>
  <h3>Product Configuration Parameters</h3>

  {!productRecord ? (
    <p>Select a Product to view its eligible parameters.</p>
  ) : (
    <>
      <p>
        {productParameters.length} eligible product parameters
      </p>

      <details>
        <summary>View product parameters</summary>

        {productParameters.length === 0 ? (
          <p>No eligible product parameters available.</p>
        ) : (
          <ul>
            {productParameters.map(parameter => (
              <li key={parameter.name}>
                <strong>{parameter.name}:</strong>{" "}
                {parameter.value == null
                  ? "Not set"
                  : String(parameter.value)}
              </li>
            ))}
          </ul>
        )}
      </details>
    </>
  )}
</div>

      <div
        className="interdependency-dependencies"
        style={{ marginTop: 32 }}
      >
        <h3>Directional Parameter Dependencies</h3>

        <p>
          Define relationships between parameters using a
          source-to-target direction. Manual relationships and
          formula-derived relationships will be identified separately.
        </p>

<div style={{ marginBottom: 16 }}>
  <label htmlFor="dependency-source">
    Source Parameter
  </label>

  <div
    id="dependency-source"
    role="group"
    aria-label="Source Parameter"
    style={{
      maxHeight: 220,
      overflowY: "auto",
      border: "1px solid #999",
      borderRadius: 4,
      marginTop: 6,
      padding: 6,
      backgroundColor: "#ffffff",
      color: "#222222",
    }}
  >
    {editorOptions.map(option => (
      <label
        key={option.value}
        style={{
          display: "block",
          padding: "5px 8px",
          cursor: "pointer",
          color: "#222222",
        }}
      >
        <input
          type="radio"
          name="dependency-source"
          value={option.value}
          checked={dependencySource === option.value}
          onChange={() => setDependencySource(option.value)}
        />
        {" "}{parameterExportLabel(option)}
      </label>
    ))}
  </div>
</div>

<div style={{ marginBottom: 16 }}>
  <div id="dependency-target-label">
    Target Parameter
  </div>

  <div
    role="group"
    aria-labelledby="dependency-target-label"
    style={{
      maxHeight: 220,
      overflowY: "auto",
      border: "1px solid #999",
      borderRadius: 4,
      marginTop: 6,
      padding: 6,
      backgroundColor: "#ffffff",
      color: "#222222",
    }}
  >
    {editorOptions.map(option => (
      <label
        key={option.value}
        style={{
          display: "block",
          padding: "5px 8px",
          cursor: "pointer",
          color: "#222222",
        }}
      >
        <input
          type="radio"
          name="dependency-target"
          value={option.value}
          checked={dependencyTarget === option.value}
          onChange={() => setDependencyTarget(option.value)}
        />
        {" "}{parameterExportLabel(option)}
      </label>
    ))}
  </div>
</div>
<div style={{ marginBottom: 16 }}>
  <p>
    Select a Source Parameter and a Target Parameter,
    then define their directional relationship.
  </p>
  {!hasSelectedRelationship && targetRelationships.length >= MAX_INFLUENCES && <p role="status">This target already has five influencing parameters. Remove one before adding another.</p>}

  <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
    <button
      type="button"
      disabled={!canDefineRelationship}
      onClick={() => updateManualDependency("increase")}
    >
      ↑ Increase
    </button>

    <button
      type="button"
      disabled={!canDefineRelationship}
      onClick={() => updateManualDependency("decrease")}
    >
      ↓ Decrease
    </button>

    <button
      type="button"
      disabled={!hasSelectedRelationship}
      onClick={() => updateManualDependency(null)}
    >
      – Undefined
    </button>
  </div>
</div>
<MatrixContributionWeights targetOption={selectedTargetOption} relationships={targetRelationships} parameterById={parameterById}
  onWeightChange={(source, target, units) => setManualDependencies(previous => setMatrixWeight(previous, source, target, units))}
  onRemove={(source, target) => setManualDependencies(previous => updateMatrixDependency(previous, source, target, null))} />
      </div>
      </RouteSectionDisclosure>
    </section>
  );
}
