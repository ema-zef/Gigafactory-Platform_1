import assert from "node:assert/strict";
import test from "node:test";
import { buildParameterInfluence } from "./parameterInfluence.js";

const parameters = (...ids) => ids.map(id => ({ value: id, label: "Parameter " + id }));
const edge = (source, target, direction = "increase") => ({ source, target, direction });

test("computes direct counts, signed balance and all four median quadrants", () => {
  const result = buildParameterInfluence(parameters("A", "B", "C", "D", "E"), [
    edge("A", "B"), edge("A", "C", "decrease"), edge("B", "C"),
    edge("B", "D"), edge("D", "B"),
  ]);
  assert.equal(result.edgeCount, 5);
  assert.equal(result.outgoingMedian, 1.5);
  assert.equal(result.incomingMedian, 1.5);
  assert.deepEqual(result.points.map(({ id, outgoing, incoming, balance, impact, quadrant }) => (
    [id, outgoing, incoming, balance, impact, quadrant]
  )), [
    ["A", 2, 0, 2, 3, "driver"],
    ["B", 2, 2, 0, 2, "central"],
    ["C", 0, 2, -2, 0, "receiver"],
    ["D", 1, 1, 0, 2, "low"],
  ]);
  assert.equal(result.points[0].label, "Parameter A");
});

test("counts each reachable parameter once, even with cycles and converging paths", () => {
  const result = buildParameterInfluence(parameters("A", "B", "C", "D"), [
    edge("A", "B"), edge("A", "C"), edge("B", "D"), edge("C", "D"), edge("D", "A"),
  ]);
  assert.deepEqual(result.points.map(point => point.impact), [3, 3, 3, 3]);
});

test("ignores stale endpoints, invalid edges and duplicate pairs", () => {
  const result = buildParameterInfluence(parameters("A", "B"), [
    edge(" A ", "B", "decrease"), edge("A", "B"), edge("A", "A"),
    edge("A", "missing"), edge("missing", "B"), edge("B", "A", "invalid"),
  ]);
  assert.equal(result.edgeCount, 1);
  assert.equal(result.outgoingMedian, 0.5);
  assert.equal(result.incomingMedian, 0.5);
  assert.deepEqual(result.points.map(point => point.quadrant), ["driver", "receiver"]);
});

test("handles empty and legacy scenarios without relationships", () => {
  assert.deepEqual(buildParameterInfluence([], null), {
    points: [], outgoingMedian: 0, incomingMedian: 0, edgeCount: 0,
  });
  assert.deepEqual(buildParameterInfluence(parameters("A"), undefined), {
    points: [], outgoingMedian: 0, incomingMedian: 0, edgeCount: 0,
  });
});

test("unconnected eligible parameters do not affect the map or its medians", () => {
  const edges = [edge("A", "B"), edge("B", "C"), edge("C", "A")];
  const expected = buildParameterInfluence(parameters("A", "B", "C"), edges);
  const actual = buildParameterInfluence(parameters("A", "B", "C", "unused1", "unused2", "unused3", "unused4"), [
    ...edges, edge("unused1", "missing"), edge("unused2", "unused2"), edge("unused3", "unused4", "invalid"),
  ]);
  assert.deepEqual(actual, expected);
  assert.equal(actual.outgoingMedian, 1);
  assert.equal(actual.incomingMedian, 1);
});

test("retains source-only and target-only parameters, including their zero counts", () => {
  const result = buildParameterInfluence(parameters("source", "target", "unused"), [edge("source", "target")]);
  assert.deepEqual(result.points.map(point => [point.id, point.outgoing, point.incoming]), [["source", 1, 0], ["target", 0, 1]]);
  assert.equal(result.outgoingMedian, 0.5);
  assert.equal(result.incomingMedian, 0.5);
});
