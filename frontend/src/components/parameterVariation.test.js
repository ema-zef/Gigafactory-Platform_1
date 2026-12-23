import assert from "node:assert/strict";
import test from "node:test";
import { evaluateVariationBatch, linearResponseTerm, resolveParameterVariation } from "./parameterVariation.js";
import { evaluateScientificResponses } from "./scientificWeights.js";

test("batch cases use the same reference on every line and report invalid scenario lines", () => {
  const single = evaluateVariationBatch("-5\n0\n5", 1, ([value]) => resolveParameterVariation(100, value, "percent").current);
  assert.deepEqual(single, [95, 100, 105]);
  const joint = evaluateVariationBatch("-5, 120\r\n\r\n5, 140", 2, ([speed, temperature]) => [resolveParameterVariation(100, speed, "percent").delta, resolveParameterVariation(130, temperature, "value").delta]);
  assert.deepEqual(joint, [[-5, -10], [5, 10]]);
  assert.throws(() => evaluateVariationBatch("5, 130\n\n7,", 2, values => values), /Line 3: enter 2 comma-separated numbers/);
  assert.throws(() => evaluateVariationBatch("5", 1, ([value]) => resolveParameterVariation(0, value, "percent")), /Line 1: Percentage change is undefined/);
});

test("absolute value, percent and absolute change produce identical input variation", () => {
  for (const [mode, input] of [["value", 110], ["percent", 10], ["change", 10]]) assert.deepEqual(resolveParameterVariation(100, input, mode), { delta: 10, current: 110 });
  assert.deepEqual(resolveParameterVariation(0, 3, "value"), { delta: 3, current: 3 });
  assert.throws(() => resolveParameterVariation(0, 10, "percent"), /undefined/);
  assert.throws(() => resolveParameterVariation(100, "", "change"));
});

test("explicit effective sensitivities generate calibrated response differences and signed weighted performance", () => {
  const delta = resolveParameterVariation(100, 10, "percent").delta;
  const result = evaluateScientificResponses([{ id: "T", targetReference: 100, reference: 100, q: 1, lambda: 1, edges: [{ weight: .6, direction: "increase", weight_uncertainty: 50 }, { weight: .4, direction: "decrease", weight_uncertainty: 25 }], terms: [linearResponseTerm(2, delta), linearResponseTerm(1, delta)] }], delta);
  assert.ok(Math.abs(result.details[0].absolute - 108) < 1e-10);
  assert.ok(Math.abs(result.change - .08) < 1e-10);
  assert.ok(Math.abs(result.approximateChange - result.change) < 1e-10);
  assert.ok(Math.abs(result.lower - .05) < 1e-10);
  assert.ok(Math.abs(result.upper - .11) < 1e-10);
  assert.throws(() => linearResponseTerm("", delta), /effective sensitivity/);
  assert.equal(linearResponseTerm(0, delta).y, 0);
  assert.equal(linearResponseTerm(-2, delta).y, -20);
});
