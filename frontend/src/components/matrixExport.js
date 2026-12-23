import { parameterExportLabel } from "./parameterLabels.js";
import { currentMatrixParameters } from "./interdependencyMatrix.js";
import { buildMatrixMetrics, IMPACT_COLUMNS, IMPACT_ROWS } from "./matrixMetrics.js";
import { incomingGroups, starRating, weightUnits } from "./matrixWeights.js";
import { weightBounds } from "./scientificWeights.js";
import { sensitivityCategories, sensitivityLabel } from "./relationshipSensitivity.js";

export function matrixExportData(allParameters, relationships) {
  const parameters = currentMatrixParameters(allParameters);
  const { edges, metrics } = buildMatrixMetrics(parameters, relationships);
  const lookup = new Map(edges.map(edge => [JSON.stringify([edge.source, edge.target]), edge]));
  const symbol = (source, target) => {
    if (source === target) return "—";
    const edge = lookup.get(JSON.stringify([source, target]));
    if (!edge) return "–";
    const arrow = edge.direction === "increase" ? "↑" : "↓";
    return edge.weight ? `${arrow} ${starRating(weightUnits(edge.weight))}` : arrow;
  };
  return { parameters, edges, symbol, metrics };
}

export async function createMatrixWorkbook(allParameters, relationships) {
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Matrix", { views: [{ state: "frozen", xSplit: 1, ySplit: 3 }] });
  const { parameters, edges, symbol, metrics } = matrixExportData(allParameters, relationships);
  sheet.addRow(["Directional Interdependency Matrix"]);
  sheet.addRow(["Rows = source; columns = target. ↑ Increase · ↓ Decrease · – Undefined · — Same parameter · ½★ = 10% contribution"]);
  sheet.addRow(["Source ↓ / Target →", ...parameters.map(parameter => parameterExportLabel(parameter)), ...IMPACT_COLUMNS.map(column => column.label)]);
  for (const source of parameters) sheet.addRow([parameterExportLabel(source), ...parameters.map(target => symbol(source.value, target.value)), ...IMPACT_COLUMNS.map(column => metrics.get(source.value)[column.key])]);
  for (const row of IMPACT_ROWS) sheet.addRow([row.label, ...parameters.map(target => metrics.get(target.value)[row.key])]);
  sheet.getColumn(1).width = 48;
  for (let column = 2; column <= parameters.length + 5; column++) sheet.getColumn(column).width = 18;
  sheet.getRow(3).height = 100;
  sheet.getRow(3).eachCell(cell => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F4B8F" } };
    cell.alignment = { wrapText: true, vertical: "middle" };
  });
  for (let row = 4; row <= parameters.length + 3; row++) {
    sheet.getRow(row).eachCell((cell, column) => {
      cell.alignment = { horizontal: column === 1 ? "left" : "center", vertical: "middle" };
      if (column === 1) cell.font = { bold: true };
      else {
        cell.font = { color: { argb: String(cell.value).startsWith("↑") ? "FF15803D" : String(cell.value).startsWith("↓") ? "FFDC2626" : "FF64748B" } };
        if (column === row - 2) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE5E7EB" } };
      }
    });
  }
  for (let row = 4; row <= parameters.length + 6; row++) {
    sheet.getRow(row).eachCell((cell, column) => {
      if (row > parameters.length + 3 || column > parameters.length + 1) {
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEFF6FF" } };
        cell.font = { bold: true, color: { argb: "FF1E3A8A" } };
        cell.alignment = { horizontal: column === 1 ? "left" : "center" };
      }
    });
  }
  const list = workbook.addWorksheet("Relationships");
  list.addRow(["Source", "Target", "Direction", "Source ID", "Target ID", "Star rating", "Contribution", "Relative uncertainty", "Feasible minimum", "Feasible maximum", "Sensitivity category", "Dimensionless sensitivity coefficient"]);
  const names = new Map(parameters.map(parameter => [parameter.value, parameterExportLabel(parameter)]));
  const feasible = new Map();
  // Use the entire stored incoming group, not just visible/exported edges.
  for (const group of incomingGroups(relationships).values()) {
    try { weightBounds(group).forEach((bound, i) => feasible.set(JSON.stringify([group[i].source, group[i].target]), bound)); } catch { /* Legacy/incomplete group. */ }
  }
  for (const edge of edges) {
    const bound = feasible.get(JSON.stringify([edge.source, edge.target]));
    const row = list.addRow([names.get(edge.source), names.get(edge.target), edge.direction, edge.source, edge.target,
      edge.weight ? starRating(weightUnits(edge.weight)) : null, edge.weight ?? null, edge.weight ? (edge.weight_uncertainty ?? 0) / 100 : null, bound?.lower ?? null, bound?.upper ?? null, sensitivityLabel(edge.sensitivity_category), sensitivityCategories[edge.sensitivity_category] ?? null]);
    row.getCell(7).numFmt = "0%";
    row.getCell(8).numFmt = "0%";
    for (const column of [9, 10]) row.getCell(column).numFmt = "0.00%";
  }
  list.columns.forEach(column => { column.width = 45; });
  list.getRow(1).font = { bold: true };
  return workbook;
}

const escapeXml = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");
export function createMatrixSvg(allParameters, relationships) {
  const { parameters, symbol, metrics, edges } = matrixExportData(allParameters, relationships);
  const cell = 28;
  const cellWidth = edges.some(edge => edge.weight) ? 96 : cell;
  const labelSpace = Math.max(220, ...parameters.map(parameter => parameterExportLabel(parameter).length * 7 + 24));
  const top = labelSpace + 70, left = labelSpace;
  const summaryWidth = 105;
  const width = left + parameters.length * cellWidth + IMPACT_COLUMNS.length * summaryWidth + 24, height = top + (parameters.length + IMPACT_ROWS.length) * cell + 48;
  const svg = [`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Complete directional interdependency matrix">`,
    `<rect width="100%" height="100%" fill="white"/><g font-family="Arial, sans-serif" font-size="12" fill="#172033">`,
    '<text x="16" y="26" font-size="20" font-weight="bold">Directional Interdependency Matrix</text>',
    '<text x="16" y="50">Rows: source · Columns: target · ↑ Increase · ↓ Decrease · – Undefined · — Same parameter · ½★ = 10% contribution</text>'];
  parameters.forEach((parameter, index) => {
    svg.push(`<text x="${left - 8}" y="${top + index * cell + 19}" text-anchor="end">${escapeXml(parameterExportLabel(parameter))}</text>`);
    svg.push(`<text transform="translate(${left + index * cellWidth + cellWidth / 2 + 4},${top - 8}) rotate(-90)">${escapeXml(parameterExportLabel(parameter))}</text>`);
  });
  parameters.forEach((source, row) => parameters.forEach((target, column) => {
    const value = symbol(source.value, target.value), x = left + column * cellWidth, y = top + row * cell;
    svg.push(`<rect x="${x}" y="${y}" width="${cellWidth}" height="${cell}" fill="${row === column ? "#e5e7eb" : "white"}" stroke="#cbd5e1"/>`);
    svg.push(`<text x="${x + cellWidth / 2}" y="${y + 19}" text-anchor="middle" fill="${value.startsWith("↑") ? "#15803d" : value.startsWith("↓") ? "#dc2626" : "#64748b"}">${value}</text>`);
  }));
  IMPACT_COLUMNS.forEach((column, index) => {
    const x = left + parameters.length * cellWidth + index * summaryWidth;
    svg.push(`<text transform="translate(${x + summaryWidth / 2},${top - 8}) rotate(-90)" font-weight="bold">${escapeXml(column.label)}</text>`);
    parameters.forEach((source, row) => {
      const y = top + row * cell;
      svg.push(`<rect x="${x}" y="${y}" width="${summaryWidth}" height="${cell}" fill="#eff6ff" stroke="#94a3b8"/><text x="${x + summaryWidth / 2}" y="${y + 19}" text-anchor="middle" font-weight="bold">${metrics.get(source.value)[column.key]}</text>`);
    });
  });
  IMPACT_ROWS.forEach((row, index) => {
    const y = top + (parameters.length + index) * cell;
    svg.push(`<text x="${left - 8}" y="${y + 19}" text-anchor="end" font-weight="bold">${escapeXml(row.label)}</text>`);
    parameters.forEach((target, column) => {
      const x = left + column * cellWidth;
      svg.push(`<rect x="${x}" y="${y}" width="${cellWidth}" height="${cell}" fill="#eff6ff" stroke="#94a3b8"/><text x="${x + cellWidth / 2}" y="${y + 19}" text-anchor="middle" font-weight="bold">${metrics.get(target.value)[row.key]}</text>`);
    });
  });
  svg.push('</g></svg>');
  return svg.join("");
}

export function downloadMatrixFile(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url; anchor.download = filename;
  document.body.append(anchor); anchor.click(); anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
