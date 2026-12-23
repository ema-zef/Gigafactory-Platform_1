import test from "node:test";
import assert from "node:assert/strict";
import {getEligibleRecordParameters} from "./interdependencyMatrix.js";
import {buildLocalScientificSelection, reviewProductStateReference} from "./scientificParameterOptions.js";
import {requireResolvedSources} from "./currentAnalysisScope.js";
import {incomingGroups} from "./matrixWeights.js";
import {inheritElectrodeRelationships} from "./electrodeInfluence.js";
import {discoverInfluence,propagateLinearInfluence} from "./automaticInfluence.js";
import {discoverJointInfluence,propagateJointInfluence} from "./jointInfluence.js";
import {evaluateScenarioAgainstR0} from "./scenarioInfluenceStudy.js";

const tuple=(...parts)=>JSON.stringify(parts);
const p=(record,field,value,unit="nm")=>({value:tuple("product_configuration",String(record),field),label:"Product / "+field,referenceValue:value,referenceUnit:unit});
const C1={row_id:5,productcode:"C1",sei_state:"0.001",cei_state:0.002,interdependency_parameters:{sei_state:true,cei_state:true}};
const objective={value:tuple("equipment_occurrence","assembly","f","Formation_Processingtime_Min"),parameterName:"processingtime_min",label:"Assembly 1 / Formation_Processingtime_Min",referenceValue:1440,referenceUnit:"min"};
const parameters=record=>[...getEligibleRecordParameters(record).map(field=>p(record.row_id,field.name,field.value)),objective];
const current=parameters(C1);
const [sei,cei]=current;
const edge=(source,target,weight)=>({source:source.value,target:target.value,weight,direction:"increase",weight_uncertainty:0,sensitivity_category:"strong"});
const relationships=[edge(sei,objective,.5),edge(cei,objective,.5)];
const lookup=options=>new Map(options.map(option=>[option.value,option]));
const close=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-10,`${actual} != ${expected}`);

test("C1 numeric SEI/CEI are offered in both local analyses even when R0 was frozen before either field was modelled",()=>{
  const r0={id:"frozen",parameters:[objective],cases:[{id:"S1"}]};
  const before=JSON.stringify([r0,current,relationships]);
  const {scope,options,resolutionRequired}=buildLocalScientificSelection(relationships,lookup(current));
  assert.deepEqual(options.map(x=>x.value),current.map(x=>x.value));
  assert.equal(options.find(x=>x.value===sei.value).referenceValue,"0.001");
  assert.equal(options.find(x=>x.value===cei.value).referenceValue,.002);
  assert.equal(resolutionRequired,false);
  assert.ok(options.every(option=>!option.scientificIssue));
  const groups=[...incomingGroups(scope.active)];
  const single=discoverInfluence(groups,sei.value,scope.eligible);
  const localSlope=propagateLinearInfluence(single,sei.value,.0001,()=>1).slopes.get(objective.value);
  close(localSlope.nominal,.5);
  const joint=discoverJointInfluence(groups,[sei.value,cei.value],scope.eligible);
  const changes=propagateJointInfluence(joint,new Map([[sei.value,.0001],[cei.value,.0002]]),id=>scope.eligible.get(id).referenceValue).changes;
  close(changes.get(objective.value).nominal,144);
  assert.equal(JSON.stringify([r0,current,relationships]),before);
});

test("a missing incoming source only blocks a response, not an explicitly controlled numeric input",()=>{
  const required=p(5,"porosity",40,"%");
  const stale=[edge(required,sei,1),...relationships];
  const before=JSON.stringify(stale);
  const result=buildLocalScientificSelection(stale,lookup(current));
  assert.equal(result.resolutionRequired,true);
  assert.equal(result.options.find(x=>x.value===sei.value).scientificIssue,"");
  assert.ok(!result.scope.eligible.has(sei.value));
  assert.throws(()=>requireResolvedSources(result.scope),/Current analysis paused/);
  const selected=buildLocalScientificSelection(stale,lookup(current),[sei.value]);
  assert.equal(selected.resolutionRequired,false);
  assert.ok(selected.scope.eligible.has(sei.value));
  assert.deepEqual(selected.scope.active,relationships);
  assert.doesNotThrow(()=>requireResolvedSources(selected.scope));
  const plan=discoverInfluence([...incomingGroups(selected.scope.active)],sei.value,selected.scope.eligible);
  close(propagateLinearInfluence(plan,sei.value,.0001,()=>1).slopes.get(objective.value).nominal,.5);
  const restored=buildLocalScientificSelection(stale,lookup([...current,required]));
  assert.equal(restored.resolutionRequired,false);
  assert.equal(restored.options.find(x=>x.value===sei.value).scientificIssue,"");
  assert.ok(restored.scope.eligible.has(sei.value));
  assert.equal(JSON.stringify(stale),before);
});

test("disabled, nonnumeric, historical and unassigned fields are not offered",()=>{
  const record={...C1,sei_state:"",cei_state:1,interdependency_parameters:{sei_state:true,cei_state:false}};
  const result=buildLocalScientificSelection([],lookup([...parameters(record),{value:tuple("equipment","historical"),label:"old",referenceValue:1}]));
  assert.deepEqual(result.options.map(x=>x.value),[objective.value]);
});

test("R0 verification matches actual numeric SEI/CEI in a different product record without replacing their values",()=>{
  const frozen=[p(1,"sei_state",.0005),p(1,"cei_state",.0015),objective];
  const before=JSON.stringify(frozen);
  const review=reviewProductStateReference(current,frozen);
  assert.deepEqual(review.map(x=>[x.currentValue,x.referenceValue,x.referenceRecord]),[[.001,.0005,"1"],[.002,.0015,"1"]]);
  assert.ok(review.every(x=>x.status==="Numeric frozen reference matched"));
  const local=buildLocalScientificSelection(relationships,lookup(current));
  assert.deepEqual(local.options.slice(0,2).map(x=>Number(x.referenceValue)),[.001,.002]);
  assert.equal(JSON.stringify(frozen),before);
});

test("R0 reference checks distinguish missing, invalid, ambiguous and mismatched units without substituting current values",()=>{
  for (const frozen of [[],[p(1,"sei_state",1,"m")],[p(1,"sei_state",1),p(2,"sei_state",2)]]) {
    const row=reviewProductStateReference(current,frozen).find(x=>x.field==="sei_state");
    assert.equal(row.referenceValue,null);
    assert.match(row.status,/No unambiguous/);
  }
  const row=reviewProductStateReference(current,[p(1,"sei_state",null)]).find(x=>x.field==="sei_state");
  assert.match(row.status,/missing or nonnumeric/);
});

test("shared R0 comparison still refuses a missing reference even when local C1 analysis succeeds",()=>{
  const snapshot={parameters:current,relationships,models:{}};
  const reference={id:"frozen",parameters:[objective]};
  const captured={captureType:"joint",changes:[{id:sei.value,current:.0011},{id:cei.value,current:.0022}],basis:{model:"Matrix sensitivity model",objectives:[{id:objective.value,importance:1}]}};
  assert.equal(buildLocalScientificSelection(relationships,lookup(current)).resolutionRequired,false);
  assert.throws(()=>evaluateScenarioAgainstR0({reference,snapshot,captured,name:"C1"}),error=>error.referenceIssues?.some(issue=>issue.id===sei.value));
  const validR0={...reference,parameters:[p(1,"sei_state",.001),p(1,"cei_state",.002),objective]};
  const before=JSON.stringify(validR0);
  const result=evaluateScenarioAgainstR0({reference:validR0,snapshot,captured,name:"C1"});
  close(result.nominal,-.1);
  assert.equal(JSON.stringify(validR0),before);
});

test("joint SEI and CEI hold their own values and propagate outgoing effects even with obsolete incoming groups",()=>{
  const legacy={value:tuple("equipment","historical"),referenceValue:100};
  const stale=[edge(legacy,sei,1),edge(sei,cei,1),...relationships];
  const before=JSON.stringify(stale);
  const selected=buildLocalScientificSelection(stale,lookup(current),[sei.value,cei.value]);
  assert.equal(selected.resolutionRequired,false);
  assert.deepEqual(selected.scope.active,relationships);
  const plan=discoverJointInfluence([...incomingGroups(selected.scope.active)],[sei.value,cei.value],selected.scope.eligible);
  const changes=propagateJointInfluence(plan,new Map([[sei.value,.0001],[cei.value,.0002]]),id=>selected.scope.eligible.get(id).referenceValue).changes;
  close(changes.get(objective.value).nominal,144);
  assert.equal(JSON.stringify(stale),before);
});

test("missing required downstream source remains blocking even when controlled roots are valid",()=>{
  const required=p(5,"porosity",40,"%");
  const edges=[edge(sei,objective,.4),edge(cei,objective,.4),edge(required,objective,.2)];
  const selection=buildLocalScientificSelection(edges,lookup(current),[sei.value,cei.value]);
  assert.equal(selection.resolutionRequired,true);
  assert.throws(()=>requireResolvedSources(selection.scope),/Current analysis paused/);
  assert.equal(selection.scope.unresolvedSources[0].target,objective.value);
  const invalid=buildLocalScientificSelection(edges,lookup(current),[required.value]);
  assert.equal(invalid.resolutionRequired,true);
});

test("joint and single variants can use controlled roots against R0 without their obsolete incoming pathways",()=>{
  const required=p(5,"porosity",40,"%");
  const edges=[edge(required,sei,1),...relationships];
  const snapshot={parameters:current,relationships:edges,models:{}};
  const reference={id:"frozen",parameters:[p(1,"sei_state",.001),p(1,"cei_state",.002),objective]};
  const basis={model:"Matrix sensitivity model",objectives:[{id:objective.value,importance:1}]};
  const before=JSON.stringify([snapshot,reference]);
  assert.throws(()=>evaluateScenarioAgainstR0({reference,snapshot,name:"as-is"}),/Current analysis paused/);
  const single=evaluateScenarioAgainstR0({reference,snapshot,captured:{parameterId:sei.value,current:.0011,basis},name:"single"});
  close(single.nominal,-.05);
  const captured={captureType:"joint",changes:[{id:sei.value,current:.0011},{id:cei.value,current:.0022}],basis};
  close(evaluateScenarioAgainstR0({reference,snapshot,captured,name:"joint"}).nominal,-.1);
  assert.throws(()=>evaluateScenarioAgainstR0({reference:{...reference,parameters:[objective]},snapshot,captured,name:"missing R0"}),error=>error.referenceIssues?.some(issue=>issue.id===sei.value));
  assert.equal(JSON.stringify([snapshot,reference]),before);
});

test("controlling a cathode input preserves the usable template for its uncontrolled anode equivalent",()=>{
  const cath=p(5,"cathode_thickness_mm",.01,"mm");
  const ano=p(5,"anode_thickness_mm",.02,"mm");
  const edges=[edge(sei,cath,1),edge(cath,objective,1)];
  const selection=buildLocalScientificSelection(edges,lookup([sei,cath,ano,objective]),[sei.value,cath.value]);
  assert.equal(selection.resolutionRequired,false);
  assert.ok(!selection.scope.active.some(e=>e.target===cath.value));
  const inherited=inheritElectrodeRelationships(selection.scope.inheritanceEdges,selection.scope.eligible,[sei.value,cath.value]).filter(e=>e.target!==sei.value&&e.target!==cath.value);
  assert.ok(inherited.some(e=>e.source===sei.value&&e.target===ano.value));
  assert.ok(!inherited.some(e=>e.target===cath.value));
  close(inherited.filter(e=>e.target===objective.value).reduce((sum,e)=>sum+e.weight,0),1);
});
