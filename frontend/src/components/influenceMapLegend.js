export const influenceTextScale = 1.5;
export const influenceChartMargins = { l: 85 * influenceTextScale, r: 300 * influenceTextScale, t: 48 * influenceTextScale, b: 85 * influenceTextScale };

export function influenceMapLegend({ quadrants, maxBalance, maxImpact, diameter, colorscale }) {
  const annotations = [], shapes = [];
  const text = (value, x, y, { size = 12, anchor = "left", color = "#172033" } = {}) => {
    annotations.push({ xref: "paper", yref: "paper", x: 1, y: 1, xshift: x * influenceTextScale, yshift: -y * influenceTextScale,
      xanchor: anchor, yanchor: "top", align: "left", showarrow: false, text: value, font: { size: size * influenceTextScale, color } });
  };
  const shape = (type, x, y, width, height, fillcolor, lineColor = fillcolor) => {
    shapes.push({ type, xref: "paper", yref: "paper", xsizemode: "pixel", ysizemode: "pixel", xanchor: 1, yanchor: 1,
      x0: x * influenceTextScale, x1: (x + width) * influenceTextScale,
      y0: -(y + height) * influenceTextScale, y1: -y * influenceTextScale, fillcolor, line: { color: lineColor, width: 1 } });
  };

  text("<b>Color: Influence balance</b>", 26, 6, { size: 15 });
  text("Outgoing − Incoming", 26, 28);
  const blend = (from, to, ratio) => `rgb(${[1, 3, 5].map(i => Math.round(parseInt(from.slice(i, i + 2), 16) * (1 - ratio) + parseInt(to.slice(i, i + 2), 16) * ratio)).join(",")})`;
  const steps = 64;
  for (let i = 0; i < steps; i++) {
    const side = i < steps / 2 ? 0 : 1;
    const color = blend(colorscale[side][1], colorscale[side + 1][1], (i % (steps / 2)) / (steps / 2 - 1));
    shape("rect", 28 + i * 4, 51, 4, 16, color);
  }
  [-maxBalance, -maxBalance / 2, 0, maxBalance / 2, maxBalance].forEach((value, i) => text(String(value), 28 + i * 64, 69, { size: 10, anchor: "center" }));
  text("More influenced", 26, 87, { size: 11, color: "#1641a1" });
  text("Balanced", 156, 87, { size: 11, anchor: "center" });
  text("More influencing", 285, 87, { size: 11, anchor: "right", color: "#bd0024" });

  text("<b>Bubble size: Propagated impact</b>", 26, 119, { size: 15 });
  text("Distinct parameters reached<br>directly or indirectly", 26, 141);
  [...new Set([0, Math.ceil(maxImpact / 4), Math.ceil(maxImpact / 2), maxImpact])].forEach((impact, i) => {
    const x = 56 + i * 66, size = diameter(impact) / influenceTextScale;
    shape("circle", x - size / 2, 232 - size, size, size, "#b8b8b8", "#666666");
    text(String(impact), x, 235, { anchor: "center" });
  });

  text("<b>Quadrant interpretation</b>", 26, 273, { size: 15 });
  [quadrants[1], quadrants[0], quadrants[3], quadrants[2]].forEach((quadrant, i) => {
    const y = 300 + 50 * i;
    shape("rect", 28, y + 3, 20, 33, quadrant.color);
    text(`<b>${quadrant.label}</b><br>${quadrant.description.replace(" · ", "<br>")}`, 57, y);
  });
  text("Medians use connected parameters. Values at<br>the median are counted as low influence.", 26, 511, { size: 11 });
  return { annotations, shapes };
}
