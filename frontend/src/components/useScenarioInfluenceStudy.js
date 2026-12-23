import { useEffect, useState } from "react";
import { currentJointResult } from "./latestJointResult.js";
import { appendInfluenceCases } from "./parameterChangeInfluence.js";
import { reviewProductStateReference } from "./scientificParameterOptions.js";
import { evaluateScenarioAgainstR0, reconstructReferenceParameters, inspectR0Recovery } from "./scenarioInfluenceStudy.js";

const key = "commonR0InfluenceStudy:v1";
function restore(storage) {
  try {
    const value = JSON.parse(storage.getItem(key));
    return value?.id && value?.referenceScenarioId && Array.isArray(value.parameters) && Array.isArray(value.cases) ? value : null;
  } catch { return null; }
}

export function useScenarioInfluenceStudy({ referenceScenario, storage, snapshot, snapshotKey, jointContextKey, simulationCase, scenarioName, master, busy }) {
  const [study, setStudy] = useState(() => restore(storage));
  const [caseName, setCaseName] = useState("");
  const [latestJointResult, setLatestJointResult] = useState(null);
  const [feedback, setFeedback] = useState(null);
  const [includeUnassignedR0, setIncludeUnassignedR0] = useState(true);
  useEffect(() => {
    try { storage.setItem(key, JSON.stringify(study)); }
    catch (error) {
      console.warn("Could not persist the R0 comparison session:", error);
      // The in-memory study remains usable even if session storage is full.
    }
  }, [storage, study]);
  const selected = referenceScenario?.source === "saved";
  const active = selected && study?.referenceScenarioId === referenceScenario.id ? study : null;
  const ready = !!active && !busy && snapshot?.snapshotKey === snapshotKey && snapshot.ready;
  const unresolvedSourceCount = ready ? snapshot.unresolvedSourceCount ?? 0 : 0;
  const productStateReference = ready ? reviewProductStateReference(snapshot.parameters ?? [], active.parameters) : [];
  const pendingJointPoint = currentJointResult(latestJointResult, snapshot, jointContextKey, ready);
  function initialize() {
    try {
      if (!selected || busy) return;
      if (study?.cases.length && !window.confirm("Start a new frozen R0 comparison? This replaces the existing comparison points.")) return;
      const parameters = reconstructReferenceParameters(referenceScenario.routeSnapshot, master, {includeUnassigned:includeUnassignedR0});
      if (!parameters.length) throw new Error("No eligible reference parameters are available.");
      const next = { id: crypto.randomUUID(), referenceScenarioId: referenceScenario.id, name: referenceScenario.name, frozenAt: new Date().toISOString(), includeUnassigned:includeUnassignedR0, parameters, cases: [] };
      setStudy(next);
      setFeedback({ message: "R0 frozen. Load any simulation scenario, then plot it as-is or capture a parameter-change case." });
    } catch (error) { setFeedback({ error: error.message }); }
  }
  function capture(points = [null], latest = snapshot) {
    try {
      if (!active || busy || latest?.snapshotKey !== snapshotKey || !latest.ready) throw new Error("Wait for the current route to load and freeze a saved R0 before capturing points.");
      const source = scenarioName || "Current unsaved route";
      const descriptions = points.map((point, index) => {
        const variant = point?.scenarioName || caseName.trim() || (point?.captureType === "joint" ? "Joint scientific result" : point ? "Parameter-change variant" : "As-is");
        const name = `${source} · ${variant}${points.length > 1 ? ` (${index + 1})` : ""}`;
        return evaluateScenarioAgainstR0({ reference: active, snapshot: latest, simulationCase, captured: point, name });
      });
      setStudy(previous => previous?.id !== active.id ? previous : { ...previous, cases: appendInfluenceCases(previous.cases, descriptions, "S", previous.id) });
      const exclusions = descriptions.reduce((total, point) => total + (point.excludedRelationshipGroups?.length ?? 0) + (point.ignoredRelationshipGroupCount ?? 0), 0);
      const restricted = descriptions.filter(point => point.comparisonIssues?.length || point.unavailableObjectiveCount).length;
      setFeedback({ message: `${descriptions.length} scenario point${descriptions.length === 1 ? "" : "s"} added against ${active.name} (R0).${exclusions ? ` Restricted comparison: ${exclusions} affected relationship group(s). Historical or unavailable target groups were excluded. Saved relationships are unchanged.` : ""}${restricted ? ` ${restricted} point(s) use only complete common pathways; see unmatched parameters, omitted objectives and retained original objective weight in their comparison basis.` : ""}` });
      return true;
    } catch (error) {
      let referenceIssues = error.referenceIssues;
      if (referenceIssues?.length) {
        try {
          const reconstructed = reconstructReferenceParameters(referenceScenario.routeSnapshot, master, {includeUnassigned:includeUnassignedR0});
          referenceIssues = inspectR0Recovery(referenceIssues, reconstructed, latest.parameters);
        } catch {
          referenceIssues = referenceIssues.map(issue => ({...issue, recovery:"Could not inspect current R0 records. Reload the reference scenario and verify its configuration."}));
        }
      }
      setFeedback({ error: error.message, referenceIssues, blockedRequired: error.blockedRequired, referenceId: active?.id, snapshotFingerprint: JSON.stringify(latest) });
      return false;
    }
  }
  function captureLatestJoint() {
    if (!pendingJointPoint) {
      setFeedback({ error: "Calculate simultaneous impact for the current route and matrix before plotting a joint result." });
      return false;
    }
    // Same capture function, study id, frozen reference and cases array as
    // Plot current scenario as-is. Do not copy the local ΔP to an R0 point.
    if (!capture([pendingJointPoint])) return false;
    setLatestJointResult(null);
    return true;
  }
  function remove(id) { setStudy(previous => previous?.id === active?.id ? { ...previous, cases: previous.cases.filter(point => point.id !== id) } : previous); }
  function clear() { if (active && window.confirm("Clear all plotted cases? R0 will remain frozen.")) setStudy(previous => previous?.id === active.id ? { ...previous, cases: [] } : previous); }
  const currentFeedback = feedback?.referenceIssues && (feedback.referenceId !== active?.id || feedback.snapshotFingerprint !== JSON.stringify(snapshot)) ? null : feedback;
  return { selected, active, ready, unresolvedSourceCount, productStateReference, busy, caseName, setCaseName, includeUnassignedR0, setIncludeUnassignedR0, feedback: currentFeedback, initialize, capture, pendingJointPoint, captureLatestJoint, setLatestJointResult, remove, clear, scenarioName, previousStudy: !!study };
}
