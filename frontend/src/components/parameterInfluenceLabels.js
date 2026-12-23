import { parameterDisplayCode } from "./parameterLabels.js";
// Every parameter gets a callout, even when several occupy the same point.
export function createInfluenceCallouts(points, shortLabels = false) {
  return points.map(point => ({
    id: point.id,
    x: point.outgoing,
    y: point.incoming,
    text: shortLabels ? parameterDisplayCode(point).replace(/^((?:IP|P)\d+)\s+\(.+\)$/, "$1") : point.label,
  }));
}

// Place callout boxes without changing the underlying parameter coordinates.
export function positionInfluenceLabels(items, xRange, yRange, width = 800, height = 500, scale = 1) {
  const occupied = [];
  return items.map(item => {
    const px = (item.x - xRange[0]) / (xRange[1] - xRange[0]) * width;
    const py = (yRange[1] - item.y) / (yRange[1] - yRange[0]) * height;
    const boxWidth = Math.min(260, item.text.length * 6.5 + 12) * scale, boxHeight = 24 * scale;
    let best;
    for (const radius of [38, 65, 95, 130, 170, 215, 260].map(distance => distance * scale)) {
      for (let angle = 0; angle < 16; angle++) {
        const radians = (angle * 22.5 - 45) * Math.PI / 180;
        const ax = Math.cos(radians) * radius, ay = Math.sin(radians) * radius;
        const box = { left: px + ax - boxWidth / 2, right: px + ax + boxWidth / 2, top: py + ay - boxHeight / 2, bottom: py + ay + boxHeight / 2 };
        const outside = Math.max(0, -box.left) + Math.max(0, box.right - width) + Math.max(0, -box.top) + Math.max(0, box.bottom - height);
        const overlap = occupied.reduce((sum, other) => sum + Math.max(0, Math.min(box.right + 4, other.right) - Math.max(box.left - 4, other.left)) * Math.max(0, Math.min(box.bottom + 4, other.bottom) - Math.max(box.top - 4, other.top)), 0);
        const score = outside * 10000 + overlap * 100 + radius;
        if (!best || score < best.score) best = { ax, ay, box, score };
      }
    }
    occupied.push(best.box);
    return { ...item, ax: best.ax, ay: best.ay, box: best.box };
  });
}
