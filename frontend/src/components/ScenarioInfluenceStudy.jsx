import ParameterChangeInfluenceMap from "./ParameterChangeInfluenceMap.jsx";

export default function ScenarioInfluenceStudy({ controller, reference }) {
  const { active, selected, ready, unresolvedSourceCount, productStateReference = [], busy, caseName, setCaseName, includeUnassignedR0, setIncludeUnassignedR0, feedback, initialize, capture, pendingJointPoint, captureLatestJoint, remove, clear, scenarioName, previousStudy } = controller;
  if (!selected) return previousStudy ? <p role="status">A frozen scenario comparison is retained in this session. Select its saved R0 again to resume it.</p> : null;
  return <section aria-label="Common R0 scenario comparison" style={{ marginTop: 24 }}>
    <h3>Scenario comparison against R0</h3>
    <p>Reference scenario (R0): <strong>{reference.name}</strong></p>
    <label style={{display:"block",margin:"8px 0"}}><input type="checkbox" checked={includeUnassignedR0} onChange={event=>setIncludeUnassignedR0(event.target.checked)} /> Include configured R0 values even when not selected in R0's matrix (reference values only)</label>
    {active && <p>This setting applies only when reconstructing R0. {active.includeUnassigned ? "Frozen R0 includes configured reference values." : "This frozen R0 uses its originally eligible parameters."} Current matrix eligibility is unchanged.</p>}
    {!active ? <>
      <p>Historical scientific parameter values are not available in older scenario snapshots. Reconstruct the reference from today's configurator values and saved overrides, then freeze it for this session. This is not a historical measurement.</p>
      <button type="button" disabled={busy || !reference.routeSnapshot} onClick={initialize}>Freeze reconstructed R0</button>
      {!reference.routeSnapshot && <p>Reload this scenario using Load as Reference (R0) to retrieve its configuration.</p>}
      {previousStudy && <p>Starting a different R0 study replaces the previous comparison.</p>}
    </> : <>
      <p role="status">Frozen reference: reconstructed from configurator values and saved overrides · {new Date(active.frozenAt).toLocaleString()} · {active.cases.length} plotted cases.</p>
      <p>Working from <strong>{scenarioName || "Current unsaved route"}</strong>. Each case uses its own matrix and objective model, compared with frozen R0 values. Older scenarios without historical parameter values use current configurator records at capture. Load another saved scenario without losing these points.</p>
      {productStateReference.length>0 && <details open>
        <summary>SEI and CEI — frozen R0 reference check</summary>
        <table className="results-table"><thead><tr><th>Parameter</th><th>Current product value</th><th>Frozen R0 value</th><th>Reference check</th></tr></thead><tbody>
          {productStateReference.map(row=><tr key={row.id}><th>{row.field}</th><td>{row.currentValue ?? "Not numeric"} {row.unit}</td><td>{row.referenceValue ?? "Unavailable"} {row.unit}</td><td>{row.status}{row.referenceRecord!==null && ` (product record ${row.referenceRecord})`}</td></tr>)}
        </tbody></table>
        <p>These are the values in the existing frozen R0, not live substitutes. Local scientific analysis uses the current product. A missing R0 match must be verified before plotting a comparison that requires it; reconstruct R0 only if you intend to start a new comparison.</p>
      </details>}
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "end", gap: 12 }}>
        <label>Case name (optional)<br /><input value={caseName} onChange={event => setCaseName(event.target.value)} placeholder="e.g. Formation optimization" /></label>
        <button type="button" disabled={!ready || unresolvedSourceCount > 0} onClick={() => capture()}>Plot current scenario as-is</button>
        <button type="button" disabled={!ready || !pendingJointPoint} onClick={captureLatestJoint}>Plot latest joint result</button>
        <button type="button" disabled={busy} onClick={initialize}>Reconstruct R0 and start over</button>
      </div>
      {!ready && <p role="status">Waiting for the current route and its configuration records.</p>}
      {unresolvedSourceCount > 0 && <p role="alert">As-is comparison paused. Restore or remove required sources in Review unavailable influences. A calculated controlled-input variant can still be checked against R0.</p>}
      {ready && (pendingJointPoint || !unresolvedSourceCount) && <p role="status">{pendingJointPoint ? `Joint result ready: ${pendingJointPoint.changes.map(input => input.label).join(" + ")}. It will be added to the same map below, against this R0.` : "Run Calculate simultaneous impact to prepare the next joint result for this plot."}</p>}
      <p>Relationships with absent targets are excluded. If a current target has a required unavailable source, restore it or confirm its removal in the Hybrid Interdependency Matrix before comparing. As-is comparisons evaluate only complete common numeric pathways. If an objective is excluded, its original importance is not redistributed. Restricted points describe retained contributions, not whole-scenario performance. Single-parameter variants require their full numeric model. Joint results require every selected input and objective to have a complete common pathway; unrelated incomplete pathways may be excluded and disclosed.</p>
      <p>Use the existing single or simultaneous parameter analysis capture controls to add named variants. The shared map uses the absolute new input values shown in those previews, even if the loaded KPI case contains different values. Local scientific previews remain route-relative. Where scenario objective importance was not saved, as-is points use equal importance by default. Advanced calibrated responses cannot be rebased automatically. The comparison is session-only and does not alter saved scenarios or simulate KPI changes.</p>
    </>}
    {feedback && <p role={feedback.error ? "alert" : "status"} style={feedback.error ? { color: "#b91c1c", overflowWrap: "anywhere" } : undefined}>{feedback.error || feedback.message}</p>}
    {feedback?.referenceIssues?.length > 0 && <section aria-label="Review R0 reference pathways" style={{margin:"12px 0"}}>
      <h4>Review R0 reference pathways</h4>
      <p>The parameters below are required by the current scientific model. They are shown here for diagnosis only. A missing R0 match does not mean the current relationship is invalid.</p>
      <div style={{overflowX:"auto"}}><table className="results-table"><thead><tr><th>Required parameter</th><th>Current / variant value</th><th>Frozen R0 value</th><th>Blocked objective/input</th><th>Specific problem</th><th>Resolution</th></tr></thead><tbody>
        {feedback.referenceIssues.map(issue=><tr key={issue.id}>
          <th>{issue.label}</th><td>{issue.current ?? "Unavailable"} {issue.unit}</td><td>{issue.reference ?? "Unavailable"} {issue.unit}</td>
          <td>{issue.affected.map(item=>item.label).join("; ")}</td><td>{issue.reason}</td>
          <td>{issue.resolution}<br />{issue.recovery}{issue.reconstructedValue != null && <> Today's configured value: {issue.reconstructedValue} {issue.reconstructedUnit}.</>}</td>
        </tr>)}
      </tbody></table></div>
      <p>Reconstructing R0 starts a new comparison and requires confirmation if points are already plotted. If a matching reference value is missing, verify the documented value in the reference configuration and reconstruct R0, or choose a compatible saved reference. If a relationship is genuinely not required, remove it explicitly from the current matrix draft and recalculate. No missing reference is filled automatically.</p>
    </section>}
    {active && <ParameterChangeInfluenceMap cases={active.cases} referenceId={active.id} commonReferenceName={active.name} commonReferenceFrozenAt={active.frozenAt} onRemove={remove} onClear={clear} />}
  </section>;
}
