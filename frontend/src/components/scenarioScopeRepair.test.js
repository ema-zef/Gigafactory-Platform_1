import test from "node:test";
import assert from "node:assert/strict";
import { evaluateScenarioAgainstR0 } from "./scenarioInfluenceStudy.js";
import { capturedResultSheets } from "./scientificResultExport.js";
const product = (record, field, value) => ({value:JSON.stringify(["product_configuration",String(record),field]),label:`Product / ${field}`,referenceValue:value,referenceUnit:"nm"});
const source = product(5,"sei_state",110), oldSource = product(1,"cathode_thickness_mm",100);
const objective = {value:JSON.stringify(["equipment_occurrence","assembly","formation","Formation_Processingtime_Min"]),parameterName:"processingtime_min",label:"Formation processing time",referenceValue:100,referenceUnit:"min"};
const legacy = { source:oldSource.value, target:JSON.stringify(["equipment","Coating_Drying_Roll_Temperature"]), direction:"increase", weight:1, weight_uncertainty:0, sensitivity_category:"strong" };
const edge = {...legacy,source:source.value,target:objective.value,direction:"decrease"};
const reference = {id:"R0",parameters:[{...source,referenceValue:100},objective]};
const evaluate = relationships => evaluateScenarioAgainstR0({reference,snapshot:{parameters:[source,objective],relationships,models:{}},name:"Scenario A"});
test("fully absent legacy group is reported without changing active model, data, or R0",()=>{
  const relationships=[legacy,edge], before=JSON.stringify(relationships), ref=JSON.stringify(reference);
  const point=evaluate(relationships), original=evaluate([edge]);
  assert.equal(point.nominal, original.nominal); assert.equal(point.lower,original.lower); assert.equal(point.upper,original.upper);
  assert.equal(point.ignoredRelationshipGroupCount,1);
  assert.equal(point.excludedRelationshipGroups.length,0);
  assert.match(point.basis.model,/restricted/); assert.notEqual(point.basis.signature, original.basis.signature);
  assert.equal(JSON.stringify(relationships),before); assert.equal(JSON.stringify(reference),ref);
  const sheets=capturedResultSheets([{...point,id:"S1"}]);
  assert.equal(sheets.find(sheet=>sheet.name==="Excluded relationship groups").rows[0][1],1);
  assert.ok(!JSON.stringify(sheets).includes("Coating_Drying_Roll_Temperature"));
});
test("partially available groups still fail rather than redistributing or ignoring weights",()=>{
  assert.throws(()=>evaluate([{...edge,source:legacy.source}]),/unavailable/);
  assert.equal(evaluate([edge,{...legacy,source:source.value}]).ignoredRelationshipGroupCount,1);
  assert.throws(()=>evaluate([edge,{...edge,source:legacy.source}]),/unavailable/);
});
test("all unavailable groups can be compared on direct available objectives only, with explicit restriction",()=>{
  const point=evaluate([legacy]); assert.equal(point.nominal,0); assert.match(point.basis.model,/Direct objective changes.*restricted/);
  assert.equal(point.ignoredRelationshipGroupCount,1);
});
