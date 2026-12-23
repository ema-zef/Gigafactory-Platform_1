import { useMemo, useRef, useState } from "react";
import { parameterDisplayCode } from "./parameterLabels.js";
import FullscreenPanel from "./FullscreenPanel.jsx";
import "./ParameterInfluenceMap.css";
import plotlyFactory from "react-plotly.js/factory";
import Plotly from "plotly.js-dist-min";
import { buildParameterInfluence } from "./parameterInfluence.js";
import { currentMatrixParameters } from "./interdependencyMatrix.js";
import { createInfluenceCallouts, positionInfluenceLabels } from "./parameterInfluenceLabels.js";
import { influenceChartMargins, influenceMapLegend, influenceTextScale } from "./influenceMapLegend.js";

// Vite can expose the CommonJS default as either a function or a module object.
const createPlotlyComponent = typeof plotlyFactory === "function"
  ? plotlyFactory
  : plotlyFactory.default;
const Plot = createPlotlyComponent(Plotly);
const quadrants = [
  { key: "receiver", label: "Dependent / Receiver", color: "#cbe5ff", description: "High incoming influence · Low outgoing influence", meaning: "More influenced than influencing" },
  { key: "central", label: "Central / Key Parameter", color: "#fff4c4", description: "High incoming influence · High outgoing influence", meaning: "Highly connected" },
  { key: "low", label: "Low Connectivity", color: "#e5e5e5", description: "Low incoming influence · Low outgoing influence", meaning: "Peripheral parameter" },
  { key: "driver", label: "Driver / Influencer", color: "#d5fad4", description: "Low incoming influence · High outgoing influence", meaning: "More influencing than influenced" },
];
const config = { displaylogo: false, responsive: true, toImageButtonOptions: { filename: "parameter-influence-map", width: null, height: null, scale: 2 } };
const colorscale = [[0, "#1255d9"], [0.5, "#ffffff"], [1, "#e60025"]];
const escapePlotText = text => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export default function ParameterInfluenceMap({ parameters, relationships }) {
  const [selectedId, setSelectedId] = useState("");
  const [showLabels, setShowLabels] = useState(true);
  const [chartSize, setChartSize] = useState({ width: 800 * influenceTextScale, height: 500 * influenceTextScale });
  const chartObserver = useRef(null);
  const measureChart = (_figure, graph) => {
    if (!graph.clientWidth || !graph.clientHeight) return;
    const next = { width: Math.max(200, graph.clientWidth - influenceChartMargins.l - influenceChartMargins.r), height: Math.max(200, graph.clientHeight - influenceChartMargins.t - influenceChartMargins.b) };
    setChartSize(previous => previous.width === next.width && previous.height === next.height ? previous : next);
  };
  const stopObservingChart = () => {
    chartObserver.current?.disconnect();
    chartObserver.current = null;
  };
  const initializeChart = (figure, graph) => {
    measureChart(figure, graph);
    stopObservingChart();
    if (typeof ResizeObserver === "undefined") return;
    let wasHidden = !graph.clientWidth || !graph.clientHeight;
    chartObserver.current = new ResizeObserver(() => {
      const visible = Boolean(graph.clientWidth && graph.clientHeight);
      if (visible && wasHidden) {
        // Reopening the outer matrix changes the plot size without resizing the window.
        measureChart(null, graph);
        Plotly.Plots.resize(graph).catch(() => {});
      }
      wasHidden = !visible;
    });
    chartObserver.current.observe(graph);
  };
  const { points, outgoingMedian, incomingMedian, edgeCount } = useMemo(
    () => buildParameterInfluence(currentMatrixParameters(parameters), relationships),
    [parameters, relationships]
  );
  const selected = points.find(point => point.id === selectedId);

  if (!edgeCount) {
    return (
      <FullscreenPanel title="Parameter Influence Map">{() =>
        <p>Define a relationship between two matrix parameters to populate the map.</p>
      }</FullscreenPanel>
    );
  }

  const maxX = Math.max(...points.map(point => point.outgoing));
  const maxY = Math.max(...points.map(point => point.incoming));
  const maxBalance = Math.max(1, ...points.map(point => Math.abs(point.balance)));
  const maxImpact = Math.max(...points.map(point => point.impact));
  const diameter = impact => Math.max(8, 52 * Math.sqrt(impact / maxImpact));
  const codes = new Map(points.map(point => [point.id, parameterDisplayCode(point)]));
  const xRange = [-0.5, maxX + Math.max(0.8, maxX * 0.12)];
  const yRange = [-0.5, maxY + Math.max(0.8, maxY * 0.12)];

  // Keep exact coordinates and draw every parameter label, including ties.
  const positions = new Map();
  for (const point of points) {
    const position = JSON.stringify([point.outgoing, point.incoming]);
    const group = positions.get(position) ?? [];
    group.push(point);
    positions.set(position, group);
  }
  const callouts = createInfluenceCallouts(points, true);
  const labels = new Map(callouts.map(callout => [callout.id, callout.text]));
  const plotPoints = [...positions.values()].flatMap(group => {
    const ordered = [...group].sort((a, b) => b.impact - a.impact);
    const visible = group.includes(selected) ? selected : ordered.at(-1);
    return [...ordered.filter(point => point !== visible), visible];
  });

  const data = [{
    type: "scatter",
    mode: "markers",
    x: plotPoints.map(point => point.outgoing),
    y: plotPoints.map(point => point.incoming),
    text: plotPoints.map(point => escapePlotText(labels.get(point.id) ?? "")),
    textposition: "top center",
    textfont: { size: 11 * influenceTextScale, color: "#172033" },
    customdata: plotPoints.map(point => [
      escapePlotText(point.label),
      point.balance,
      point.impact,
      quadrants.find(quadrant => quadrant.key === point.quadrant).label,
    ]),
    hovertemplate: "<b>%{customdata[0]}</b><br>Outgoing %{x} · Incoming %{y}<br>"
      + "Balance %{customdata[1]} · Propagated impact %{customdata[2]}<br>"
      + "%{customdata[3]}<extra></extra>",
    marker: {
      size: plotPoints.map(point => diameter(point.impact)),
      color: plotPoints.map(point => point.balance),
      cmin: -maxBalance,
      cmax: maxBalance,
      colorscale,
      showscale: false,
      colorbar: { title: { text: "Balance" }, thickness: 14 },
      opacity: 0.9,
      line: {
        color: plotPoints.map(point => point === selected ? "#111827" : "#64748b"),
        width: plotPoints.map(point => point === selected ? 3 : 1),
      },
    },
  }];

  const shapes = quadrants.map(({ key, color }) => {
    const highX = key === "central" || key === "driver";
    const highY = key === "central" || key === "receiver";
    return {
      type: "rect", layer: "below", fillcolor: color, line: { width: 0 },
      x0: highX ? outgoingMedian : xRange[0], x1: highX ? xRange[1] : outgoingMedian,
      y0: highY ? incomingMedian : yRange[0], y1: highY ? yRange[1] : incomingMedian,
    };
  });
  const threshold = { type: "line", line: { color: "#475569", dash: "dash", width: 1 } };
  shapes.push(
    { ...threshold, x0: outgoingMedian, x1: outgoingMedian, yref: "paper", y0: 0, y1: 1 },
    { ...threshold, y0: incomingMedian, y1: incomingMedian, xref: "paper", x0: 0, x1: 1 }
  );

  const annotations = quadrants.map(quadrant => {
    const right = quadrant.key === "central" || quadrant.key === "driver";
    const upper = quadrant.key === "central" || quadrant.key === "receiver";
    return {
      xref: "paper", yref: "paper", x: right ? 0.99 : 0.01, y: upper ? 0.99 : 0.01,
      xanchor: right ? "right" : "left", yanchor: upper ? "top" : "bottom",
      align: right ? "right" : "left", showarrow: false,
      text: `<b>${quadrant.label}</b><br>${quadrant.description.replace(" · ", "<br>")}`,
      font: { size: 12 * influenceTextScale, color: quadrant.key === "receiver" ? "#103b85" : quadrant.key === "central" ? "#885000" : "#22332a" },
      bgcolor: "rgba(255,255,255,0.55)", borderpad: 4 * influenceTextScale,
    };
  });
  annotations.push(
    { x: outgoingMedian, y: 1, yref: "paper", text: `Median outgoing = ${outgoingMedian}`, showarrow: true, ax: 0, ay: -28 * influenceTextScale, font: { size: 12 * influenceTextScale }, arrowcolor: "#475569" },
    { y: incomingMedian, x: 1, xref: "paper", text: `Median incoming = ${incomingMedian}`, showarrow: false, xanchor: "right", yshift: 12 * influenceTextScale, font: { size: 12 * influenceTextScale }, bgcolor: "rgba(255,255,255,0.8)" }
  );
  if (showLabels) {
    positionInfluenceLabels(callouts, xRange, yRange, chartSize.width, chartSize.height, influenceTextScale).forEach(({ x, y, text, ax, ay }) => {
      annotations.push({
        x, y, text: escapePlotText(text),
        showarrow: true, arrowhead: 0, arrowwidth: 1, arrowcolor: "#64748b", ax, ay,
        bgcolor: "rgba(255,255,255,0.94)", bordercolor: "#aeb7c2", borderwidth: 1, borderpad: 3 * influenceTextScale,
        font: { size: 11 * influenceTextScale, color: "#172033" },
      });
    });
  }
  const legend = influenceMapLegend({ quadrants, maxBalance, maxImpact, diameter, colorscale });

  return (
    <FullscreenPanel title="Parameter Influence Map" showTitle={false}>{expanded => <>
      <div className="influence-map-title">
        <h2>Parameter Influence Map</h2>
        <p>Position, color and size show each connected parameter’s role in the current scenario (n = {points.length})</p>
      </div>
      <div className="influence-map-controls">
        <label>Inspect parameter{" "}
          <select value={selected?.id ?? ""} onChange={event => setSelectedId(event.target.value)}>
            <option value="">Select a parameter</option>
            {points.map(point => <option key={point.id} value={point.id}>{codes.get(point.id)} · {point.label}</option>)}
          </select>
        </label>
        <label><input type="checkbox" checked={showLabels} onChange={event => setShowLabels(event.target.checked)} /> Show labels</label>
        <span>{edgeCount} relationships</span>
      </div>
      {selected && <p aria-live="polite" className="influence-map-selection">
        <strong>{codes.get(selected.id)} · {selected.label}</strong> · {quadrants.find(quadrant => quadrant.key === selected.quadrant).label}
        {" · Outgoing "}{selected.outgoing} · Incoming {selected.incoming} · Balance {selected.balance} · Propagated impact {selected.impact}
      </p>}
      <div className="influence-map-layout">
        <div className="influence-map-chart">
          <Plot data={data} layout={{
            autosize: true,
            uirevision: JSON.stringify([outgoingMedian, incomingMedian, maxX, maxY]),
            margin: influenceChartMargins,
            font: { family: "Arial, sans-serif", size: 12 * influenceTextScale, color: "#172033" },
            hoverlabel: { font: { size: 13 * influenceTextScale } },
            plot_bgcolor: "white", paper_bgcolor: "white",
            xaxis: { title: { text: "<b>Outgoing influence</b><br>(Number of other parameters this parameter impacts)", font: { size: 14 * influenceTextScale }, standoff: 15 * influenceTextScale }, range: xRange, tickformat: "d", dtick: Math.max(1, Math.ceil(maxX / 12)), zeroline: false, gridcolor: "rgba(100,116,139,0.1)", showline: true, mirror: true, linecolor: "#475569" },
            yaxis: { title: { text: "<b>Incoming influence</b><br>(Number of parameters that impact this parameter)", font: { size: 14 * influenceTextScale }, standoff: 12 * influenceTextScale }, range: yRange, tickformat: "d", dtick: Math.max(1, Math.ceil(maxY / 12)), zeroline: false, gridcolor: "rgba(100,116,139,0.1)", showline: true, mirror: true, linecolor: "#475569" },
            shapes: [...shapes, ...legend.shapes], annotations: [...annotations, ...legend.annotations],
          }} config={config} useResizeHandler onInitialized={initializeChart} onUpdate={measureChart} onPurge={stopObservingChart}
            style={{ width: "100%", minWidth: 720 * influenceTextScale, height: expanded ? "calc(100vh - 245px)" : 650 * influenceTextScale, minHeight: 650 * influenceTextScale }}
            onClick={({ points: hits }) => {
              const point = plotPoints[hits[0]?.pointIndex];
              if (point) setSelectedId(point.id);
            }}
          />
        </div>
          <details className="influence-legend-card influence-parameter-key"><summary>Parameter label key</summary>
            <p>Every parameter has its own label and leader line, including parameters sharing the same coordinates. Select a parameter above to inspect it.</p>
            <ul>{points.map(point => <li key={point.id}><strong>{codes.get(point.id)}</strong> {point.label}</li>)}</ul>
          </details>
      </div>
    </>}</FullscreenPanel>
  );
}
