import { normalizeMatrixRelationships } from "./interdependencyMatrix.js";
import { buildParameterInfluence } from "./parameterInfluence.js";

export const IMPACT_COLUMNS = [
  { key: "outgoing", label: "Number of impacts" },
  { key: "increase", label: "Increase impacts" },
  { key: "decrease", label: "Decreasing impact" },
  { key: "propagated", label: "Propagative influence" },
];
export const IMPACT_ROWS = [
  { key: "incoming", label: "Is impacted by" },
  { key: "incomingIncrease", label: "Impacted by increase" },
  { key: "incomingDecrease", label: "Impacted by decrease" },
];

export function buildMatrixMetrics(parameters, relationships) {
  const metrics = new Map(parameters.map(parameter => [parameter.value, {
    outgoing: 0, increase: 0, decrease: 0, propagated: 0,
    incoming: 0, incomingIncrease: 0, incomingDecrease: 0,
  }]));
  const edges = normalizeMatrixRelationships(relationships).filter(edge => metrics.has(edge.source) && metrics.has(edge.target));
  for (const edge of edges) {
    const source = metrics.get(edge.source), target = metrics.get(edge.target);
    source.outgoing += 1;
    target.incoming += 1;
    if (edge.direction === "increase") { source.increase += 1; target.incomingIncrease += 1; }
    else { source.decrease += 1; target.incomingDecrease += 1; }
  }
  for (const point of buildParameterInfluence(parameters, edges).points) metrics.get(point.id).propagated = point.impact;
  return { edges, metrics };
}
