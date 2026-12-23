import assert from "node:assert/strict";
import test from "node:test";
import { jointResultSheet, jointResultTableRows, calculatedResultSheets } from "./scientificResultExport.js";
import { referenceKpiSheets, referenceComparisonRows } from "./scenarioReference.js";

import { jointFixture, kpiFixture } from "./resultTableFixtures.js";

test("joint results export matches all four visible parameter rows and retains numeric values", () => {
  const args = jointFixture();
  const rows = jointResultTableRows(args);
  const exported = jointResultSheet(args);
  assert.equal(exported.rows.length, 4);
  assert.equal(exported.rows[0][0], "sei_state");
  assert.equal(exported.rows[1][0], "cei_state");
  assert.equal(exported.rows[2][4], rows[2].current);
  assert.ok(Math.abs(exported.rows[0][4] - .0007) < 1e-12);
  assert.deepEqual(exported.rows[3].slice(0, 7), ["Assembly 5 · Formation_Processingtime_Min", "Performance objective", 1440, -162, 1278, -162, -162]);
  assert.equal(exported.rows[0][7], "nm");
  assert.deepEqual(calculatedResultSheets(args)[0], exported);
});
test("KPI export shares the comparison values, preserving zero and missing percentages", () => {
  const {reference, result} = kpiFixture();
  const rows = referenceComparisonRows(reference, result);
  const workbook = referenceKpiSheets(reference, result);
  const byLabel=label=>workbook[0].rows.find(row=>row[0]===label);
  assert.deepEqual(byLabel("Cost (€/day)"), ["Cost (€/day)", 250, 200, -50, -20]);
  assert.deepEqual(byLabel("Cost per kWh (€/kWh)"), ["Cost per kWh (€/kWh)", 250, 100, -150, -60]);
  assert.deepEqual(byLabel("Energy (kWh/day)").slice(1), [40, 40, 0, 0]);
  assert.deepEqual(byLabel("Emissions (kg CO₂e/day)").slice(1), [0, 5, 5, null]);
  assert.deepEqual(byLabel("Cathode upstream slurry (kg/day)").slice(1), [null, null, null, null]);
  for (const row of rows) {
    const numeric=value=>Number.isFinite(value)?value:null;
    assert.deepEqual(byLabel(row.label),[row.label,numeric(row.baseline),numeric(row.current),numeric(row.change),numeric(row.percent)]);
  }
  assert.ok(workbook[1].rows.some(row=>row[0]==="Production volume"));
  assert.equal(workbook[1].rows[0][1], "R0 pilot");
  assert.throws(() => referenceKpiSheets(reference, {}), /Run or load/);
  assert.throws(() => referenceKpiSheets({ ...reference, source: "captured", id: "R1" }, result), /Run or load/);
});
