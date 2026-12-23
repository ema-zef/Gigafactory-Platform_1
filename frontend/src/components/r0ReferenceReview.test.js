import test from "node:test";
import assert from "node:assert/strict";
import { evaluateScenarioAgainstR0, inspectR0Recovery, requiredR0Issues, R0PathwayError } from "./scenarioInfluenceStudy.js";
const key=(...parts)=>JSON.stringify(parts);
const p=(field,value,record="5",unit="%")=>({value:key("product_configuration",record,field),label:field,referenceValue:value,referenceUnit:unit});
const e=(step,canonical,field,value,unit,branch="cathode")=>({value:key("equipment_occurrence",branch,step,canonical),label:canonical,occurrenceLabel:"Cathode "+step,parameterName:field,referenceValue:value,referenceUnit:unit});
const volume=e("1","Mixing_Container_Volume","container_volume",1,"m³");
const time=e("1","Mixing_Processingtime_Min","processingtime_min",100,"min");
const porosity=p("porosity",40);
const speed=e("3","Calendaring_Speed_M_Min","speed_m_min",10,"m/min");
const sei=p("sei_state",1,"5","nm"), cei=p("cei_state",1,"5","nm");
const unrelated=p("unrelated",10);
const other=e("4","Slitting_Processingtime_Min","processingtime_min",100,"min");
const edge=(source,target,weight=.5)=>({source:source.value,target:target.value,weight,direction:"increase",sensitivity_category:"strong"});
const parameters=[volume,time,porosity,speed,sei,cei,unrelated,other];
const relationships=[edge(volume,time),edge(sei,time),edge(porosity,speed),edge(cei,speed),edge(unrelated,other,1)];
const snapshot={parameters,relationships,models:{}};
const reference={parameters:[time,speed,sei,cei,other,{...porosity,referenceValue:null}]};
const captured={captureType:"joint",changes:[{id:sei.value,current:1.2},{id:cei.value,current:1.1}],basis:{model:"Matrix sensitivity model",objectives:[{id:time.value,importance:.5},{id:speed.value,importance:.5}]}};
const run=(options={})=>evaluateScenarioAgainstR0({reference,snapshot,captured,name:"Joint test",...options});
test("reported Mixing and Calendaring issue identifies actual missing R0 sources and reasons, not unrelated missing parameters",()=>{
  const before=JSON.stringify([reference,snapshot,captured]);
  assert.throws(run,error=>{
    assert.ok(error instanceof R0PathwayError);
    assert.deepEqual(new Set(error.referenceIssues.map(issue=>issue.id)),new Set([volume.value,porosity.value]));
    const v=error.referenceIssues.find(issue=>issue.id===volume.value), p0=error.referenceIssues.find(issue=>issue.id===porosity.value);
    assert.equal(v.code,"missing_reference_parameter");
    assert.equal(p0.code,"missing_reference_value");
    assert.deepEqual(v.affected.map(item=>item.id),[time.value]);
    assert.deepEqual(p0.affected.map(item=>item.id),[speed.value]);
    assert.match(error.message,/Mixing_Container_Volume: No equivalent parameter exists in frozen R0/);
    assert.match(error.message,/porosity: Frozen R0 value is missing or not numeric/);
    assert.doesNotMatch(error.message,/unrelated/);
    return true;
  });
  assert.equal(JSON.stringify([reference,snapshot,captured]),before);
});
test("recovery check reports actual reference values from current records without mutating frozen R0",()=>{
  try {run();assert.fail("should block")} catch(error) {
    const currentReference=[...reference.parameters.filter(p=>p.value!==porosity.value),volume,porosity];
    const before=JSON.stringify(reference), checks=inspectR0Recovery(error.referenceIssues,currentReference,parameters);
    assert.equal(checks.find(i=>i.id===volume.value).reconstructedValue,1);
    assert.equal(checks.find(i=>i.id===porosity.value).reconstructedValue,40);
    assert.ok(checks.every(i=>i.recovery.includes("Reconstruct R0")));
    assert.equal(JSON.stringify(reference),before);
  }
});
test("a genuinely missing, zero, mismatched unit or ambiguous R0 source is not inferred",()=>{
  const candidateSets=[
    [reference.parameters,"missing_reference_parameter"],
    [[...reference.parameters,{...volume,referenceValue:0}],"nonpositive_reference_scale"],
    [[...reference.parameters,{...volume,referenceUnit:"L"}],"reference_identity_or_units"],
    [[...reference.parameters,{...volume,value:key("equipment_occurrence","cathode","old1","Mixing_Container_Volume")},{...volume,value:key("equipment_occurrence","cathode","old2","Mixing_Container_Volume")}],"ambiguous_reference"],
  ];
  for (const [parameters,code] of candidateSets) assert.throws(()=>run({reference:{parameters}}),error=>error.referenceIssues?.find(i=>i.id===volume.value)?.code===code);
});
test("all transitive roots are reported even when there is a feedback cycle",()=>{
  const A=p("root1",1),B=p("root2",1),C=p("middle",1),D=p("target",1);
  const byId=new Map([A,B,C,D].map(x=>[x.value,x]));
  const groups=[[C.value,[edge(A,C),edge(D,C)]],[D.value,[edge(B,D),edge(C,D)]]];
  const issues=[{id:A.value,label:A.label},{id:B.value,label:B.label}];
  const blocked=new Map([...issues.map(x=>[x.id,x]),[C.value,{id:C.value,label:C.label}],[D.value,{id:D.value,label:D.label}]]);
  assert.deepEqual(new Set(requiredR0Issues(new Set([D.value]),groups,byId,issues,blocked).map(i=>i.id)),new Set([A.value,B.value]));
});
test("verified positive reference values restore joint plotting while unchanged unrelated paths stay restricted",()=>{
  const result=run({reference:{parameters:[...reference.parameters.filter(p=>p.value!==porosity.value),volume,porosity]}});
  assert.equal(result.captureType,"joint");
  assert.equal(result.objectiveCoverage,1);
  assert.ok(result.comparisonIssues.some(i=>i.id===unrelated.value));
});

test("configured numeric values unassigned in R0 may be frozen as baseline only; current matrix selectors are unchanged",async()=>{
  const {reconstructReferenceParameters}=await import("./scenarioInfluenceStudy.js");
  const {buildOccurrenceEquipmentParameters,getEligibleRecordParameters}=await import("./interdependencyMatrix.js");
  const product={row_id:5,porosity:40,sei_state:1,interdependency_parameters:{porosity:false,sei_state:true}};
  const equipment={id:8,process:"Mixing",container_volume:1,processingtime_min:100,interdependency_parameters:{container_volume:false,processingtime_min:true}};
  const master={products:[product],production:[{id:1}],equipment:[equipment]};
  const route={plant_id:1,product_id:5,cathode_route:[{matrix_occurrence_id:"1",technology_id:8,process:"Mixing"}]};
  const before=JSON.stringify(master);
  const expanded=reconstructReferenceParameters(route,master,{includeUnassigned:true});
  const strict=reconstructReferenceParameters(route,master,{includeUnassigned:false});
  assert.equal(expanded.find(option=>option.parameterName==="container_volume").referenceValue,1);
  assert.equal(expanded.find(option=>option.value===porosity.value).referenceValue,40);
  assert.ok(!strict.some(option=>option.parameterName==="container_volume"||option.value===porosity.value));
  assert.ok(!getEligibleRecordParameters(product).some(item=>item.name==="porosity"));
  assert.ok(!buildOccurrenceEquipmentParameters([{equipmentRecord:equipment,branch:"cathode",stepId:"1",process:"Mixing"}]).some(option=>option.parameterName==="container_volume"));
  assert.equal(JSON.stringify(master),before);
  product.porosity=99;equipment.container_volume=9;
  assert.equal(expanded.find(option=>option.value===porosity.value).referenceValue,40);
  assert.equal(expanded.find(option=>option.parameterName==="container_volume").referenceValue,1);
});
