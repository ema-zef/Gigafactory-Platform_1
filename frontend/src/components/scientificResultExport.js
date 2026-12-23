import { influencePoint, influenceRegions } from "./parameterChangeInfluence.js";
import { numericReference, robustCandidate } from "./scientificWeights.js";
import { parameterExportLabel } from "./parameterLabels.js";
import { scientificParameterName } from "./electrodeInfluence.js";
import { processObjective } from "./automaticInfluence.js";
import { downloadMatrixFile } from "./matrixExport.js";

const sheet = (name, headers, rows) => ({ name, headers, rows });
const inputHeaders = ["Point", "Parameter", "Unit", "Reference", "Change Δx", "Current value"];
const impactHeaders = ["Point", "Nominal ΔP", "Lower ΔP (P⁻)", "Upper ΔP (P⁺)", "Robustness margin", "Region"];
const impactRow = point => [point.id, point.nominal, point.lower, point.upper, point.margin, influenceRegions[point.region].label];
const inputRow = (id, input) => [id, input.fullLabel ?? input.label, input.unit ?? "", input.reference, input.delta ?? input.deltaX, input.current];

export function capturedResultSheets(cases) {
  const bases = [...new Set(cases.flatMap(point => point.basis ? [point.basis.signature] : []))];
  const sheets = [
    sheet("Influence points", [...impactHeaders, "Change type", "Comparison basis", "Scenario name"], cases.map(point => [...impactRow(point), point.studyCase ?? (point.changes ? "Joint" : "Single"), point.basis ? bases.indexOf(point.basis.signature) + 1 : null, point.scenarioName ?? null])),
    sheet("Parameter changes", [...inputHeaders, "Role"], cases.flatMap(point => (point.changes ?? [point]).map(input => [...inputRow(point.id, input), point.captureType === "joint" ? !point.controlledInputIds || point.controlledInputIds.includes(input.id) ? "Controlled input" : "Scenario difference" : null]))),
  ];
  const objectives = cases.flatMap(point => (point.basis?.objectives ?? []).map(objective => [point.id, point.basis.model, objective.name, objective.goal, objective.importance * 100, objective.targetReference, objective.reference]));
  if (objectives.length) sheets.push(sheet("Comparison objectives", ["Point", "Model", "Objective", "Goal", "Importance (%)", "Reference nominal", "Normalization reference"], objectives));
  const exclusions = cases.filter(point => point.excludedRelationshipGroups?.length || point.ignoredRelationshipGroupCount).map(point => [point.id, (point.excludedRelationshipGroups?.length ?? 0) + (point.ignoredRelationshipGroupCount ?? 0), point.ignoredRelationshipCount ?? null, point.renormalizedGroupCount ?? 0, "Stored relationships unchanged"]);
  if (exclusions.length) sheets.push(sheet("Excluded relationship groups", ["Point", "Affected groups", "Inactive relationships", "Proportionally normalized groups", "Policy"], exclusions));
  const unmatched = cases.flatMap(point => (point.comparisonIssues ?? []).map(issue => [point.id,issue.label,issue.kind,issue.reason,issue.reference,issue.current,issue.unit]));
  if (unmatched.length) sheets.push(sheet("Unmatched pathways", ["Point","Parameter","Status","Reason","R0 value","Current value","Unit"], unmatched));
  const coverage = cases.filter(point=>point.comparisonIssues?.length || point.unavailableObjectiveCount).map(point => [point.id,point.objectiveCoverage*100,"Retained weighted contributions only; no redistribution"]);
  if (coverage.length) sheets.push(sheet("Restricted comparison coverage", ["Point","Original objective weight retained (%)","Interpretation"], coverage));
  const omitted = cases.flatMap(point => (point.excludedObjectives ?? []).map(objective => [point.id,objective.label,objective.importance*100,objective.reason]));
  if (omitted.length) sheets.push(sheet("Omitted objectives", ["Point","Objective","Original importance (%)","Reason"], omitted));
  return sheets;
}

// The visible joint table and its exported worksheet share identical rows.
export function jointResultTableRows({ inputs, propagation = [], parameterById }) {
  const controlled = new Set(inputs.map(input => input.id));
  return propagation.map(([id, change]) => {
    const option = parameterById.get(id);
    const reference = numericReference(option?.referenceValue);
    return {
      id, label: option ? scientificParameterName(option) : id,
      fullLabel: option ? parameterExportLabel(option) : id,
      role: controlled.has(id) ? "Controlled input" : processObjective(option) === null ? "Intermediate" : "Performance objective",
      unit: option?.referenceUnit ?? "", reference, change: change.nominal,
      current: reference === null ? null : reference + change.nominal,
      lower: change.lower, upper: change.upper,
    };
  });
}

export function jointResultSheet(args) {
  return sheet("Joint results", ["Parameter", "Role", "Original value", "Combined change", "Calculated value", "Admissible change range - lower", "Admissible change range - upper", "Unit", "Full parameter label"], jointResultTableRows(args).map(row => [row.label, row.role, row.reference, row.change, row.current, row.lower, row.upper, row.unit, row.fullLabel]));
}

export function calculatedResultSheets({ analysis, inputs, parameterById, importance, propagation, joint = false, mode }) {
  const label = id => parameterById.has(id) ? parameterExportLabel(parameterById.get(id)) : id;
  const ref = id => numericReference(parameterById.get(id)?.referenceValue);
  const unit = id => parameterById.get(id)?.referenceUnit ?? "";
  const point = influencePoint(analysis);
  const summary = [["Model", joint ? "Simultaneous local linear estimate" : mode === "advanced" ? "Advanced scientific model" : "Local linear estimate"], ["Nominal P", analysis.performance], ["Nominal ΔP", point.nominal], ["Lower ΔP (P⁻)", point.lower], ["Upper ΔP (P⁺)", point.upper], ["Robustness margin", point.margin], ["Region", influenceRegions[point.region].label], ["Worst absolute P", analysis.worstPerformance], ["Best absolute P", analysis.bestPerformance]];
  if (!joint) summary.push(["Sensitivity", analysis.sensitivity], ["Lower sensitivity", analysis.sensitivityLower], ["Upper sensitivity", analysis.sensitivityUpper], ["Linearized ΔP", analysis.approximateChange]);
  const sheets = [sheet("Summary", ["Metric", "Value"], summary), sheet("Parameter changes", inputHeaders, inputs.map(input => inputRow("Current calculation", input))), sheet("Objectives", ["Parameter", "Goal", "Importance (%)", "Unit", "Reference nominal", "Normalization reference", "Calculated nominal", "Lower value", "Upper value", "Change ΔY", ...(joint ? [] : ["Total sensitivity", "Linearized ΔY"])], analysis.details.map(d => [label(d.id), processObjective(parameterById.get(d.id)) === 1 ? "Maximize" : "Minimize", 100 * importance.get(d.id), unit(d.id), ref(d.id), d.reference, d.absolute, d.absoluteLower, d.absoluteUpper, d.finiteChange, ...(joint ? [] : [d.totalSensitivity, d.approximateChange])]))];
  const controlled = new Set(inputs.map(input => input.id));
  if (propagation) sheets.push(sheet("Propagated parameters", ["Parameter", "Role", "Unit", "Reference", "Change", "Current value", "Lower change", "Upper change"], propagation.filter(([id]) => joint || (!controlled.has(id) && processObjective(parameterById.get(id)) === null)).map(([id, value]) => {
    const change = joint ? value.nominal : value.nominal * inputs[0].delta;
    const a = joint ? value.lower : value.lower * inputs[0].delta, b = joint ? value.upper : value.upper * inputs[0].delta;
    return [label(id), controlled.has(id) ? "Controlled input" : processObjective(parameterById.get(id)) === null ? "Intermediate" : "Performance objective", unit(id), ref(id), change, ref(id) === null ? null : ref(id) + change, Math.min(a, b), Math.max(a, b)];
  })));
  if (joint) sheets.unshift(jointResultSheet({ inputs, propagation, parameterById }));
  return sheets;
}

export function candidateResultSheets(candidates) {
  const best = robustCandidate(candidates);
  return [sheet("Robust comparison", ["Candidate", "Captured realizations", "Worst performance", "Selected"], candidates.map(candidate => [candidate.id, candidate.realizations.length, robustCandidate([candidate]).worstPerformance, candidate.id === best.id ? "Yes" : "No"]))];
}

export async function createScientificWorkbook(sheets) {
  const { default: ExcelJS } = await import("exceljs");
  if (!Array.isArray(sheets) || !sheets[0]?.rows?.length) throw new Error("No result rows to export. Calculate results before downloading.");
  const workbook = new ExcelJS.Workbook();
  workbook.views = [{ firstSheet: 0, activeTab: 0, visibility: "visible" }];
  for (const { name, headers, rows } of sheets) {
    const ws = workbook.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
    ws.addRow(headers);
    ws.addRows(rows);
    ws.getRow(1).eachCell(cell => { cell.font = { bold: true, color: { argb: "FFFFFFFF" } }; cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF17386A" } }; });
    // ExcelJS column.values is a sparse, one-based array. Spreading its
    // mapped values into Math.max can yield NaN and invalid workbook widths.
    headers.forEach((header, index) => {
      let width = Math.max(19, String(header).length + 2);
      for (const row of rows) width = Math.max(width, String(row[index] ?? "").length + 2);
      ws.getColumn(index + 1).width = Math.min(65, width);
    });
    if (rows.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: headers.length } };
  }
  return workbook;
}

export async function scientificWorkbookBytes(sheets) {
  const workbook = await createScientificWorkbook(sheets);
  const bytes = await workbook.xlsx.writeBuffer();
  // Check the serialized workbook, not just the in-memory worksheet.
  const { default: ExcelJS } = await import("exceljs");
  const restored = new ExcelJS.Workbook();
  await restored.xlsx.load(bytes);
  for (const { name, headers, rows } of sheets) {
    const ws = restored.getWorksheet(name);
    if (!ws || ws.rowCount !== rows.length + 1 || ws.getCell("A1").value !== headers[0] || (rows.length && ws.getCell("A2").value !== rows[0][0])) {
      throw new Error(`Excel verification failed for ${name}. The incomplete file was not downloaded.`);
    }
  }
  return bytes;
}

export async function downloadScientificWorkbook(sheets, filename) {
  const bytes = await scientificWorkbookBytes(sheets);
  downloadMatrixFile(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `${filename}.xlsx`);
}
