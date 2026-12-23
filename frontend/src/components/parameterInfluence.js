import { normalizeMatrixRelationships } from "./interdependencyMatrix.js";

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function buildParameterInfluence(parameters, relationships) {
  const nodes = new Map(parameters.map(({ value, label, code }) => [
    value, { id: value, label, ...(code ? { code } : {}), targets: [], incoming: 0 },
  ]));
  let edgeCount = 0;
  for (const { source, target } of normalizeMatrixRelationships(relationships)) {
    if (!nodes.has(source) || !nodes.has(target)) continue;
    nodes.get(source).targets.push(target);
    nodes.get(target).incoming += 1;
    edgeCount += 1;
  }

  // Use the same connected population for plotting and both median thresholds.
  const connected = [...nodes.values()].filter(node => node.targets.length > 0 || node.incoming > 0);
  const outgoingMedian = median(connected.map(node => node.targets.length));
  const incomingMedian = median(connected.map(node => node.incoming));

  const points = connected.map(({ id, label, code, targets, incoming }) => {
    const reached = new Set([id]);
    const pending = [id];
    while (pending.length) {
      for (const target of nodes.get(pending.pop()).targets) {
        if (reached.has(target)) continue;
        reached.add(target);
        pending.push(target);
      }
    }

    const outgoing = targets.length;
    const highOutgoing = outgoing > outgoingMedian;
    const highIncoming = incoming > incomingMedian;
    const quadrant = highOutgoing
      ? (highIncoming ? "central" : "driver")
      : (highIncoming ? "receiver" : "low");
    return {
      id, label, ...(code ? { code } : {}), outgoing, incoming, quadrant,
      balance: outgoing - incoming,
      impact: reached.size - 1,
    };
  });

  return { points, outgoingMedian, incomingMedian, edgeCount };
}
