import test from "node:test";
import assert from "node:assert/strict";
import { routeEquipmentGroupNames } from "./interdependencyMatrix.js";
import { evaluateScenarioAgainstR0, scopeScenarioRelationships } from "./scenarioInfluenceStudy.js";
const key=(...parts)=>JSON.stringify(parts);
const p=(field,value)=>({value:key("product_configuration","5",field),label:field,referenceValue:value,referenceUnit:"nm"});
const a=p("sei_state",100),b=p("cei_state",100);
const t={value:key("equipment_occurrence","assembly","f","Formation_Processingtime_Min"),parameterName:"processingtime_min",label:"Formation processing time",referenceValue:100,referenceUnit:"min"};
const legacy=key("equipment","Coating_Drying_Roll_Temperature");
const edge=(s,target,weight)=>({source:s,target,weight,weight_uncertainty:0,sensitivity_category:"strong",direction:"decrease"});
const relationships=[edge(a.value,t.value,.5),edge(b.value,t.value,.5),edge(a.value,legacy,1)];
const params=[a,b,t],selection={equipmentGroupNames:["Formation_Processingtime_Min"],equipmentOccurrences:[["assembly","f"]]};
const reference={id:"R0",parameters:params};
const captured={captureType:"joint",changes:[{id:a.value,current:120},{id:b.value,current:110}],basis:{model:"Matrix sensitivity model",objectives:[{id:t.value,importance:1}]}};
const snapshot={parameters:params,relationships,selection,models:{}};
const run=(s=snapshot)=>evaluateScenarioAgainstR0({reference,snapshot:s,captured,name:"Joint test"});
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-10);
test("reported legacy coating drying roll temperature group is excluded from a joint plot, not deleted",()=>{
 const before=JSON.stringify(snapshot);const point=run();close(point.nominal,.15);assert.equal(point.ignoredRelationshipGroupCount,1);
 assert.ok(!JSON.stringify(point).includes("Coating_Drying_Roll_Temperature"));
 assert.equal(JSON.stringify(snapshot),before);assert.equal(point.studyCase,"Joint scientific result");assert.equal(point.objectiveCoverage,1);
});
test("legacy configured but excluded field is explicitly distinguished",()=>{
 const point=run({...snapshot,selection:{...selection,equipmentGroupNames:[...selection.equipmentGroupNames,"Coating_Drying_Roll_Temperature"]}});
 assert.equal(point.ignoredRelationshipGroupCount,1);
});
test("eligible matching occurrence is not silently discarded or guessed",()=>{
 const roll={value:key("equipment_occurrence","cathode","c","Coating_Drying_Roll_Temperature"),label:"Roll temperature",referenceValue:100,referenceUnit:"°C"};
 assert.equal(run({...snapshot,parameters:[...params,roll],selection:{...selection,equipmentGroupNames:["Coating_Drying_Roll_Temperature"]}}).ignoredRelationshipGroupCount,1);
});
test("unverified historical target is ignored; a missing source of a present target pauses",()=>{
 assert.equal(run({...snapshot,selection:{equipmentGroupNames:null}}).ignoredRelationshipGroupCount,1);
 assert.throws(()=>run({...snapshot,relationships:[...relationships,edge(legacy,t.value,1)]}),/Current analysis paused/);
});
test("inventory includes excluded configured fields and declines incomplete route data",()=>{
 const steps=[{process:"Coating Drying",equipmentRecord:{id:3,roll_temperature:100,interdependency_parameters:{roll_temperature:false}}}];
 assert.deepEqual(routeEquipmentGroupNames(steps),["Coating_Drying_Roll_Temperature"]);
 assert.equal(routeEquipmentGroupNames([{process:"Coating Drying",equipmentRecord:null}]),null);
 assert.equal(routeEquipmentGroupNames([{process:"",equipmentRecord:{roll_temperature:100}}]),null);
 assert.deepEqual(routeEquipmentGroupNames([]),[]);
});
