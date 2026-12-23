import assert from "node:assert/strict";
import test from "node:test";
import { appendInfluenceCases, influenceMapContext, classifyRegionalImpact, influencePoint, makeInfluenceCase } from "./parameterChangeInfluence.js";

test("saved KPI references are named but do not alter scientific points or comparison tokens", () => {
  const cases = [{id:"C1"}, {id:"J1"}, {id:"C2", referenceId:"captured"}];
  const normal = influenceMapContext(cases);
  const saved = influenceMapContext(cases, null, " Saved pilot ", "Analysed line");
  assert.deepEqual(saved.plotted, normal.plotted);
  assert.equal(saved.savedName, "Saved pilot");
  assert.equal(saved.analysedName, "Working from Analysed line");
  assert.equal(saved.marker.label, "S0");
  assert.equal(influenceMapContext([], null, "Saved pilot").marker.label, "S0");
  assert.equal(influenceMapContext(cases).marker, null);
  const captured = influenceMapContext(cases, "captured", "Saved pilot");
  assert.deepEqual(captured.plotted, [cases[2]]);
  assert.equal(captured.marker.label, "R0");
  assert.equal(captured.savedName, "");
});

test("case numbering uses the last remaining number in each series after deletion", () => {
  const ids = cases => cases.map(casePoint => casePoint.id);
  const existing = [{ id: "C1" }, { id: "C3" }, { id: "J2" }];
  assert.deepEqual(ids(appendInfluenceCases(existing, [{}], "C")), ["C1", "C3", "J2", "C4"]);
  const afterDelete = existing.filter(point => point.id !== "C3");
  assert.deepEqual(ids(appendInfluenceCases(afterDelete, [{}, {}], "C")), ["C1", "J2", "C2", "C3"]);
  assert.deepEqual(ids(appendInfluenceCases([{ id: "C1" }], [{}], "J")), ["C1", "J1"]);
  assert.deepEqual(ids(appendInfluenceCases([], [{}], "C")), ["C1"]);
});

test("Equation 12 separates robust and conditional regions by admissible and nominal signs", () => {
  const examples = [
    [2, 1, 3, "favourable", 1], [-2, -3, -1, "unfavourable", 1],
    [1, -2, 3, "conditionalFavourable", -2], [-1, -3, 2, "conditionalUnfavourable", -2],
    [1, 0, 3, "conditionalFavourable", 0], [-1, -3, 0, "conditionalUnfavourable", 0],
    [0, 0, 0, "neutral", 0], [0, -1, 1, "inconclusive", 0],
  ];
  for (const [change, lower, upper, region, margin] of examples) {
    assert.equal(classifyRegionalImpact(change, lower, upper), region);
    const point = influencePoint({ change, lower, upper });
    assert.equal(point.region, region);
    assert.ok(point.margin === margin);
  }
  assert.throws(() => classifyRegionalImpact(3, 1, 2));
  assert.throws(() => classifyRegionalImpact(0, -Infinity, 2));
});

test("captured one-parameter case keeps actual reference, change, units and modelled interval", () => {
  const point = makeInfluenceCase({ id: "C1", parameterId: "occurrence-a", label: "Mixing speed", reference: 100, deltaX: -10, unit: "rpm", analysis: { change: .2, lower: -.1, upper: .4 } });
  assert.deepEqual(point, { id: "C1", parameterId: "occurrence-a", label: "Mixing speed", reference: 100, current: 90, deltaX: -10, unit: "rpm", nominal: .2, lower: -.1, upper: .4, margin: -.1, region: "conditionalFavourable" });
  assert.throws(() => makeInfluenceCase({ parameterId: "", reference: 100, deltaX: 1 }));
});
