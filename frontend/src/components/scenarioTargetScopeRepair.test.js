import test from "node:test";
import assert from "node:assert/strict";
import { evaluateScenarioAgainstR0, scopeScenarioRelationships } from "./scenarioInfluenceStudy.js";
import { capturedResultSheets } from "./scientificResultExport.js";
const key = (...parts) => JSON.stringify(parts);
const product = (record, field, value) => ({value:key("product_configuration",String(record),field),label:`Product / ${field}`,referenceValue:value,referenceUnit:"nm"});
const source = product(5,"cei_state",110), currentSei = product(5,"sei_state",100), foreignSei = product(1,"sei_state",100);
const objective = {value:key("equipment_occurrence","assembly","formation","Formation_Processingtime_Min"),parameterName:"processingtime_min",label:"Formation processing time",referenceValue:100,referenceUnit:"min"};
const selection = {productRecordId:5,productionRecordId:6,equipmentOccurrences:[["assembly","formation"]]};
const edge = {source:source.value,target:objective.value,direction:"decrease",weight:1,weight_uncertainty:0,sensitivity_category:"strong"};
const stale = {...edge,target:foreignSei.value};
const parameters=[source,currentSei,objective];
const byId=new Map(parameters.map(p=>[p.value,p]));
const reference={id:"R0",parameters:[{...source,referenceValue:100},currentSei,objective]};
function evaluate(relationships, scope=selection){ return evaluateScenarioAgainstR0({reference,snapshot:{parameters,relationships,selection:scope,models:{}},name:"Scenario A"}); }
test("reported error: all sources present but target belongs to another product",()=>{
  const edges=[edge,stale], before=JSON.stringify(edges), oldR0=JSON.stringify(reference);
  const p=evaluate(edges), expected=evaluate([edge]);
  assert.equal(p.nominal,expected.nominal); assert.equal(p.lower,expected.lower); assert.equal(p.upper,expected.upper);
  assert.equal(p.ignoredRelationshipGroupCount,1);
  assert.equal(p.excludedRelationshipGroups.length,0);
  assert.equal(JSON.stringify(edges),before); assert.equal(JSON.stringify(reference),oldR0);
  assert.equal(capturedResultSheets([{...p,id:"S1"}]).find(s=>s.name==="Excluded relationship groups").rows[0][1],1);
});
test("foreign target is not automatically remapped to the same field on selected product",()=>{
  const {active,omittedGroupCount}=scopeScenarioRelationships([edge,stale],byId,selection);
  assert.deepEqual(active,[edge]); assert.equal(omittedGroupCount,1); assert.ok(!active.some(e=>e.target===currentSei.value));
});
test("missing current-product target with available source is ignored",()=>{
  assert.equal(evaluate([edge,{...edge,target:key("product_configuration","5","disabled_parameter")}]).ignoredRelationshipGroupCount,1);
});
test("unresolved current target group with a missing source still blocks",()=>{
  assert.throws(()=>evaluate([edge,{...edge,source:foreignSei.value}]),/unavailable/);
});
test("different production record, or removed route occurrence can be excluded",()=>{
  const rows=[{...edge,target:key("production_configuration","8","hours_per_shift")},{...edge,target:key("equipment_occurrence","anode","removed","Drying_Temperature")}];
  const p=evaluate([edge,...rows]); assert.equal(p.ignoredRelationshipGroupCount,2);
});
test("disabled parameter on actual route occurrence does not enter analysis",()=>{
  assert.equal(evaluate([edge,{...edge,target:key("equipment_occurrence","assembly","formation","Formation_C_Rate")}]).ignoredRelationshipGroupCount,1);
});
test("older snapshots infer a unique selected product but never guess ambiguous record or route identity",()=>{
  assert.equal(scopeScenarioRelationships([stale],byId).omittedGroupCount,1);
  const ambiguous=new Map([...byId,[product(9,"some_field",1).value,product(9,"some_field",1)]]);
  assert.equal(scopeScenarioRelationships([stale],ambiguous).active.length,0);
  const missingOccurrence={...edge,target:key("equipment_occurrence","anode","removed","Drying_Temperature")};
  assert.equal(scopeScenarioRelationships([missingOccurrence],byId).active.length,0);
});
