import assert from "node:assert/strict";
import test from "node:test";
import ExcelJS from "exceljs";
import { capturedResultSheets, calculatedResultSheets, createScientificWorkbook, scientificWorkbookBytes } from "./scientificResultExport.js";

import { jointFixture, kpiFixture } from "./resultTableFixtures.js";
import { referenceKpiSheets } from "./scenarioReference.js";

test("download serialization retains the visible joint and KPI rows with valid Excel widths", async () => {
  const {reference, result} = kpiFixture();
  for (const sheets of [calculatedResultSheets(jointFixture()), referenceKpiSheets(reference, result)]) {
    const bytes = await scientificWorkbookBytes(sheets);
    const restored = new ExcelJS.Workbook();
    await restored.xlsx.load(bytes);
    const first = restored.worksheets[0];
    assert.equal(first.name, sheets[0].name);
    assert.equal(first.rowCount, sheets[0].rows.length + 1);
    for (let i = 0; i < sheets[0].headers.length; i++) assert.ok(Number.isFinite(first.getColumn(i+1).width));
    for (let r = 0; r < sheets[0].rows.length; r++) {
      for (let c = 0; c < sheets[0].rows[r].length; c++) {
        const expected = sheets[0].rows[r][c];
        if (typeof expected === "number") assert.equal(first.getCell(r+2,c+1).value, expected);
        else if (expected !== null && expected !== undefined && expected !== "") assert.equal(first.getCell(r+2,c+1).value, expected);
      }
    }
  }
  await assert.rejects(() => scientificWorkbookBytes([{name:"Empty",headers:["Column"],rows:[]}]), /No result rows/);
});

test("captured single and joint point exports preserve numeric bounds, margin and separate input rows", async () => {
  const point = { nominal: -.04123456789, lower: -.05, upper: -.03, margin: .03, region: "unfavourable" };
  const input = { fullLabel: "Product / cathode_thickness_mm", reference: .1, current: .117, delta: .017, unit: "mm" };
  const cases = [{ id: "C1", ...point, ...input, deltaX: .017 }, { id: "J1", ...point, changes: [input, { label: "Drying_Temperature", reference: 130, current: 140, delta: 10, unit: "°C" }] }];
  const workbook = await createScientificWorkbook(capturedResultSheets(cases));
  const restored = new ExcelJS.Workbook(); await restored.xlsx.load(await workbook.xlsx.writeBuffer());
  const points = restored.getWorksheet("Influence points"), inputs = restored.getWorksheet("Parameter changes");
  assert.equal(points.getCell("B2").value, point.nominal);
  assert.equal(points.getCell("D2").value, -.03);
  assert.equal(points.getCell("F3").value, "Unfavourable");
  assert.equal(inputs.rowCount, 4);
  assert.equal(inputs.getCell("C4").value, "°C");
  assert.equal(inputs.getCell("E4").value, 10);
});

test("current result export retains objective importance and orders bounds for negative parameter changes", () => {
  const parameterById = new Map([["time", { value: "time", label: "Process / Processing_Time", referenceValue: 10, referenceUnit: "min" }], ["other", { value: "other", label: "Process / Other", referenceValue: 20, referenceUnit: "mm" }]]);
  const analysis = { change: .2, lower: .1, upper: .3, details: [{ id: "time", reference: 10, absolute: 8, absoluteLower: 7, absoluteUpper: 9, finiteChange: -2 }] };
  const sheets = calculatedResultSheets({ analysis, inputs: [{ id: "input", label: "Input", reference: 10, current: 8, delta: -2 }], importance: new Map([["time", 1]]), parameterById, propagation: [["other", { nominal: 2, lower: 1, upper: 3 }]] });
  assert.equal(sheets.find(s => s.name === "Objectives").rows[0][2], 100);
  assert.deepEqual(sheets.find(s => s.name === "Propagated parameters").rows[0].slice(4), [-4, 16, -6, -2]);
});
