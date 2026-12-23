import test from "node:test";
import assert from "node:assert/strict";
import { getEligibleRecordParameters } from "./interdependencyMatrix.js";
import { relationshipAuthoringScope, hasNumericParameterValue, productParameterAvailability } from "./relationshipAuthoringScope.js";
import { currentAnalysisScope, requireResolvedSources } from "./currentAnalysisScope.js";
import { buildScientificParameterOptions } from "./scientificParameterOptions.js";
import { updateMatrixDependency } from "./matrixWeights.js";

const key=(...parts)=>JSON.stringify(parts);
const p=(record,field,value)=>({value:key("product_configuration",String(record),field),label:"Product / "+field,referenceValue:value,referenceUnit:"nm"});
const t={value:key("equipment_occurrence","assembly","f","Formation_Processingtime_Min"),label:"Formation_Processingtime_Min",parameterName:"processingtime_min",referenceValue:100,referenceUnit:"min"};
const c1={row_id:5,productcode:"C1",sei_state:null,cei_state:null,interdependency_parameters:{sei_state:true,cei_state:true}};
const options=record=>getEligibleRecordParameters(record).map(field=>p(record.row_id,field.name,field.value));
const map=items=>new Map(items.map(item=>[item.value,item]));

test("C1 enabled SEI and CEI are available for directional authoring even when values are not set",()=>{
  const params=map([...options(c1),t]);
  const result=relationshipAuthoringScope([],params);
  assert.deepEqual(result.options.map(option=>option.value),[p(5,"sei_state",null).value,p(5,"cei_state",null).value,t.value]);
  assert.ok(result.options.filter(o=>o.value!==t.value).every(o=>!hasNumericParameterValue(o)));
  assert.equal(productParameterAvailability(c1,"sei_state"),"needs_value");
  assert.equal(productParameterAvailability(c1,"cei_state"),"needs_value");
  assert.deepEqual(buildScientificParameterOptions(params).map(o=>o.value),[t.value]);
});
test("both unvalued state variables can be assigned and weighted; numerical calculation still pauses",()=>{
  const params=map([...options(c1),t]);
  const [sei,cei]=options(c1);
  let relationships=updateMatrixDependency([],sei.value,t.value,"decrease");
  relationships=updateMatrixDependency(relationships,cei.value,t.value,"increase");
  const authoring=relationshipAuthoringScope(relationships,params);
  assert.equal(authoring.visible.length,2);
  assert.equal(authoring.visible.reduce((sum,e)=>sum+e.weight,0),1);
  assert.equal(authoring.blockedTargets.size,0);
  const scope=currentAnalysisScope(relationships,params,{requireNumeric:true});
  assert.equal(scope.unresolvedSources.length,2);
  assert.throws(()=>requireResolvedSources(scope),/Current analysis paused/);
});
test("setting actual numeric values restores analysis with unchanged relationship weights",()=>{
  const [sei,cei]=options(c1);
  const relationships=updateMatrixDependency(updateMatrixDependency([],sei.value,t.value,"decrease"),cei.value,t.value,"increase");
  const full=map([...options({...c1,sei_state:"0.001",cei_state:0.002}),t]);
  const scope=currentAnalysisScope(relationships,full,{requireNumeric:true});
  assert.doesNotThrow(()=>requireResolvedSources(scope));
  assert.deepEqual(scope.active,relationships);
  assert.equal(scope.eligible.size,3);
  assert.equal(productParameterAvailability({...c1,sei_state:0},"sei_state"),"ready");
});
test("disabled or missing fields and other-record or legacy relationship identifiers are never offered",()=>{
  const record={...c1,interdependency_parameters:{sei_state:false,cei_state:true}};
  const actual=map([...options(record),t,{value:key("equipment","old"),label:"old",referenceValue:1}]);
  const foreign={source:p(2,"sei_state",1).value,target:t.value,direction:"increase",weight:1};
  const old={source:key("equipment","old"),target:key("equipment","oldTarget"),direction:"increase",weight:1};
  const authoring=relationshipAuthoringScope([foreign,old],actual);
  assert.deepEqual(authoring.options.map(o=>o.value),[p(5,"cei_state",null).value,t.value]);
  assert.deepEqual(authoring.visible,[]);
  assert.deepEqual(authoring.unresolvedSources,[foreign]);
  assert.ok(authoring.blockedTargets.has(t.value));
  assert.equal(productParameterAvailability(record,"sei_state"),"disabled");
  assert.equal(productParameterAvailability({row_id:5},"cei_state"),"missing");
});
test("a required historical source remains blocked even when its current target has no value",()=>{
  const sei=p(5,"sei_state",null);
  const edges=[{source:p(2,"sei_state",1).value,target:sei.value,direction:"increase",weight:1}];
  const before=JSON.stringify(edges);
  const scope=relationshipAuthoringScope(edges,map([sei,t]));
  assert.equal(scope.blockedTargets.has(sei.value),true);
  assert.equal(scope.visible.length,0);
  assert.equal(JSON.stringify(edges),before);
});
