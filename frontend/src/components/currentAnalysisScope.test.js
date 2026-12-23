import test from "node:test";
import assert from "node:assert/strict";
import { currentAnalysisScope, requireResolvedSources } from "./currentAnalysisScope.js";
import { buildScientificParameterOptions } from "./scientificParameterOptions.js";
import { updateMatrixDependency } from "./matrixWeights.js";
import { evaluateScenarioAgainstR0 } from "./scenarioInfluenceStudy.js";
import { capturedResultSheets } from "./scientificResultExport.js";

const key = (...parts) => JSON.stringify(parts);
const p = (field,value) => ({value:key("product_configuration","5",field),label:field,referenceValue:value,referenceUnit:"nm"});
const e = (branch,occurrence,name,field,value) => ({value:key("equipment_occurrence",branch,occurrence,name),label:name,parameterName:field,referenceValue:value,referenceUnit:"min"});
const a=p("sei_state",110), b=p("cei_state",100), objective=e("assembly","f","Formation_Processingtime_Min","processingtime_min",100);
const pressure=e("cathode","c","Calendaring_Line_Pressure","line_pressure",100), deposition=e("cathode","d","Coating_Drying_Deposition_Rate","deposition_rate",100);
const oldTarget=key("equipment","Calendaring_Line_Pressure"), oldSource=key("equipment","Coating_Drying_Deposition_Rate");
const edge=(source,target,weight)=>({source,target,weight,direction:"decrease",weight_uncertainty:0,sensitivity_category:"strong"});
const valid=[edge(a.value,objective.value,.6),edge(b.value,objective.value,.4)];
const params=[a,b,objective,pressure,deposition], reference={parameters:[{...a,referenceValue:100},b,objective,pressure,deposition]};
const lookup=options=>new Map(options.map(option=>[option.value,option]));
const run=(relationships,parameters=params)=>evaluateScenarioAgainstR0({reference,snapshot:{parameters,relationships,models:{}},name:"S"});
test("exact reported legacy calendaring and deposition group is absent from both comparison and exports",()=>{
  const legacy=edge(oldSource,oldTarget,1), relationships=[...valid,legacy], before=JSON.stringify(relationships);
  const scope=currentAnalysisScope(relationships,lookup(params),{requireNumeric:true});
  assert.equal(scope.unresolvedSources.length,0);
  assert.deepEqual(scope.active,valid);
  const result=run(relationships);
  assert.equal(result.nominal,run(valid).nominal);
  assert.equal(result.ignoredRelationshipGroupCount,1);
  assert.ok(!JSON.stringify(result).includes(oldTarget));
  assert.ok(!JSON.stringify(capturedResultSheets([{...result,id:"S1"}])).includes("Calendaring_Line_Pressure"));
  assert.equal(JSON.stringify(relationships),before);
});
test("legacy placeholders and missing numeric values are excluded from scientific selectors; zero and unchanged values remain",()=>{
  const historical={value:oldSource,label:"old",referenceValue:100};
  const missing=p("missing",null), zero=p("zero",0);
  const options=buildScientificParameterOptions(lookup([a,b,missing,zero,historical]));
  assert.deepEqual(options.map(x=>x.value),[a.value,b.value,zero.value]);
});
test("required unavailable source of a current target blocks analysis despite other valid influences",()=>{
  const relationships=[edge(a.value,objective.value,.4),edge(b.value,objective.value,.3),edge(oldSource,objective.value,.3)];
  const before=JSON.stringify(relationships), scope=currentAnalysisScope(relationships,lookup(params),{requireNumeric:true});
  assert.deepEqual(scope.unresolvedSources,[relationships[2]]);
  assert.ok(Math.abs(scope.active[0].weight-4/7)<1e-12);
  assert.throws(()=>requireResolvedSources(scope),/Review unavailable influences/);
  assert.throws(()=>run(relationships),/Current analysis paused/);
  assert.equal(JSON.stringify(relationships),before);
});
test("explicit removal uses existing draft weight rules and restarts the comparison without mutation",()=>{
  const relationships=[edge(a.value,objective.value,.4),edge(b.value,objective.value,.3),edge(oldSource,objective.value,.3)];
  const before=JSON.stringify(relationships);
  const updated=updateMatrixDependency(relationships,oldSource,objective.value,null);
  assert.equal(JSON.stringify(relationships),before);
  assert.equal(updated.length,2);
  assert.equal(updated.reduce((sum,e)=>sum+e.weight,0),1);
  assert.doesNotThrow(()=>run(updated));
});
test("restoring numeric source resumes original group with original weights",()=>{
  const relationships=[edge(a.value,objective.value,.6),edge(b.value,objective.value,.4)];
  assert.throws(()=>run(relationships,[a,{...b,referenceValue:null},objective]),/Current analysis paused/);
  assert.deepEqual(currentAnalysisScope(relationships,lookup(params),{requireNumeric:true}).active,relationships);
  assert.doesNotThrow(()=>run(relationships));
});
test("unavailable target does not request source restoration, even if its source is current",()=>{
  const unavailable=key("product_configuration","1","old_field");
  assert.doesNotThrow(()=>run([...valid,edge(a.value,unavailable,1)]));
});
