import assert from "node:assert/strict";
import test from "node:test";
import ExcelJS from "exceljs";
import { createMatrixWorkbook, createMatrixSvg, matrixExportData } from "./matrixExport.js";
const parameters = Array.from({ length: 13 }, (_, index) => ({ value: `p${index}`, label: index === 0 ? '=SUM(1,2) <&"test"' : `Parameter ${index}` }));
const relationships = [
  { source: "p0", target: "p12", direction: "increase" },
  { source: "p12", target: "p0", direction: "decrease" },
  { source: "missing", target: "p0", direction: "increase" },
];
test("Excel round trip exports all parameters beyond pagination and preserves directions and literal labels", async () => {
  const workbook = await createMatrixWorkbook(parameters, relationships);
  const restored = new ExcelJS.Workbook();
  await restored.xlsx.load(await workbook.xlsx.writeBuffer());
  const matrix = restored.getWorksheet("Matrix");
  assert.equal(matrix.rowCount, 19);
  assert.equal(matrix.columnCount, 18);
  assert.equal(matrix.getCell(4, 1).value, parameters[0].label);
  assert.equal(matrix.getCell(4, 14).value, "↑");
  assert.equal(matrix.getCell(16, 2).value, "↓");
  assert.equal(matrix.getCell(4, 2).value, "—");
  assert.equal(matrix.getCell(3, 15).value, "Number of impacts");
  assert.equal(matrix.getCell(4, 15).value, 1);
  assert.equal(matrix.getCell(4, 16).value, 1);
  assert.equal(matrix.getCell(4, 17).value, 0);
  assert.equal(matrix.getCell(4, 18).value, 1);
  assert.equal(matrix.getCell(17, 1).value, "Is impacted by");
  assert.equal(matrix.getCell(17, 14).value, 1);
  assert.equal(matrix.getCell(18, 14).value, 1);
  assert.equal(matrix.getCell(19, 2).value, 1);
  assert.equal(matrix.views[0].state, "frozen");
  assert.equal(restored.getWorksheet("Relationships").rowCount, 3);
});
test("full image includes every cell, escapes labels and preserves opposite directions", () => {
  const svg = createMatrixSvg(parameters, relationships);
  assert.equal((svg.match(/stroke="#cbd5e1"/g) ?? []).length, 13 * 13);
  assert.match(svg, /Parameter 12/);
  assert.match(svg, /Propagative influence/);
  assert.match(svg, /Impacted by decrease/);
  assert.equal((svg.match(/stroke="#94a3b8"/g) ?? []).length, 13 * 7);
  assert.match(svg, /&lt;&amp;&quot;test&quot;/);
  assert.match(svg, /↑/); assert.match(svg, /↓/);
  assert.doesNotMatch(svg, /<script/);
});
test("empty export and invalid edges are handled consistently", async () => {
  assert.equal(matrixExportData(parameters, relationships).edges.length, 2);
  assert.equal((await createMatrixWorkbook([], [])).getWorksheet("Matrix").rowCount, 6);
  assert.match(createMatrixSvg([], []), /<svg/);
});

test("weighted matrix exports retain stars, numeric contribution and direction", async () => {
  const weighted = [{ source: "p0", target: "p12", direction: "decrease", weight: 1 }];
  const workbook = await createMatrixWorkbook(parameters, weighted);
  assert.equal(workbook.getWorksheet("Matrix").getCell(4, 14).value, "↓ ★★★★★");
  const list = workbook.getWorksheet("Relationships");
  assert.equal(list.getCell("F2").value, "★★★★★");
  assert.equal(list.getCell("G2").value, 1);
  assert.equal(list.getCell("G2").numFmt, "0%");
  assert.match(createMatrixSvg(parameters, weighted), /↓ ★★★★★/);
});
