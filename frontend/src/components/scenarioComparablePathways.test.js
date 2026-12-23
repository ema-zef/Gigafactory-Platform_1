import test from "node:test";
import assert from "node:assert/strict";
import { evaluateScenarioAgainstR0, alignReferenceParameters } from "./scenarioInfluenceStudy.js";
import { capturedResultSheets } from "./scientificResultExport.js";
const key=(...p)=>JSON.stringify(p);
const equipment=(step,field,canonical,value,branch="assembly")=>({value:key("equipment_occurrence",branch,step,canonical),label:`${branch} / ${canonical}`,parameterName:field,referenceValue:value,referenceUnit:"u"});
const p=(field,value)=>({value:key("product_configuration","5",field),label:`Product / ${field}`,referenceValue:value,referenceUnit:"u"});
const accuracy=equipment("a","placement_accuracy","Assembly_Placement_Accuracy",1);
const source=p("cei_state",110), objective=equipment("f","processingtime_min","Formation_Processingtime_Min",100), other=equipment("a","processingtime_min","Assembly_Processingtime_Min",100);
const link=(s,t)=>({source:s.value,target:t.value,direction:"decrease",weight:1,weight_uncertainty:0,sensitivity_category:"strong"});
const params=[accuracy,source,objective,other];
const reference={id:"R0",parameters:[{...source,referenceValue:100},objective,other]};
const edges=[link(accuracy,other),link(source,objective)];
const run=(options={})=>evaluateScenarioAgainstR0({reference,snapshot:{parameters:params,relationships:edges,models:{}},name:"S",...options});
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-10,`${a} != ${b}`);
test("reported assembly placement accuracy has no R0 counterpart; independent objective retained without reweighting",()=>{
  const before=JSON.stringify([params,reference,edges]); const point=run(); close(point.nominal,.05); close(point.objectiveCoverage,.5);
  assert.match(point.comparisonIssues.find(x=>x.id===accuracy.value).reason,/No equivalent/);
  assert.equal(point.excludedObjectives[0].id,other.value); close(point.excludedObjectives[0].importance,.5);
  assert.equal(point.basis.objectives.length,1);close(point.basis.objectives[0].importance,.5);
  assert.equal(JSON.stringify([params,reference,edges]),before); assert.match(point.basis.model,/complete common pathways only/);
  const sheets=capturedResultSheets([{...point,id:"S1"}]);assert.equal(sheets.find(x=>x.name==="Restricted comparison coverage").rows[0][1],50);assert.equal(sheets.find(x=>x.name==="Unmatched pathways").rows.length,2);
});
test("missing source of one of several weighted influences excludes the entire target and downstream objective",()=>{
  const feedback=p("intermediate",100), half=(s,t)=>({...link(s,t),weight:.5});
  const rel=[half(accuracy,feedback),half(source,feedback),link(feedback,other),link(source,objective)];
  const result=run({reference:{...reference,parameters:[...reference.parameters,feedback]},snapshot:{parameters:[...params,feedback],relationships:rel,models:{}}});
  close(result.nominal,.05);assert.equal(result.excludedRelationshipGroups.length,2);assert.ok(result.comparisonIssues.some(i=>i.id===feedback.value));assert.ok(result.excludedObjectives.some(i=>i.id===other.value));
});
test("all objectives incomplete produces detailed error and no fabricated zero point",()=>{
  assert.throws(()=>run({snapshot:{parameters:[accuracy,other],relationships:[link(accuracy,other)],models:{}}}),/No complete common scientific objective.*Assembly_Placement_Accuracy/);
});
test("variant remains strict when any model parameter is unmatched",()=>{
  assert.throws(()=>run({captured:{parameterId:source.value,current:120}}),/Resolve these before capturing a parameter-change variant/);
});
test("different missing-value reasons and repeated reference identity are explicit",()=>{
  const nullAccuracy={...accuracy,referenceValue:null};
  const result=run({reference:{...reference,parameters:[...reference.parameters,nullAccuracy]}});assert.match(result.comparisonIssues[0].reason,/Frozen R0 value/);
  const currentNull={...accuracy,referenceValue:null};
  assert.throws(()=>run({reference:{...reference,parameters:[...reference.parameters,accuracy]},snapshot:{parameters:[currentNull,source,objective,other],relationships:edges,models:{}}}),/Current analysis paused/);
  assert.equal(alignReferenceParameters([accuracy,accuracy],[accuracy]).size,0);
});
test("full common model keeps existing score and all objective weight",()=>{
  const result=run({reference:{...reference,parameters:[...reference.parameters,accuracy]}});close(result.nominal,.05);close(result.objectiveCoverage,1);assert.equal(result.comparisonIssues.length,0);
});
test("missing anode equivalent can make a shared objective incomplete",()=>{
  const cath=p("cathode_thickness",110),anode=p("anode_thickness",100);
  const result=run({reference:{...reference,parameters:[...reference.parameters,{...cath,referenceValue:100}]},snapshot:{parameters:[cath,anode,source,objective,other],relationships:[link(cath,other),link(source,objective)],models:{}}});close(result.nominal,.05);assert.equal(result.excludedObjectives[0].id,other.value);assert.ok(result.comparisonIssues.some(i=>i.id===anode.value));
});
