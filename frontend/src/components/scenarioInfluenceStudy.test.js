import test from "node:test";
import assert from "node:assert/strict";
import { reconstructReferenceParameters, alignReferenceParameters, applyScenarioCase, evaluateScenarioAgainstR0 } from "./scenarioInfluenceStudy.js";
import { appendInfluenceCases } from "./parameterChangeInfluence.js";
import { savedScenarioReference, simulationReferenceFor } from "./scenarioReference.js";

const product = (record, field, value, unit="nm") => ({value:JSON.stringify(["product_configuration",String(record),field]),label:`Product / ${field}`,referenceValue:value,referenceUnit:unit});
const equipment = (branch, occurrence, field, canonical, value, id=1) => ({value:JSON.stringify(["equipment_occurrence",branch,occurrence,canonical]),parameterName:field,label:`${branch} / ${canonical}`,referenceValue:value,referenceUnit:"min",equipmentId:id});
const source = product(2,"sei_state",100);
const objective = equipment("assembly","fresh","processingtime_min","Formation_Processingtime_Min",100);
const edge = {source:source.value,target:objective.value,direction:"decrease",weight:1,weight_uncertainty:0,sensitivity_category:"strong"};
const reference = {id:"frozen",parameters:[product(1,"sei_state",100),equipment("assembly","original","processingtime_min","Formation_Processingtime_Min",100)]};
const snapshot = (value=100, relationships=[edge], extra=[]) => ({parameters:[{...source,referenceValue:value},objective,...extra],relationships,models:{}});
const run = (options={})=>evaluateScenarioAgainstR0({reference,snapshot:snapshot(),name:"Scenario A",...options});
const close = (actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-10,`${actual} != ${expected}`);

test("saved R0 retains configuration without becoming a simulation token",()=>{
  const selected=savedScenarioReference({scenario_id:3,result_json:{overall:{}},route_json:{plant_id:1,product_id:2}},3);
  assert.deepEqual(selected.routeSnapshot,{plant_id:1,product_id:2});
  assert.equal(simulationReferenceFor(selected),null);
});
test("same numeric values in different scenarios are neutral",()=>{
  const point=run();
  assert.equal(point.region,"neutral"); assert.deepEqual(point.changes,[]); assert.equal(point.nominal,0);
});
test("a loaded scenario already differing from R0 and multiple captured absolute variants",()=>{
  const base=run({snapshot:snapshot(110)});
  close(base.nominal,.1);
  const a=run({snapshot:snapshot(110),captured:{parameterId:source.value,current:120,nominal:999}});
  const b=run({snapshot:snapshot(110),captured:{parameterId:source.value,current:90}});
  close(a.nominal,.2);close(b.nominal,-.1);
  assert.equal(a.changes[0].reference,100);
  assert.equal(a.changes[0].current,120);
  const s1=appendInfluenceCases([], [base,a],"S","frozen");
  const s2=appendInfluenceCases(s1,[b],"S","frozen");
  assert.deepEqual(s2.map(p=>p.id),["S1","S2","S3"]);
  assert.ok(s2.every(p=>p.referenceId==="frozen"));
});
test("each scenario uses its own edge direction and basis",()=>{
  const first=run({snapshot:snapshot(110)});
  const second=run({snapshot:snapshot(110,[{...edge,direction:"increase"}])});
  close(first.nominal,.1);close(second.nominal,-.1);
  assert.notEqual(first.basis.signature,second.basis.signature);
});
test("one captured objective is directly controlled not counted twice",()=>{
  const p=run({captured:{changes:[{id:source.value,current:120},{id:objective.value,current:90}]}});
  close(p.nominal,.1);
});
test("captured importance stays with the case",()=>{
  const speed={...equipment("assembly","fresh","speed_max","Formation_Speed_Max",100),referenceUnit:"m/min"};
  const r={...reference,parameters:[...reference.parameters,speed]};
  const e={...edge,target:speed.value,direction:"increase"};
  const p=run({reference:r,snapshot:snapshot(100,[edge,e],[speed]),captured:{parameterId:source.value,current:120,basis:{model:"Matrix sensitivity model",objectives:[{id:objective.value,importance:.25},{id:speed.value,importance:.75}]}}});
  close(p.nominal,.2);
  assert.equal(p.basis.objectives.find(o=>o.id===speed.value).importance,.75);
});
test("unmatched or ambiguous R0, unit mismatches and invalid groups are not guessed",()=>{
  const duplicate={...reference.parameters[1],value:JSON.stringify(["equipment_occurrence","assembly","old2","Formation_Processingtime_Min"])};
  assert.throws(()=>run({reference:{...reference,parameters:[...reference.parameters,duplicate]}}),/unambiguous/);
  assert.throws(()=>run({reference:{...reference,parameters:[{...reference.parameters[0],referenceUnit:"kg"},reference.parameters[1]]}}),/unambiguous/);
  assert.throws(()=>run({snapshot:snapshot(100,[{...edge,source:"missing"}])}),/unavailable/);
  assert.throws(()=>run({snapshot:snapshot(100,[{...edge,weight:.5}])}),/sum to one/);
});
test("advanced calibration is not misrepresented as a simple model",()=>{
  assert.throws(()=>run({captured:{parameterId:source.value,current:120,basis:{model:"Advanced scientific model"}}}),/Advanced calibrated/);
});
test("saved absolute overrides apply only to exact matching occurrence and record",()=>{
  const c={changes:[{scope:"equipment",record_id:1,field:"processingtime_min",branch:"assembly",occurrence_id:"fresh",value:90}]};
  const p=run({simulationCase:c});
  close(p.nominal,.1);
  assert.equal(objective.referenceValue,100);
  assert.throws(()=>applyScenarioCase([objective],{changes:[{...c.changes[0],occurrence_id:"wrong"}]}),/unambiguously/);
});
test("reference reconstruction freezes values independent of later record edits",()=>{
  const products=[{row_id:2,sei_state:100,interdependency_parameters:{sei_state:true}}], production=[{id:1}], equipment=[{id:8,process:"Formation",processingtime_min:100,interdependency_parameters:{processingtime_min:true}}];
  const route={plant_id:1,product_id:2,cathode_route:[],anode_route:[],assembly_route:[{matrix_occurrence_id:"a",technology_id:8,process:"Formation"}],simulation_case:{changes:[{scope:"product",record_id:2,field:"sei_state",value:90}]}};
  const frozen=reconstructReferenceParameters(route,{products,production,equipment});
  products[0].sei_state=400;equipment[0].processingtime_min=500;
  assert.equal(frozen.find(p=>p.value===source.value).referenceValue,90);
  assert.equal(frozen.find(p=>p.parameterName==="processingtime_min").referenceValue,100);
  assert.equal(alignReferenceParameters(frozen,frozen).size,frozen.length);
});

test("a new variant can affect a downstream objective already changed in the saved simulation case",()=>{
  const c={changes:[{scope:"equipment",record_id:1,field:"processingtime_min",branch:"assembly",occurrence_id:"fresh",value:90}]};
  const p=run({simulationCase:c,captured:{parameterId:source.value,current:120}});
  close(p.nominal,.3);
  assert.match(p.basis.model,/incremental variation/);
});

test("two electrode variations use the original shared target weight only once",()=>{
  const cathode=product(2,"cathode_thickness",100), anode=product(2,"anode_thickness",100);
  const r={...reference,parameters:[product(1,"cathode_thickness",100),product(1,"anode_thickness",100),reference.parameters[1]]};
  const s={parameters:[cathode,anode,objective],relationships:[{...edge,source:cathode.value}],models:{}};
  const p=run({reference:r,snapshot:s,captured:{changes:[{id:cathode.value,current:120},{id:anode.value,current:120}]}});
  close(p.nominal,.2);
  assert.equal(p.changes.length,2);
});
