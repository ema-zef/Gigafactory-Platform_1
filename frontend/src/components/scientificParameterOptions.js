import { currentAnalysisScope, isCurrentParameterId } from "./currentAnalysisScope.js";
import { numericReference } from "./scientificWeights.js";
import { scientificParameterName } from "./electrodeInfluence.js";
import { alignReferenceParameters } from "./scenarioInfluenceStudy.js";

// Local scientific calculations use the analysed route's current values only.
// A selected or frozen R0 is a separate comparison, not a dropdown filter.
export function buildScientificParameterOptions(liveParameters) {
  return [...liveParameters.values()].filter(option => option && !option.legacy &&
    isCurrentParameterId(option.value) && numericReference(option.referenceValue) !== null)
    .map(option => ({...option, scientificStatus:"", scientificIssue:""}));
}

// Every current numeric field can be selected as an externally controlled
// input, including a target whose incoming model is obsolete or incomplete.
// Compute the graph independently for the actual selected root(s); suppress
// only their incoming edges, never an unavailable influence on a response.
export function buildLocalScientificSelection(relationships, liveParameters, controlledIds = []) {
  const options = buildScientificParameterOptions(liveParameters);
  const scope = currentAnalysisScope(relationships, new Map(options.map(option=>[option.value,option])), {requireNumeric:true, controlledIds});
  return { scope, options, resolutionRequired:scope.unresolvedSources.length > 0 };
}

// Read-only verification of the actual frozen reference, including equivalent
// fields from a different product record. Never fill R0 with current values.
export function reviewProductStateReference(current, reference) {
  const fields = current.filter(option => {
    if (!option || option.legacy || !isCurrentParameterId(option.value)) return false;
    const [scope,, field] = JSON.parse(option.value);
    return scope === "product_configuration" && ["sei_state","cei_state"].includes(field);
  });
  const matches = alignReferenceParameters(reference.filter(option => option && !option.legacy && isCurrentParameterId(option.value)), fields);
  return fields.map(option => {
    const match = matches.get(option.value);
    const referenceValue = numericReference(match?.referenceValue);
    return {
      id:option.value, field:JSON.parse(option.value)[2], currentValue:numericReference(option.referenceValue),
      referenceValue, unit:option.referenceUnit ?? "", referenceRecord:match ? JSON.parse(match.value)[1] : null,
      status:!match ? "No unambiguous matching field with compatible units" : referenceValue === null
        ? "Frozen reference value is missing or nonnumeric" : referenceValue <= 0
          ? "Matched; a positive normalization scale may be required" : "Numeric frozen reference matched",
    };
  });
}

export function scientificOptionText(option) {
  const name = scientificParameterName(option);
  return option.scientificIssue ? `${name} (${option.scientificStatus})` : name;
}
