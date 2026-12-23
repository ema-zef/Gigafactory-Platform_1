import { parameterExportLabel } from "./parameterLabels.js";
import { useMemo, useState } from "react";
import { buildMatrixMetrics, IMPACT_COLUMNS, IMPACT_ROWS } from "./matrixMetrics.js";
import FullscreenPanel from "./FullscreenPanel.jsx";
import { createMatrixWorkbook, createMatrixSvg, downloadMatrixFile } from "./matrixExport.js";
import { currentMatrixParameters } from "./interdependencyMatrix.js";
import { starRating, weightUnits } from "./matrixWeights.js";

export default function ParameterDependencyGrid({
  parameters = [],
  relationships = [],
}) {
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(10);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const exportCount = currentMatrixParameters(parameters).length;
  async function exportExcel() {
    setExporting(true); setExportError("");
    try {
      const workbook = await createMatrixWorkbook(parameters, relationships);
      const buffer = await workbook.xlsx.writeBuffer();
      downloadMatrixFile(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), "interdependency-matrix.xlsx");
    } catch (error) { console.error("Matrix Excel export failed:", error); setExportError("Excel download failed. Please try again."); }
    finally { setExporting(false); }
  }

const [columnPage, setColumnPage] = useState(0);
const columnsPerPage = rowsPerPage;

const totalColumnPages = Math.max(
  1,
  Math.ceil(parameters.length / columnsPerPage)
);

const currentColumnPage = Math.min(
  columnPage,
  totalColumnPages - 1
);

const visibleColumns = parameters.slice(
  currentColumnPage * columnsPerPage,
  (currentColumnPage + 1) * columnsPerPage
);

  const totalPages = Math.max(
    1,
    Math.ceil(parameters.length / rowsPerPage)
  );

  const currentPage = Math.min(page, totalPages - 1);

  const visibleParameters = parameters.slice(
    currentPage * rowsPerPage,
    (currentPage + 1) * rowsPerPage
    );
  const { edges, metrics } = useMemo(() => buildMatrixMetrics(parameters, relationships), [parameters, relationships]);
  const relationshipMap = new Map(
    edges.map(relationship => [
      JSON.stringify([
        relationship.source,
        relationship.target,
      ]),
      relationship,
    ])
  );

  return (
    <FullscreenPanel title="Directional Interdependency Matrix">{expanded => <div>
      <div className="matrix-export-actions">
        <button type="button" disabled={!exportCount || exporting} onClick={exportExcel}>
          {exporting ? "Preparing Excel…" : "Download Excel"}
        </button>
        <button type="button" disabled={!exportCount} onClick={() => {
          downloadMatrixFile(new Blob([createMatrixSvg(parameters, relationships)], { type: "image/svg+xml;charset=utf-8" }), "interdependency-matrix.svg");
        }}>Download full matrix image (SVG)</button>
        <label>Rows and columns per page{" "}<select value={rowsPerPage} onChange={event => {
          setRowsPerPage(Number(event.target.value)); setPage(0); setColumnPage(0);
        }}>{[10, 25, 50, 100].map(size => <option key={size} value={size}>{size}</option>)}</select></label>
        <span>Downloads include {exportCount} current {exportCount === 1 ? "parameter" : "parameters"}.</span>
      </div>
      {exportError && <p role="alert">{exportError}</p>}

<div style={{ display: "flex", flexWrap: "wrap", gap: 24, marginBottom: 12 }}>
  <div>
    <strong>Source rows: </strong>
    <button
      type="button"
      disabled={currentPage === 0}
      onClick={() => setPage(currentPage - 1)}
    >
      Previous
    </button>
    {" "}Page {currentPage + 1} of {totalPages}{" "}
    <button
      type="button"
      disabled={currentPage >= totalPages - 1}
      onClick={() => setPage(currentPage + 1)}
    >
      Next
    </button>
  </div>

  <div>
    <strong>Target columns: </strong>
    <button
      type="button"
      disabled={currentColumnPage === 0}
      onClick={() => setColumnPage(currentColumnPage - 1)}
    >
      Previous
    </button>
    {" "}Page {currentColumnPage + 1} of {totalColumnPages}{" "}
    <button
      type="button"
      disabled={currentColumnPage >= totalColumnPages - 1}
      onClick={() => setColumnPage(currentColumnPage + 1)}
    >
      Next
    </button>
  </div>
</div>
      <p>
        Rows are source parameters. Columns are target parameters.
        Arrows indicate increase or decrease direction. Stars show contribution weight (½★ = 10%). Impact counts remain directional counts.
      </p>

      <div
        style={{
          maxHeight: expanded ? "calc(100vh - 280px)" : 600,
          overflow: "auto",
          border: "1px solid #ccc",
        }}
      >
        <table
          style={{
            borderCollapse: "separate",
            borderSpacing: 0,
            width: "max-content",
            fontSize: 18,
          }}
        >
          <thead>
            <tr>
              <th
                style={{
                  position: "sticky",
                  top: 0,
                  left: 0,
                  zIndex: 3,
                  background: "#e8e8e8",
                  padding: 8,
                }}
              >
                Source ↓ / Target →
              </th>

              {visibleColumns.map(parameter => (
                <th
                  key={parameter.value}
                  title={parameterExportLabel(parameter)}
                  style={{
                    position: "sticky",
                    top: 0,
                    background: "#e8e8e8",
                    padding: 8,
                    minWidth: 65,
                    zIndex: 2,
                  }}
                >
                  {parameterExportLabel(parameter)}
                </th>
              ))}
              {IMPACT_COLUMNS.map(column => <th key={column.key} scope="col" style={{ position: "sticky", top: 0, background: "#dbeafe", padding: 8, minWidth: 110, maxWidth: 150, zIndex: 2 }}>{column.label}</th>)}
            </tr>
          </thead>

          <tbody>
            {visibleParameters.map(source => (
              <tr key={source.value}>
                <th
                  title={parameterExportLabel(source)}
                  style={{
                    position: "sticky",
                    left: 0,
                    background: "#f4f4f4",
                    padding: 8,
                    textAlign: "left",
                    zIndex: 1,
                  }}
                >
                  {parameterExportLabel(source)}
                </th>

                {visibleColumns.map(target => {
                  const sameParameter =
                    source.value === target.value;

                  const relationship = relationshipMap.get(
                    JSON.stringify([
                      source.value,
                      target.value,
                    ])
                  );

                  const direction = relationship?.direction;

                  return (
                    <td
                      key={target.value}
                      title={`${parameterExportLabel(source)} → ${parameterExportLabel(target)}${relationship?.weight ? ` · ${weightUnits(relationship.weight) * 10}% contribution` : ""}`}
                      style={{
                        border: "1px solid #ddd",
                        textAlign: "center",
                        minWidth: 65,
                        padding: 6,
		background: sameParameter
          ? "#e5e5e5"
          : "#ffffff",
		color: sameParameter
          ? "#666666"
          : direction === "increase"
                ? "#15803d"
                : direction === "decrease"
                  ? "#dc2626"
                  : "#666666",
		fontWeight: direction ? "bold" : "normal",
		}}                    >
                      {sameParameter
                        ? "—"
                        : direction === "increase"
                          ? "↑"
                          : direction === "decrease"
                            ? "↓"
                            : "–"}
                      {relationship?.weight && <span style={{ display: "block", color: "#92400e", whiteSpace: "nowrap", fontSize: "0.8em" }} aria-label={`${weightUnits(relationship.weight) * 10}% contribution`}>{starRating(weightUnits(relationship.weight))}</span>}
                    </td>
                  );
                })}
                {IMPACT_COLUMNS.map(column => <td key={column.key} style={{ textAlign: "center", background: "#eff6ff", padding: 8, fontWeight: "bold", border: "1px solid #cbd5e1" }}>{metrics.get(source.value)[column.key]}</td>)}
              </tr>
            ))}
          </tbody>
          <tfoot>
            {IMPACT_ROWS.map(row => <tr key={row.key}>
              <th scope="row" style={{ position: "sticky", left: 0, background: "#dbeafe", textAlign: "left", padding: 8, zIndex: 1 }}>{row.label}</th>
              {visibleColumns.map(target => <td key={target.value} style={{ textAlign: "center", background: "#eff6ff", padding: 8, fontWeight: "bold", border: "1px solid #cbd5e1" }}>{metrics.get(target.value)[row.key]}</td>)}
              <td colSpan={4} style={{ background: "#f1f5f9" }} />
            </tr>)}
          </tfoot>
        </table>
      </div>

      <p>
        ↑ Increase direction · ↓ Decrease direction ·
        – No defined direction
      </p>
      <p>Impact totals include all selected parameters, across every page. Propagative influence counts distinct other parameters reached directly or indirectly, excluding the source itself.</p>
    </div>}</FullscreenPanel>
  );
}
