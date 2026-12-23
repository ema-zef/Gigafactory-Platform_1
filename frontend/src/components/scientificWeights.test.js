import assert from "node:assert/strict";
import test from "node:test";
import { calculateTargetResponse, classifyImpact, evaluateScientificResponses, extremalWeights, numericReference, objectiveImportance, robustCandidate, weightBounds } from "./scientificWeights.js";
import { initializeMatrixWeights, setMatrixWeight, setMatrixWeightUncertainty } from "./matrixWeights.js";

const edges = [
  { source: "A", target: "T", direction: "increase", weight: .6, weight_uncertainty: 50 },
  { source: "B", target: "T", direction: "decrease", weight: .4, weight_uncertainty: 25 },
];
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

test("target nominal and uncertain values use calibrated Equation 1 without requiring importance or derivatives", () => {
  const terms = [{ yReference: "8", y: "10", yLower: "8", yUpper: "12" }, { yReference: "4", y: "5", yLower: "4", yUpper: "6" }];
  const result = calculateTargetResponse(edges, terms, 100);
  near(result.nominal, 100.8);
  near(result.lower, 99); // 100 + .5*0 - .5*2
  near(result.upper, 102.8); // 100 + .7*4 - .3*0
  assert.equal(result.hasInputUncertainty, true);
  const weightOnly = calculateTargetResponse(edges, [{ yReference: 8, y: 10 }, { yReference: 4, y: 5 }], 100);
  near(weightOnly.lower, 100.5); near(weightOnly.upper, 101.1);
  assert.equal(weightOnly.hasInputUncertainty, false);
  assert.throws(() => calculateTargetResponse(edges, [{ y: "" }, { y: 5 }], 100), /nominal/);
  assert.throws(() => calculateTargetResponse(edges, [{ yReference: 8, y: 10, yLower: 8 }, {}], 100), /both/);
  assert.throws(() => calculateTargetResponse(edges, [{ yReference: 8, y: 10, yLower: 11, yUpper: 12 }, {}], 100), /contain/);
  assert.equal(numericReference("0"), 0);
  assert.equal(numericReference(null), null);
  assert.equal(numericReference(""), null);
  assert.equal(numericReference(false), null);
});

test("unchanged individual responses preserve the reference for any valid weight allocation or direction", () => {
  for (const group of [edges, [{ ...edges[0], weight: .2, direction: "decrease" }, { ...edges[1], weight: .8, direction: "increase" }]]) {
    for (const terms of [[{}, {}], [{ yReference: 123, y: 123 }, { yReference: 56, y: 56 }]]) {
      const { nominal, lower, upper, change } = calculateTargetResponse(group, terms, 100);
      assert.deepEqual([nominal, lower, upper, change], [100, 100, 100, 0]);
    }
  }
  assert.equal(calculateTargetResponse(edges, [{}, {}], 0).nominal, 0);
  assert.throws(() => calculateTargetResponse(edges, [{}, {}], null), /numeric original target reference/);
});

const response = { edges, lambda: 1, targetReference: 10, reference: 10, q: 1, terms: [{ yReference: 8, y: 10, dyDx: 2, dxDxj: 1 }, { yReference: 3.5, y: 5, dyDx: 3, dxDxj: .5 }] };

test("editable objective importance starts equal, validates the total and changes performance rather than target values", () => {
  const objectives = [["speed"], ["time"]];
  const defaults = objectiveImportance(objectives, () => undefined);
  assert.equal(defaults.valid, true);
  assert.deepEqual([...defaults.weights.values()], [.5, .5]);
  const edited = objectiveImportance(objectives, id => id === "speed" ? .8 : .2);
  assert.equal(edited.valid, true);
  const evaluate = weights => evaluateScientificResponses(objectives.map(([id]) => ({ ...response, id, lambda: weights.get(id), q: id === "speed" ? 1 : -1 })), 1);
  const equalResult = evaluate(defaults.weights), editedResult = evaluate(edited.weights);
  near(equalResult.change, 0); near(editedResult.change, .036);
  assert.deepEqual(equalResult.details.map(d => d.absolute), editedResult.details.map(d => d.absolute));
  assert.equal(objectiveImportance(objectives, id => id === "speed" ? .8 : undefined).valid, false);
  assert.equal(objectiveImportance(objectives, id => id === "speed" ? 1 : 0).valid, false);
  assert.equal(objectiveImportance([["speed"]], () => .8).weights.get("speed"), 1);
  assert.equal(objectiveImportance([["a"], ["b"], ["c"]], () => undefined).valid, true);
});

test("Equation 2: positive uncertainty weights are jointly normalized, including single-edge and fixed groups", () => {
  const bounds = weightBounds(edges);
  near(bounds[0].lower, .5); near(bounds[0].upper, .7);
  near(bounds[1].lower, .3); near(bounds[1].upper, .5);
  assert.deepEqual(weightBounds([{ weight: 1, weight_uncertainty: 99 }]), [{ lower: 1, upper: 1 }]);
  const fixed = weightBounds([{ weight: .4 }, { weight: .6, weight_uncertainty: 99 }]);
  near(fixed[1].lower, .6); near(fixed[1].upper, .6);
  for (const maximize of [false, true]) {
    const result = extremalWeights(edges, [2, -1.5], maximize);
    near(result.weights.reduce((a, b) => a + b), 1);
    assert.ok(result.weights.every(w => w > 0));
    near(result.value, maximize ? .95 : .25);
  }
});

test("Equations 1–12: weighted signs, chain-rule derivatives, normalization, exact and linear change and classification", () => {
  const result = evaluateScientificResponses([response], 1);
  near(result.details[0].absolute, 10.6);
  near(result.details[0].absoluteLower, 10.25); near(result.details[0].absoluteUpper, 10.95);
  near(result.details[0].totalSensitivity, .6);
  near(result.performance, 1.06);
  near(result.sensitivity, .06);
  near(result.change, .06);
  near(result.approximateChange, .06);
  near(result.lower, .025); near(result.upper, .095);
  near(result.sensitivityLower, .025); near(result.sensitivityUpper, .095);
  near(result.worstPerformance, 1.025); near(result.bestPerformance, 1.095);
  assert.equal(result.classification, "favourable");
  const minimized = evaluateScientificResponses([{ ...response, q: -1 }], 1);
  near(minimized.lower, -.095); near(minimized.upper, -.025);
  assert.equal(minimized.classification, "unfavourable");
  assert.equal(classifyImpact(-.1, .2), "inconclusive");
  assert.equal(classifyImpact(0, 0), "neutral");
  assert.throws(() => evaluateScientificResponses([{ ...response, lambda: .5 }], 1));
  assert.throws(() => evaluateScientificResponses([{ ...response, reference: 0 }], 1));
  const combined = evaluateScientificResponses([{ ...response, lambda: .5 }, { ...response, lambda: .5, q: -1 }], 1);
  near(combined.performance, 0); near(combined.lower, -.035); near(combined.upper, .035);
  assert.equal(combined.classification, "inconclusive");
});

test("Equation 13: selects maximum worst performance over explicit realizations", () => {
  const adverse = { ...response, terms: response.terms.map(t => ({ ...t, y: t.y - 20 })) };
  const result = robustCandidate([{ id: "A", realizations: [[response], [adverse]] }, { id: "B", realizations: [[response]] }]);
  assert.equal(result.id, "B");
  near(result.worstPerformance, 1.025);
});

test("uncertainty survives normalization and star rebalance, without changing nominal total", () => {
  const stored = initializeMatrixWeights(JSON.parse(JSON.stringify(edges)));
  assert.deepEqual(stored, edges);
  const updated = setMatrixWeight(stored, "A", "T", 7);
  near(updated.reduce((sum, e) => sum + e.weight, 0), 1);
  assert.equal(updated.find(e => e.source === "A").weight_uncertainty, 50);
  const cleared = setMatrixWeightUncertainty(updated, "A", "T", 0);
  assert.equal(cleared.find(e => e.source === "A").weight_uncertainty, undefined);
  assert.equal(setMatrixWeightUncertainty(updated, "A", "T", 100), updated);
});
