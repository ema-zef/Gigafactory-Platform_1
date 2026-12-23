import test from "node:test";
import assert from "node:assert/strict";
import { appendInfluenceCases, influenceMapContext } from "./parameterChangeInfluence.js";
import { currentJointResult } from "./latestJointResult.js";
import { evaluateScenarioAgainstR0 } from "./scenarioInfluenceStudy.js";
import { capturedResultSheets } from "./scientificResultExport.js";
const p=(field,value)=>({value:JSON.stringify(["product_configuration","5",field]),label:`Product / ${field}`,referenceValue:value,referenceUnit:"nm"});
const t=(field,value)=>({value:JSON.stringify(["equipment_occurrence","assembly",field,`${field}_Processingtime_Min`]),label:field,parameterName:"processingtime_min",referenceValue:value,referenceUnit:"min"});
const a=p("sei_state",110),b=p("cei_state",100),missing=p("placement_accuracy",1),objective=t("Formation",100),unrelated=t("Inspection",100);
const edge=(s,t,weight)=>({source:s.value,target:t.value,weight,weight_uncertainty:0,sensitivity_category:"strong",direction:"decrease"});
const reference={id:"R0",parameters:[{...a,referenceValue:100},b,objective,unrelated]};
const snapshot={parameters:[a,b,objective,missing,unrelated],relationships:[edge(a,objective,.4),edge(b,objective,.6),edge(missing,unrelated,1)],models:{}};
const captured={captureType:"joint",changes:[{id:a.value,current:120},{id:b.value,current:110}],basis:{model:"Matrix sensitivity model",objectives:[{id:objective.value,importance:1}]}};
const run=(options={})=>evaluateScenarioAgainstR0({reference,snapshot,captured,name:"Joint test",...options});
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-10,`${a} != ${b}`);
test("latest calculated joint case can be added to the same frozen R0 list as an as-is scenario",()=>{
 const pending={point:captured,snapshotFingerprint:JSON.stringify(snapshot),contextKey:"routeA"};
 const preview=currentJointResult(pending,snapshot,"routeA",true);
 assert.equal(preview,captured);
 const asIs=run({captured:null});
 const joint=run({captured:preview});
 const cases=appendInfluenceCases(appendInfluenceCases([], [asIs], "S", "R0"), [joint], "S", "R0");
 assert.deepEqual(influenceMapContext(cases,"R0").plotted.map(p=>p.studyCase),["As-is scenario","Joint scientific result"]);
 assert.deepEqual(cases.map(p=>p.id),["S1","S2"]);
 close(joint.nominal,.14);
});
test("no stale joint results after parameter/matrix, scenario, KPI or readiness change",()=>{
 const pending={point:captured,snapshotFingerprint:JSON.stringify(snapshot),contextKey:"routeA"};
 assert.equal(currentJointResult(pending,snapshot,"routeA",true),captured);
 assert.equal(currentJointResult(pending,{...snapshot,models:{changed:true}},"routeA",true),null);
 assert.equal(currentJointResult(pending,snapshot,"routeB",true),null);
 assert.equal(currentJointResult(pending,snapshot,"routeA",false),null);
 assert.equal(currentJointResult(null,snapshot,"routeA",true),null);
 assert.equal(currentJointResult({...pending,point:{...captured,changes:[captured.changes[0],captured.changes[0]]}},snapshot,"routeA",true),null);
});
test("joint R0 case excludes unrelated missing parameter but preserves selected objective and weights",()=>{
 const before=JSON.stringify([snapshot,reference,captured]);const point=run();close(point.nominal,.14);close(point.objectiveCoverage,1);
 assert.equal(point.studyCase,"Joint scientific result");assert.equal(point.captureType,"joint");
 assert.deepEqual(point.controlledInputIds,[a.value,b.value]);
 assert.ok(point.comparisonIssues.some(i=>i.id===missing.value));assert.equal(point.excludedObjectives.length,0);
 assert.equal(JSON.stringify([snapshot,reference,captured]),before);
 const second=run({captured:{...captured,changes:[{id:a.value,current:130},{id:b.value,current:90}]}});
 const cases=appendInfluenceCases([], [point,second],"S","R0");
 assert.equal(influenceMapContext(cases,"R0").plotted.length,2);
 assert.deepEqual(cases.map(p=>p.id),["S1","S2"]);
 const sheets=capturedResultSheets(cases);assert.equal(sheets[0].rows[0][6],"Joint scientific result");assert.equal(sheets[1].rows[0].at(-1),"Controlled input");
});
test("missing selected input or affected objective blocks joint capture; no partial objective score",()=>{
 assert.throws(()=>run({reference:{...reference,parameters:reference.parameters.filter(p=>p.value!==b.value)}}),/Cannot plot the joint result against R0.*cei_state/);
 const incomplete={...snapshot,relationships:[edge(a,objective,.5),edge(missing,objective,.5)]};
 assert.throws(()=>run({snapshot:incomplete}),/Cannot plot the joint result against R0.*Formation/);
});
test("a controlled zero-change objective is not overwritten by another selected input",()=>{
 const point=run({captured:{...captured,changes:[{id:a.value,current:120},{id:objective.value,current:100}]}});
 close(point.nominal,0);assert.equal(point.changes.find(row=>row.id===objective.value).delta,0);
});
