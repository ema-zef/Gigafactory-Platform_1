import assert from "node:assert/strict";
import test from "node:test";
import { buildInterdependencySteps, buildOccurrenceEquipmentParameters, groupCanonicalEquipmentParameters, normalizeMatrixRelationships } from "./interdependencyMatrix.js";
import { initializeMatrixWeights, matrixWeightsValid, migrateUnambiguousMatrixRelationships, setMatrixWeight, starRating, updateMatrixDependency, weightUnits } from "./matrixWeights.js";
import { withParameterLabels } from "./parameterLabels.js";

const add = (edges, source, target = "target", direction = "increase") => updateMatrixDependency(edges, source, target, direction);
const units = (edges, target = "target") => edges.filter(edge => edge.target === target).map(edge => weightUnits(edge.weight));
const five = () => ["A", "B", "C", "D", "E"].reduce((edges, source) => add(edges, source), []);

test("half-star scale and equally weighted groups are exact integer tenths", () => {
  assert.deepEqual(Array.from({ length: 10 }, (_, i) => starRating(i + 1)), ["½★", "★", "★½", "★★", "★★½", "★★★", "★★★½", "★★★★", "★★★★½", "★★★★★"]);
  assert.deepEqual(units(five()), [2, 2, 2, 2, 2]);
  assert.deepEqual(units(add([], "A")), [10]);
  assert.deepEqual(units(add(add([], "A"), "B")), [5, 5]);
  assert.deepEqual(units(add(add(add([], "A"), "B"), "C")), [4, 3, 3]);
});

test("editing a rating proportionally redistributes the integer remainder only to the same target", () => {
  const before = [...five(), ...add(add([], "A", "other"), "C", "other", "decrease")];
  const after = setMatrixWeight(before, "A", "target", 4);
  assert.deepEqual(units(after), [4, 2, 2, 1, 1]);
  assert.deepEqual(units(after, "other"), [5, 5]);
  assert.equal(after.at(-1), before.at(-1));
  assert.ok(matrixWeightsValid(after));
  assert.deepEqual(units(before), [2, 2, 2, 2, 2]);
  assert.equal(setMatrixWeight(after, "A", "target", 7), after);
  assert.equal(setMatrixWeight(after, "A", "target", 0), after);
  assert.equal(add(after, "F"), after);
});

test("all feasible edits of all five-source compositions stay positive and total 100%", () => {
  function* compositions(total, count) {
    if (count === 1) { yield [total]; return; }
    for (let first = 1; first <= total - count + 1; first++) {
      for (const remainder of compositions(total - first, count - 1)) yield [first, ...remainder];
    }
  }
  for (let count = 1; count <= 5; count++) {
    for (const allocation of compositions(10, count)) {
      const edges = allocation.map((weight, i) => ({ source: `S${i}`, target: "target", direction: i % 2 ? "decrease" : "increase", weight: weight / 10 }));
      for (let i = 0; i < count; i++) {
        for (let chosen = count === 1 ? 10 : 1; chosen <= 11 - count; chosen++) {
          const result = setMatrixWeight(edges, `S${i}`, "target", chosen);
          assert.ok(matrixWeightsValid(result));
          assert.equal(units(result)[i], chosen);
          assert.deepEqual(result.map(edge => edge.direction), edges.map(edge => edge.direction));
        }
      }
    }
  }
});

test("changing direction preserves weight; adding and removing sources keep the group valid", () => {
  let edges = setMatrixWeight(five(), "A", "target", 6);
  assert.deepEqual(units(edges), [6, 1, 1, 1, 1]);
  edges = add(edges, "A", "target", "decrease");
  assert.equal(edges[0].weight, .6);
  assert.equal(edges[0].direction, "decrease");
  for (const source of ["E", "D", "C", "B"]) {
    edges = updateMatrixDependency(edges, source, "target", null);
    assert.ok(matrixWeightsValid(edges));
  }
  assert.deepEqual(units(edges), [10]);
  assert.deepEqual(updateMatrixDependency(edges, "A", "target", null), []);
});

const equipment = [{ id: 7, process: "Mixing", speed: 10, temperature: 20, interdependency_parameters: { speed: true, temperature: true } }];
const step = (id, occurrenceId = id) => ({ id, matrix_occurrence_id: occurrenceId, equipment_id: 7, process: "Mixing" });
const parameters = routes => buildOccurrenceEquipmentParameters(buildInterdependencySteps(routes, equipment));

test("repeated equipment occurrences are independently weighted and survive reordered snapshots and new UI UUIDs", () => {
  const original = parameters({ cathode: [step("first"), step("second")], anode: [step("third")] });
  assert.equal(new Set(original.map(parameter => parameter.value)).size, 6);
  const [a, b, c, d, e, f] = original;
  let edges = add(add(add(add([], a.value, b.value), e.value, b.value), c.value, d.value), f.value, d.value);
  edges = setMatrixWeight(edges, a.value, b.value, 8);
  assert.deepEqual(units(edges, b.value), [8, 2]);
  assert.deepEqual(units(edges, d.value), [5, 5]);
  const restored = parameters({ cathode: [step("new-B", "second"), step("new-A", "first")], anode: [step("new-C", "third")] });
  assert.deepEqual(new Set(restored.map(parameter => parameter.value)), new Set(original.map(parameter => parameter.value)));
  assert.deepEqual(initializeMatrixWeights(JSON.parse(JSON.stringify(edges))), edges);
  const labeled = withParameterLabels(original, { [a.labelIdentifier]: "P01" });
  assert.notEqual(labeled[0].code, labeled[2].code);
  assert.match(labeled[0].code, /Cathode 1/);
  assert.match(labeled[2].code, /Cathode 2/);
});

test("legacy grouped relationships are balanced, mapped only when unambiguous and never dropped", () => {
  const oneStep = buildInterdependencySteps({ cathode: [step("a")] }, equipment);
  const [source, target] = groupCanonicalEquipmentParameters(oneStep);
  const legacy = initializeMatrixWeights([{ source: source.value, target: target.value, direction: "increase" }]);
  const one = buildOccurrenceEquipmentParameters(oneStep);
  assert.deepEqual(migrateUnambiguousMatrixRelationships(legacy, one), [{ source: one[0].value, target: one[1].value, direction: "increase", weight: 1 }]);
  assert.equal(migrateUnambiguousMatrixRelationships(legacy, parameters({ cathode: [step("a"), step("b")] })), legacy);
  const oversized = initializeMatrixWeights(Array.from({ length: 6 }, (_, index) => ({ source: `legacy${index}`, target: "target", direction: "increase" })));
  assert.equal(oversized.length, 6);
  assert.equal(matrixWeightsValid(oversized), false);
  const repaired = updateMatrixDependency(oversized, "legacy0", "target", null);
  assert.ok(matrixWeightsValid(repaired));
  assert.deepEqual(units(repaired), [2, 2, 2, 2, 2]);
  assert.deepEqual(normalizeMatrixRelationships(legacy), legacy);
});
