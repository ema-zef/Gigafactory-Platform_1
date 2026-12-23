
import useParameterLabels from "./useParameterLabels.js";
import { directionalParameterName, parameterExportLabel } from "./parameterLabels.js";
import ParameterDependencyGrid from "./ParameterDependencyGrid.jsx";
import MatrixContributionWeights from "./MatrixContributionWeights.jsx";
import ScientificWeightAnalysis from "./ScientificWeightAnalysis.jsx";
import RouteSectionDisclosure from "./RouteSectionDisclosure.jsx";
import { equipmentUnits } from "./equipmentUnits.js";
import { productUnits } from "./productUnits.js";
import { productionUnits } from "./productionUnits.js";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import {
  getEligibleEquipmentParameters,
  getEligibleRecordParameters,
  getMatrixParameterValue,
  buildOccurrenceEquipmentParameters,
  routeEquipmentGroupNames,
  resolveMatrixReferenceOption,
} from "./interdependencyMatrix.js";
import { initializeMatrixWeights, incomingGroups, MAX_INFLUENCES, setMatrixWeight, setMatrixWeightUncertainty, setMatrixSensitivity, restoreMissingSensitivityCategories, updateMatrixDependency } from "./matrixWeights.js";
import { matrixWeightIssues, issueTotalLabel, validationParameterLabel } from "./matrixWeightValidation.js";

import { currentAnalysisScope } from "./currentAnalysisScope.js";
import { relationshipAuthoringScope, hasNumericParameterValue, productParameterAvailability } from "./relationshipAuthoringScope.js";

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
    onRelationshipsChange = null,
    onUseSimulationCase = null,
    referenceId = null,
    savedKpiReferenceName = null,
    analysedScenarioName = null,
    studySnapshotKey = null,
    onScientificSnapshotChange = null,
    onScenarioStudyCapture = null,
    onLatestJointResult = null,
    jointContextKey = null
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
    try { return restoreMissingSensitivityCategories(initialRelationships, JSON.parse(storage?.getItem(manualDependenciesStorageKey) ?? "[]")); }
    catch { return initializeMatrixWeights(initialRelationships); }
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
const [scientificModels, setScientificModels] = useState({});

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
const rawDependencyParameterOptions = [
  ...occurrenceOptions.map(option => ({ ...option, referenceUnit: equipmentUnits[option.parameterName] ?? "" })),

  ...(productionRecord
    ? productionParameters.map(parameter => ({
        value: JSON.stringify([
          "production_configuration",
          String(productionRecord.id),
          parameter.name
        ]),
        label: `Production / ${parameter.name}`,
        referenceValue: parameter.value,
        referenceUnit: productionUnits[parameter.name] ?? "",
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
        referenceValue: parameter.value,
        referenceUnit: productUnits[parameter.name] ?? "",
      }))
    : []),
];

const { parameters: dependencyParameterOptions, status: parameterLabelStatus } = useParameterLabels(rawDependencyParameterOptions);

const parameterById = new Map(dependencyParameterOptions.map(option => [option.value, option]));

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

  const resolvedParameters = new Map([...parameterById].map(([id, option]) => [id, resolveMatrixReferenceOption(option, parameterOverrides, overrideEquipmentIds)]));
  const reviewScope = currentAnalysisScope(manualDependencies, resolvedParameters, {requireNumeric:true});
  const currentScope = reviewScope;
  const authoring = relationshipAuthoringScope(manualDependencies, resolvedParameters);
  const editorOptions = authoring.options;
  const analysisOptions = [...reviewScope.eligible.values()];
  const visibleRelationships = reviewScope.storedActive;
  const authoringIncoming = incomingGroups(authoring.visible);
  const targetRelationships = authoringIncoming.get(dependencyTarget) ?? [];
  const authoringBlocked = authoring.blockedTargets.has(dependencyTarget);
  const selectedSourceOption = authoring.available.get(dependencySource);
  const selectedTargetOption = authoring.available.get(dependencyTarget);
  const hasSelectedRelationship = !authoringBlocked && targetRelationships.some(edge => edge.source === dependencySource);
  const weightIssues = matrixWeightIssues(authoring.visible.filter(edge => !authoring.blockedTargets.has(edge.target)));
  const responseReady = !!selectedTargetOption && hasNumericParameterValue(selectedTargetOption) &&
    targetRelationships.every(edge => hasNumericParameterValue(authoring.available.get(edge.source)));

  const canDefineRelationship = dependencySource !== dependencyTarget &&
    !!selectedSourceOption && !!selectedTargetOption && !authoringBlocked &&
    (hasSelectedRelationship || targetRelationships.length < MAX_INFLUENCES);

  // The numeric review protects scientific calculations; the authoring
  // review additionally protects groups whose selected target is not numeric.
  const sourceReview = [...new Map([...reviewScope.unresolvedSources, ...authoring.unresolvedSources]
    .map(edge => [JSON.stringify([edge.source,edge.target]),edge])).values()];
  function removeDraftRelationship(source, target) {
    if (sourceReview.some(edge => edge.source === source && edge.target === target) &&
        !window.confirm("Remove this required source relationship from the current matrix draft? Remaining stored contribution ratings will be rebalanced using the existing star-weight rules. Saved scenarios and R0 are not modified.")) return;
    setManualDependencies(previous => updateMatrixDependency(previous, source, target, null));
  }

  function updateManualDependency(direction) {
    if (direction === null) {
      if (hasSelectedRelationship) removeDraftRelationship(dependencySource,dependencyTarget);
      return;
    }
    if (!canDefineRelationship) return;
    setManualDependencies(previous => updateMatrixDependency(previous, dependencySource, dependencyTarget, direction));
  }

  function removeMissingInfluence(edge) {
    if (!sourceReview.some(item => item.source === edge.source && item.target === edge.target)) return;
    removeDraftRelationship(edge.source,edge.target);
  }

  const scientificSnapshotKey = JSON.stringify({
    unresolvedSourceCount: reviewScope.unresolvedSources.length,
    routeId, snapshotKey: studySnapshotKey,
    selection: {
      productRecordId: productRecord?.row_id ?? productRecord?.id ?? null,
      productionRecordId: productionRecord?.id ?? null,
      equipmentOccurrences: steps.map(step => [String(step.branch), String(step.occurrenceId ?? step.stepId)]),
      equipmentGroupNames: routeEquipmentGroupNames(steps),
    },
    ready: !!productionRecord && !!productRecord && steps.every(step => !!step.equipmentRecord),
    parameters: [...parameterById.values()].filter(option => !option.legacy)
      .map(option => resolveMatrixReferenceOption(option, parameterOverrides, overrideEquipmentIds)),
    relationships: manualDependencies, models: scientificModels,
  });
  useEffect(() => {
    if (isLoaded && routeId && onScientificSnapshotChange) onScientificSnapshotChange(JSON.parse(scientificSnapshotKey));
  }, [scientificSnapshotKey, isLoaded, routeId, onScientificSnapshotChange]);

  return (
    <section
      className="chart-card interdependency-matrix"
      style={{ marginTop: 24, minWidth: 0 }}
    >
      <RouteSectionDisclosure title="Hybrid Interdependency Matrix" heading="h2">
      {parameterLabelStatus && <p role="status">{parameterLabelStatus}</p>}

      {currentScope.omittedGroupCount > 0 && <p role="status">{currentScope.omittedRelationshipCount} inactive relationship(s) hidden from the current matrix and influence map. Stored relationships remain unchanged.</p>}
      {isLoaded && sourceReview.length > 0 && <div role="alert" style={{margin:"12px 0"}}>
        <strong>{reviewScope.unresolvedSources.length > 0 ? "Scientific analysis paused" : "Relationship review required"} — {sourceReview.length} unavailable required source relationship(s).</strong>
        <details><summary>Review unavailable influences</summary>
          <p>Restore the required source in the selected route or configurator (including eligibility and a numeric value), or explicitly remove its relationship from this draft. Historical identifiers are not automatically remapped.</p>
          <table className="results-table"><thead><tr><th>Current target</th><th>Required source to restore</th><th>Why unavailable</th><th>Action</th></tr></thead><tbody>
            {sourceReview.map(edge => <tr key={JSON.stringify([edge.source,edge.target])}>
              <td>{validationParameterLabel(edge.target,resolvedParameters)}</td>
              <td>{validationParameterLabel(edge.source,resolvedParameters)}</td>
              <td>{resolvedParameters.has(edge.source) ? "No usable numeric value" : "Not an eligible current parameter or uses a historical identifier"}</td>
              <td><button type="button" onClick={()=>removeMissingInfluence(edge)}>Remove relationship…</button></td>
            </tr>)}
          </tbody></table>
          <p>Removal changes the current draft only. To preserve the revised model permanently, save it as a new scenario.</p>
        </details>
      </div>}
      {weightIssues.length > 0 && <div role="alert" style={{ margin: "12px 0", overflowX: "auto" }}>
        <h3>Contribution weight validation</h3>
        <p>{weightIssues.length} target parameter{weightIssues.length === 1 ? "" : "s"} cannot pass the current save validation. This report is read-only; existing relationships and saved scenarios have not been changed.</p>
        <table className="results-table"><thead><tr><th>Target parameter</th><th>Influencing parameters</th><th>Total weight</th><th>Problem</th><th>Invalid or missing sources</th><th>Review</th></tr></thead><tbody>
          {weightIssues.map(issue => <tr key={issue.target}><th title={issue.target}>{validationParameterLabel(issue.target, parameterById)}</th><td>{issue.count}</td><td>{issueTotalLabel(issue)}</td><td>{issue.problems.join("; ")}</td><td>{issue.invalidSources.length ? issue.invalidSources.map(id => validationParameterLabel(id,parameterById)).join(", ") : "—"}</td><td><button type="button" onClick={() => setDependencyTarget(issue.target)}>Inspect target</button></td></tr>)}
        </tbody></table>
        <p>Inspect target only selects the parameter for review. It does not change any relationships or weights.</p>
      </div>}

      <ParameterDependencyGrid
        parameters={analysisOptions}
        relationships={visibleRelationships}
      />

      <Suspense fallback={<p>Loading the Parameter Influence Map…</p>}>
        <ParameterInfluenceMap
          parameters={analysisOptions}
          relationships={visibleRelationships}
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
        <p>All enabled parameters from the current route and selected records can be used to define relationships. Parameters marked “value required” need a numeric value before scientific calculation.</p>
        {productRecord && ["sei_state","cei_state"].some(field=>["disabled","missing"].includes(productParameterAvailability(productRecord,field))) && <div role="status">
          {["sei_state","cei_state"].filter(field=>productParameterAvailability(productRecord,field)==="disabled").length>0 && <p>{["sei_state","cei_state"].filter(field=>productParameterAvailability(productRecord,field)==="disabled").join(", ")}: enable these fields for the selected product in Product Configurator → Interdependency Parameters, save, then return to this route.</p>}
          {["sei_state","cei_state"].filter(field=>productParameterAvailability(productRecord,field)==="missing").length>0 && <p>{["sei_state","cei_state"].filter(field=>productParameterAvailability(productRecord,field)==="missing").join(", ")}: not returned by the selected product's configuration record. Verify those fields exist and reload the product configuration.</p>}
        </div>}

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
        title={parameterExportLabel(option)}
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
          aria-label={parameterExportLabel(option)}
          value={option.value}
          checked={dependencySource === option.value}
          onChange={() => setDependencySource(option.value)}
        />
        {" "}{directionalParameterName(option)}{!hasNumericParameterValue(option) && " (value required)"}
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
        title={parameterExportLabel(option)}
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
          aria-label={parameterExportLabel(option)}
          value={option.value}
          checked={dependencyTarget === option.value}
          onChange={() => setDependencyTarget(option.value)}
        />
        {" "}{directionalParameterName(option)}{!hasNumericParameterValue(option) && " (value required)"}
      </label>
    ))}
  </div>
</div>
<div style={{ marginBottom: 16 }}>
  <p>
    Select a Source Parameter and a Target Parameter,
    then define their directional relationship.
  </p>
  {authoringBlocked && <p role="status">This group contains a source that is not eligible for the current route. Restore it or explicitly remove its relationship in Review unavailable influences before editing.</p>}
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
<MatrixContributionWeights readOnly={authoringBlocked} responseReady={responseReady} targetOption={selectedTargetOption} relationships={targetRelationships} parameterById={authoring.available}
  responseTerms={scientificModels[dependencyTarget]?.terms}
  onResponseTermChange={(source, target, key, value) => setScientificModels(previous => ({ ...previous, [target]: { ...previous[target], terms: { ...previous[target]?.terms, [source]: { ...previous[target]?.terms?.[source], [key]: value } } } }))}
  onWeightChange={(source, target, units) => setManualDependencies(previous => setMatrixWeight(previous, source, target, units))}
  onUncertaintyChange={(source, target, percent) => setManualDependencies(previous => setMatrixWeightUncertainty(previous, source, target, percent))}
  onSensitivityChange={(source, target, category) => setManualDependencies(previous => setMatrixSensitivity(previous, source, target, category))}
  onRemove={removeDraftRelationship} />
<ScientificWeightAnalysis relationships={manualDependencies} parameterById={resolvedParameters} models={scientificModels} setModels={setScientificModels}
  productRecord={productRecord} referenceId={referenceId} storage={storage}
  savedKpiReferenceName={savedKpiReferenceName} analysedScenarioName={analysedScenarioName}
  onScenarioStudyCapture={onScenarioStudyCapture ? points => onScenarioStudyCapture(points, JSON.parse(scientificSnapshotKey)) : null}
  onLatestJointResult={onLatestJointResult ? point => onLatestJointResult(point ? {point, snapshotFingerprint: scientificSnapshotKey, contextKey: jointContextKey} : null) : null}
  onUseSimulationCase={onUseSimulationCase}
  onSensitivityChange={(source, target, category) => setManualDependencies(previous => setMatrixSensitivity(previous, source, target, category))} />
      </div>
      </RouteSectionDisclosure>
    </section>
  );
}
