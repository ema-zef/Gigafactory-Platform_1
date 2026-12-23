// A pending joint calculation belongs to the exact route, matrix and KPI
// context in which it was calculated. No stored or stale preview is guessed.
export function currentJointResult(latest, snapshot, contextKey, ready) {
  if (!ready || !latest || !snapshot || latest.contextKey !== contextKey ||
      latest.snapshotFingerprint !== JSON.stringify(snapshot)) return null;
  const point = latest.point;
  if (point?.captureType !== "joint" || !Array.isArray(point.changes) ||
      point.changes.length < 2 || new Set(point.changes.map(input => input.id)).size !== point.changes.length ||
      !point.basis?.objectives?.length) return null;
  return point;
}
