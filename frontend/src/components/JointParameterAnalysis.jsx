import { useRef, useState } from "react";
import { incomingGroups } from "./matrixWeights.js";
import { isUnweightedLegacyGroup } from "./matrixWeightValidation.js";
import { numericReference, evaluateScientificResponses, objectiveImportance } from "./scientificWeights.js";
import { ImportanceInput, ImportanceSummary } from "./ObjectiveImportance.jsx";
import { processObjective } from "./automaticInfluence.js";
import { discoverJointInfluence, propagateJointInfluence } from "./jointInfluence.js";
import { resolveParameterVariation, variationTypeLabel } from "./parameterVariation.js";
import InfluenceBatch from "./InfluenceBatch.jsx";
import { kpiParameterChanges } from "./kpiParameterCase.js";
import { captureScientificMonteCarlo } from "./scientificMonteCarlo.js";
import { parameterExportLabel } from "./parameterLabels.js";
import { scientificParameterName, inheritElectrodeRelationships, originalElectrodeRelationship } from "./electrodeInfluence.js";
import { buildLocalScientificSelection } from "./scientificParameterOptions.js";
import ScientificParameterSelect from "./ScientificParameterSelect.jsx";
import { isSensitivityCategory, sensitivityCategories, sensitivityLabel } from "./relationshipSensitivity.js";
import { formatResponse } from "./TargetResponseValues.jsx";
import { comparisonBasis, influencePoint, influenceRegions } from "./parameterChangeInfluence.js";
import { ResultsDownload } from "./ScientificResultDownloads.jsx";
import { calculatedResultSheets, jointResultTableRows } from "./scientificResultExport.js";

const initialRow=id=>({id,parameter:"",mode:"percent",value:""});
const fmt=value=>Number(value.toPrecision(6)).toString();

export default function JointParameterAnalysis({relationships:liveRelationships,parameterById:liveParameters,models={},onSensitivityChange,open,setOpen,onCapture,referenceId,commonReferenceActive=false,onLatestJointResult=null}) {
  const [rows,setRows]=useState(()=>[initialRow(1),initialRow(2)]);
  const [nextRow,setNextRow]=useState(3);
  const [settings,setSettings]=useState({});
  const [result,setResult]=useState(null);
  const [error,setError]=useState("");
  const [scenarioName, setScenarioName] = useState("");
  const [queued, setQueued] = useState([]);
  const [plotNotice, setPlotNotice] = useState("");
  const nextQueuedId = useRef(1);

  const {scope, options, resolutionRequired}=buildLocalScientificSelection(liveRelationships,liveParameters,rows.map(row=>row.parameter));
  const relationships=scope.inheritanceEdges, parameterById=scope.eligible;
  const name=id=>parameterById.has(id)?scientificParameterName(parameterById.get(id)):id;
  const fullName=id=>parameterById.has(id)?parameterExportLabel(parameterById.get(id)):id;
  const optionsById=new Map(options.map(option=>[option.value,option]));
  const missingSelection=rows.some(row=>row.parameter&&!optionsById.has(row.parameter));
  if(missingSelection){
    setRows(previous=>previous.map(row=>row.parameter&&!optionsById.has(row.parameter)?{...row,parameter:"",value:""}:row));
    setResult(null);setError("");
  }
  const unavailableInputs=rows.filter(row=>row.parameter&&(!optionsById.has(row.parameter)||optionsById.get(row.parameter).scientificIssue));
  const roots=rows.map(row=>row.parameter).filter(id=>optionsById.has(id)&&parameterById.has(id)&&!optionsById.get(id).scientificIssue);
  const groups=[...incomingGroups(inheritElectrodeRelationships(relationships,parameterById,roots))].filter(([target,edges])=>!roots.includes(target)&&!isUnweightedLegacyGroup(edges)&&parameterById.has(target)&&!parameterById.get(target).legacy&&edges.every(e=>parameterById.has(e.source)&&!parameterById.get(e.source).legacy));
  const plan = discoverJointInfluence(groups,roots,parameterById);
  const inheritedActive = plan.affected.some(([target, edges]) => edges.some(edge => edge.inheritedFrom && plan.isActive(target, edge)));
  const scale=id=>{
    const ref=numericReference(parameterById.get(id)?.referenceValue);
    return ref>0?ref:numericReference(referenceId ? models[id]?.reference : settings[id]?.reference??models[id]?.reference);
  };
  const importance=objectiveImportance(plan.objectives,id=>settings[id]?.lambda);
  const activeEdges=plan.affected.flatMap(([target, edges])=>edges.filter(edge=>plan.isActive(target, edge)));
  const unassigned=activeEdges.filter(edge=>!isSensitivityCategory(edge.sensitivity_category));
  const scaleIds=[...new Set([...roots,...activeEdges.flatMap(edge=>[edge.source,edge.target])])].filter(id=>!(numericReference(parameterById.get(id)?.referenceValue)>0));
  const badScales=scaleIds.filter(id=>!(scale(id)>0));
  const missingBaselines=plan.objectives.filter(([id])=>numericReference(parameterById.get(id)?.referenceValue)===null);
  const referenceData=[...new Set([...groups.flatMap(([id,edges])=>[id,...edges.map(edge=>edge.source)]),...roots])].sort().map(id=>[id,parameterById.get(id)?.referenceValue,scale(id)]);
  const signature=JSON.stringify([rows,groups,settings,referenceData]);
  const variations=rows.map(row=>{
    const option=optionsById.get(row.parameter);
    try { if(option&&!option.scientificIssue) return resolveParameterVariation(option.referenceValue,row.value,row.mode); } catch { /* Await valid user input. */ }
    return null;
  });
  const batchBlocked=resolutionRequired||unavailableInputs.length>0||roots.length<2||roots.length!==rows.length||new Set(roots).size!==roots.length||!importance.valid||unassigned.length>0||badScales.length>0||missingBaselines.length>0;
  const blocked=batchBlocked||variations.some(value=>!value);
  const clearResult=()=>{setResult(null);setError("");setPlotNotice("");onLatestJointResult?.(null);};
  function editRow(id,changes){setRows(previous=>previous.map(row=>row.id===id?{...row,...changes}:row));clearResult();}
  function editSetting(id,key,value){setSettings(previous=>({...previous,[id]:{...previous[id],[key]:value}}));clearResult();}
  function resetImportance(){setSettings(previous=>({...previous,...Object.fromEntries(plan.objectives.map(([id])=>[id,{...previous[id],lambda:undefined}]))}));clearResult();}

  function evaluateCombination(values) {
      if(batchBlocked)throw new RangeError("Select distinct current matrix parameters with numeric nominal values and complete the required model settings.");
      const inputs=rows.map((row,index)=>{
        const option=optionsById.get(row.parameter),reference=numericReference(option.referenceValue),variation=resolveParameterVariation(reference,values[index],row.mode);
        return {id:row.parameter,label:name(row.parameter),fullLabel:fullName(row.parameter),unit:option.referenceUnit??"",reference,...variation};
      });
      const propagation=propagateJointInfluence(plan,new Map(inputs.map(input=>[input.id,input.delta])),scale);
      const responses=plan.objectives.map(([id,edges])=>({id,edges,lambda:importance.weights.get(id),q:processObjective(parameterById.get(id)),targetReference:numericReference(parameterById.get(id).referenceValue),reference:scale(id),terms:propagation.termsByTarget.get(id) ?? [{yReference:0,y:0,dyDx:0,dxDxj:0}]}));
      // t=1 is the end of the joint variation path, not a derivative with
      // respect to any individual input. Its unit is dimensionless.
      const analysis=evaluateScientificResponses(responses,1);
      return { responses, analysis, point: influencePoint(analysis), inputs, propagation: [...propagation.changes], feedback: propagation.feedback, signature };
  }

  function createPoint({ responses, point, inputs, propagation }) {
    const basis = comparisonBasis({ responses, groups, name: fullName, referenceScale: scale, model: "Matrix sensitivity model" });
    return { ...point, captureType: "joint", changes: inputs, basis, simulationChanges: kpiParameterChanges(parameterById, propagation.map(([id, change]) => [id, change.nominal])), ...captureScientificMonteCarlo({plan, parameterById, controlled: new Map(inputs.map(input => [input.id, input.delta])), getScale: scale}) };
  }

  function calculate(capture=false){
    setPlotNotice("");
    onLatestJointResult?.(null);
    try{
      if(blocked)throw new RangeError("Complete at least two distinct input variations and all required model settings.");
      const calculation = evaluateCombination(rows.map(row => row.value));
      const point = createPoint(calculation);
      setResult(calculation);setError("");
      if (!capture) {
        onLatestJointResult?.(point);
        return;
      }
      const added = onCapture([point]) !== false;
      if (added) {
        setPlotNotice(commonReferenceActive ? "Joint result added to the existing R0 comparison map." : "Joint result added to the local scientific map.");
      } else {
        onLatestJointResult?.(point);
        setError("Joint result retained locally. See the R0 comparison status below before plotting it again.");
      }
    }catch(e){setResult(null);setError(e.message);}
  }

  function queueScenario() {
    try {
      const calculation = evaluateCombination(rows.map(row => row.value));
      const queueId = nextQueuedId.current++;
      const point = { ...createPoint(calculation), scenarioName: scenarioName.trim() || `Scenario ${queueId}` };
      setQueued(previous => [...previous, { queueId, point }]);
      setScenarioName("");
      setError("");
      setPlotNotice("");
    } catch (failure) {
      setError(failure.message);
    }
  }

  function plotScenarios() {
    setError("");
    setPlotNotice("");
    try {
      const added = onCapture(queued.map(({ point }) => point)) !== false;
      if (added) setPlotNotice(`Added ${queued.length} ${queued.length === 1 ? "scenario" : "scenarios"} to the ${commonReferenceActive ? "shared R0" : "local"} Influence Map.`);
      else setError("Queued cases were captured locally, but not added to the shared R0 map. See the scenario comparison status below.");
      setQueued([]);
    } catch (failure) { setError(failure.message); }
  }

  return <section aria-label="Simultaneous parameter analysis" style={{marginTop:16,borderTop:"1px solid #cbd5e1",paddingTop:12}}>
    <h3>Simultaneous parameter analysis</h3>
    <button type="button" aria-expanded={open} onClick={()=>setOpen(value=>!value)}>{open?"Close simultaneous analysis":"Assess multiple parameters simultaneously"}</button>
    {open&&<div>
      {roots.length > 0 && resolutionRequired && <p role="alert">A required source for a non-controlled response is unavailable. Restore or remove it in Review unavailable influences before calculating.</p>}
      <p>Choose two or more current Interdependency Matrix parameters and enter their changes. Each must have a numeric nominal value in the current analysed route. The shared R0 is not changed. All selected inputs are held at their new values, so their incoming relationships are not required. The matrix propagates their combined outgoing effect to downstream parameters and the automatic time/speed objectives. Shared weight uncertainty is included in the joint calculation. Electrode-specific changes stay on their selected electrode path and can contribute to shared outcomes.</p>
      <div style={{overflowX:"auto"}}><table className="results-table"><thead><tr><th>Selected parameter</th><th>Original value</th><th>Variation type</th><th>Variation</th><th>New value</th><th>Action</th></tr></thead><tbody>
        {rows.map((row,index)=>{const option=optionsById.get(row.parameter);return <tr key={row.id}><td><ScientificParameterSelect ariaLabel={`Joint parameter ${index+1}`} options={options} value={row.parameter} excludedValues={rows.filter(other=>other.id!==row.id).map(other=>other.parameter)} onChange={value=>editRow(row.id,{parameter:value,value:""})} /></td><td>{formatResponse(numericReference(option?.referenceValue),option?.referenceUnit)}{option?.scientificIssue&&<div role="status">{option.scientificIssue}.</div>}</td><td><select disabled={!option||!!option.scientificIssue} aria-label={`Variation type for joint parameter ${index+1}`} value={row.mode} onChange={event=>editRow(row.id,{mode:event.target.value,value:""})}><option value="percent">Percentage change (%)</option><option value="value">New absolute value</option><option value="change">Absolute change</option></select></td><td><input disabled={!option||!!option.scientificIssue} aria-label={`Variation for joint parameter ${index+1}`} type="number" step="any" value={row.value} onChange={event=>editRow(row.id,{value:event.target.value})}/></td><td>{variations[index]?formatResponse(variations[index].current,option?.referenceUnit):"—"}</td><td><button type="button" disabled={rows.length<=2} onClick={()=>{setRows(previous=>previous.filter(item=>item.id!==row.id));clearResult();}}>Remove</button></td></tr>;})}
      </tbody></table></div>
      <button type="button" disabled={rows.length>=options.length} onClick={()=>{setRows(previous=>[...previous,initialRow(nextRow)]);setNextRow(previous=>previous+1);clearResult();}}>Add another parameter</button>
      <h4>Automatically affected performance objectives</h4>
      {plan.objectives.length?<><table className="results-table"><thead><tr><th>Parameter</th><th>Goal</th><th>Importance (%)</th></tr></thead><tbody>{plan.objectives.map(([id])=><tr key={id}><th title={fullName(id)}>{name(id)}</th><td>{processObjective(parameterById.get(id))===1?"Maximize":"Minimize"}</td><td><ImportanceInput label={`Joint importance for ${fullName(id)}`} value={settings[id]?.lambda} count={plan.objectives.length} onChange={value=>editSetting(id,"lambda",value)}/></td></tr>)}</tbody></table><ImportanceSummary importance={importance} onReset={resetImportance}/></>:<p>No affected Processing Time or Speed objectives yet.</p>}
      {plan.cyclic&&<p>Feedback is present. The joint calculation checks stability before solving it.</p>}
      {inheritedActive && <p role="status">Anode analysis uses equivalent cathode relationships where no explicit anode group is defined. The anode retains its own reference values; shared contributions are split when both paths are active. Inherited sensitivity edits update the original cathode relationship.</p>}
      {unassigned.length>0&&<div role="status"><h5>Missing sensitivity categories ({unassigned.length})</h5><p>These selections update the existing matrix; you only need to assign them once.</p><ul>{unassigned.map(edge=><li key={JSON.stringify([edge.source,edge.target])}>{name(edge.source)} → {name(edge.target)} {onSensitivityChange&&<select aria-label={`Sensitivity for ${fullName(edge.source)} to ${fullName(edge.target)}`} value="" onChange={event=>onSensitivityChange(originalElectrodeRelationship(edge).source,originalElectrodeRelationship(edge).target,event.target.value)}><option value="">Not assigned</option>{Object.entries(sensitivityCategories).map(([category,coefficient])=><option key={category} value={category}>{sensitivityLabel(category)} ({coefficient.toFixed(2)})</option>)}</select>}</li>)}</ul></div>}
      {scaleIds.length>0&&<div><h5>Positive reference scales ({badScales.length} still missing)</h5><p>For a missing or non-positive configured value, enter a positive model scale without modifying the original record.</p>{scaleIds.map(id=><label key={id} style={{display:"block"}} title={fullName(id)}>{name(id)} <input disabled={!!referenceId} type="number" step="any" min="0" value={(referenceId ? models[id]?.reference : settings[id]?.reference??models[id]?.reference)??""} onChange={event=>editSetting(id,"reference",event.target.value)}/></label>)}</div>}
      {missingBaselines.length>0&&<p role="alert">Configure the actual baseline for {missingBaselines.map(([id])=>name(id)).join(", ")} in the matrix or configurator.</p>}
      <p><button type="button" disabled={blocked} onClick={()=>calculate()}>Calculate simultaneous impact</button>{" "}<button type="button" disabled={blocked} onClick={()=>calculate(true)}>Calculate and capture joint change</button></p>
      <details>
        <summary>Compare different parameter combinations ({queued.length} queued)</summary>
        <p>Set the parameters and changes above, then add the scenario. Change the selection and repeat for each combination you want to plot.</p>
        <label>Scenario name (optional) <input value={scenarioName} onChange={event => setScenarioName(event.target.value)} /></label>{" "}
        <button type="button" disabled={blocked} onClick={queueScenario}>Add scenario to queue</button>
        {queued.length > 0 && <>
          <ul>{queued.map(({ queueId, point }) => <li key={queueId}>
            <strong>{point.scenarioName}</strong>{" · "}{point.changes.map(input => `${input.label}: ${formatResponse(input.reference, input.unit)} → ${formatResponse(input.current, input.unit)}`).join("; ")}{" "}
            <button type="button" aria-label={`Remove queued ${point.scenarioName}`} onClick={() => setQueued(previous => previous.filter(entry => entry.queueId !== queueId))}>Remove</button>
          </li>)}</ul>
          <button type="button" onClick={plotScenarios}>Plot {queued.length} queued {queued.length === 1 ? "scenario" : "scenarios"}</button>
        </>}
      </details>
      {/* The capture status appears once, beneath the results. */}
      {roots.length >= 2 && roots.length === rows.length && <InfluenceBatch key={JSON.stringify(rows.map(row => [row.parameter, row.mode]))} kind="joint" disabled={batchBlocked}
        columns={rows.map(row => `${name(row.parameter)} (${variationTypeLabel[row.mode]})`)}
        evaluate={values => createPoint(evaluateCombination(values))} onCapture={onCapture} />}
      {/* Keep the last valid result visible after a capture failure. */}
      {!resolutionRequired&&!unavailableInputs.length&&result?.signature===signature&&<div aria-live="polite"><h4>Joint scientific results</h4><p>Estimated ΔP: <strong>{fmt(result.point.nominal)}</strong> · Admissible ΔP: [{fmt(result.point.lower)}, {fmt(result.point.upper)}] · Classification: <strong style={{color:influenceRegions[result.point.region].color}}>{influenceRegions[result.point.region].label}</strong></p><p>{result.feedback?"Stable feedback solution. ":""}Bounds are conservative under correlated pathways; model coefficients are assumed, not experimentally validated.</p>
        <p>{commonReferenceActive ? "To add this calculated result to the same chart as your saved scenarios, use Plot latest joint result beside Plot current scenario as-is in Scenario comparison against R0 below." : "Freeze a saved R0, then use Plot latest joint result in Scenario comparison against R0."}</p>
        <ResultsDownload filename="simultaneous-parameter-scientific-results" sheets={()=>calculatedResultSheets({analysis:result.analysis,inputs:result.inputs,parameterById,importance:importance.weights,propagation:result.propagation,joint:true})}/>
        <table className="results-table"><thead><tr><th>Parameter</th><th>Role</th><th>Original value</th><th>Combined change</th><th>Calculated value</th><th>Admissible change range</th></tr></thead><tbody>{jointResultTableRows({inputs:result.inputs,propagation:result.propagation,parameterById}).map(row=><tr key={row.id}><th title={row.fullLabel}>{row.label}</th><td>{row.role}</td><td>{formatResponse(row.reference,row.unit)}</td><td>{formatResponse(row.change,row.unit)}</td><td>{formatResponse(row.current,row.unit)}</td><td>{formatResponse(row.lower,row.unit)} – {formatResponse(row.upper,row.unit)}</td></tr>)}</tbody></table>
      </div>}
      {plotNotice && <p role="status">{plotNotice}</p>}
      {error&&<p role="alert">{error}</p>}
      <p>Joint analyses are exploratory and session-only. They do not overwrite configured parameters or saved scenarios.</p>
    </div>}
  </section>;
}
