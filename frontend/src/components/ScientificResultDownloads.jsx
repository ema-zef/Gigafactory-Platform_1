import { useRef, useState } from "react";
import { downloadMatrixFile } from "./matrixExport.js";
import { downloadScientificWorkbook } from "./scientificResultExport.js";

export function ResultsDownload({ sheets, filename, label = "Download results tables (Excel)" }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return <div style={{margin: "8px 0"}}><button type="button" disabled={busy} onClick={async () => {
    setBusy(true); setError("");
    try { await downloadScientificWorkbook(sheets(), filename); } catch (e) { setError(`Download failed: ${e.message}`); } finally { setBusy(false); }
  }}>{busy ? "Preparing Excel…" : label}</button>{error && <p role="alert">{error}</p>}</div>;
}

// Serialize the actual rendered plot, retaining the selected parameter, marks,
// axis ranges, titles and colours. Explicit dimensions make the SVG standalone.
export function FigureDownload({ children, filename, enabled = true }) {
  const container = useRef(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function download(format) {
    setError(""); setBusy(true);
    let url;
    try {
      const svg = container.current.querySelector("svg").cloneNode(true);
      const [, , width, height] = svg.getAttribute("viewBox").split(/\s+/).map(Number);
      svg.setAttribute("width", width); svg.setAttribute("height", height);
      svg.setAttribute("font-family", "Arial, sans-serif");
      svg.removeAttribute("style");
      const background = document.createElementNS("http://www.w3.org/2000/svg", "rect");
      background.setAttribute("width", width); background.setAttribute("height", height); background.setAttribute("fill", "white");
      svg.insertBefore(background, svg.firstChild);
      const blob = new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml;charset=utf-8" });
      if (format === "svg") downloadMatrixFile(blob, `${filename}.svg`);
      else {
        url = URL.createObjectURL(blob);
        const img = new Image(); img.src = url;
        await img.decode();
        const canvas = document.createElement("canvas"); canvas.width = width * 3; canvas.height = height * 3;
        canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
        const png = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
        if (!png) throw new Error("Could not render PNG");
        downloadMatrixFile(png, `${filename}.png`);
      }
    } catch (e) { setError(`Download failed: ${e.message}`); } finally { if (url) URL.revokeObjectURL(url); setBusy(false); }
  }
  return <div><div ref={container}>{children}</div>{enabled && <div style={{margin: "8px 0", display: "flex", gap: 8}}><button type="button" disabled={busy} onClick={() => download("svg")} aria-label={`Download ${filename} SVG`}>Download figure (SVG)</button><button type="button" disabled={busy} onClick={() => download("png")} aria-label={`Download ${filename} PNG`}>Download figure (PNG)</button></div>}{error && <p role="alert">{error}</p>}</div>;
}
