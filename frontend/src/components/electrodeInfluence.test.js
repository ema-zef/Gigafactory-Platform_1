import assert from "node:assert/strict";
import test from "node:test";
import { discoverInfluence, propagateLinearInfluence } from "./automaticInfluence.js";
import { discoverJointInfluence, propagateJointInfluence } from "./jointInfluence.js";
import { cathodeAnodePairs, inheritElectrodeRelationships, originalElectrodeRelationship, scientificParameterName, unavailableAnodeInputs } from "./electrodeInfluence.js";
import { kpiParameterChanges } from "./kpiParameterCase.js";
import { buildOccurrenceEquipmentParameters, buildInterdependencySteps } from "./interdependencyMatrix.js";
import { currentAnalysisScope } from "./currentAnalysisScope.js";
import { evaluateScenarioAgainstR0 } from "./scenarioInfluenceStudy.js";

const product = field => JSON.stringify(["product_configuration", "3", field]);
const equipment = (branch, id) => JSON.stringify(["equipment_occurrence", branch, id, "Coating_Speed_M_Min"]);
const cathode = product("cathode_thickness_mm"), anode = product("anode_thickness_mm");
const cathodeSpeed = equipment("cathode", "cathode-coating"), anodeSpeed = equipment("anode", "anode-coating");
const shared = product("shared_property");
const edge = (source, target, weight) => ({ source, target, weight, direction: "increase", sensitivity_category: "strong" });

test("matching parameters inherit a cathode group with its original weights and sensitivity, using separate anode baselines", () => {
  const values = new Map(options);
  values.set(anode, { referenceValue: 200 });
  values.set(anodeSpeed, { ...options.get(anodeSpeed), referenceValue: 80 });
  const explicit = [{ ...edge(cathode, cathodeSpeed, 1), direction: "decrease", weight_uncertainty: 20 }];
  const before = JSON.stringify(explicit);
  const effective = inheritElectrodeRelationships(explicit, values, [anode]);
  assert.equal(JSON.stringify(explicit), before);
  const inherited = effective.find(e => e.target === anodeSpeed);
  assert.deepEqual(inherited, { ...explicit[0], source: anode, target: anodeSpeed, inheritedFrom: { source: cathode, target: cathodeSpeed } });
  assert.deepEqual(originalElectrodeRelationship(inherited), { source: cathode, target: cathodeSpeed });
  const plan = discoverJointInfluence([...new Map(effective.map(e => [e.target, effective.filter(other => other.target === e.target)]))], [anode], values);
  const { changes } = propagateJointInfluence(plan, new Map([[anode, 20]]), id => values.get(id).referenceValue);
  assert.ok(Math.abs(changes.get(anodeSpeed).nominal + 8) < 1e-10);
  assert.equal(changes.has(cathodeSpeed), false);
  assert.deepEqual(kpiParameterChanges(values, [...changes].map(([id, value]) => [id, value.nominal])).filter(change => change.scope === "equipment").map(change => change.occurrence_id), ["anode-coating"]);
});
test("explicit anode group overrides inheritance; ambiguous occurrences are not guessed", () => {
  const assigned = [edge(cathode, cathodeSpeed, 1), { ...edge(anode, anodeSpeed, 1), direction: "decrease" }];
  assert.deepEqual(inheritElectrodeRelationships(assigned, options, [anode]), assigned);
  const duplicate = equipment("anode", "another-coating");
  const values = new Map([...options, [duplicate, { ...options.get(anodeSpeed), value: duplicate }]]);
  assert.equal(cathodeAnodePairs(values).has(cathodeSpeed), false);
  assert.equal(cathodeAnodePairs(values).get(cathode), anode);
  assert.deepEqual(inheritElectrodeRelationships(assigned.slice(0,1), values, [anode]), assigned.slice(0,1));
});
test("shared targets use the full original contribution for one electrode and split it without double counting for both", () => {
  const objective = JSON.stringify(["equipment_occurrence", "assembly", "formation", "Formation_Processingtime_Min"]);
  const values = new Map([...options, [objective, {value:objective,label:"Formation time",parameterName:"processingtime_min",referenceValue:100}]]);
  const assigned = [edge(cathode, cathodeSpeed, 1), edge(cathodeSpeed, objective, 1)];
  const grouped = edges => [...new Map(edges.map(e => [e.target, edges.filter(other => other.target === e.target)]))];
  for (const roots of [[cathode], [anode], [cathode, anode]]) {
    const effective = inheritElectrodeRelationships(assigned, values, roots);
    const shared = effective.filter(e => e.target === objective);
    assert.deepEqual(shared.map(e => e.weight), roots.length===2 ? [.5,.5] : [1]);
    assert.deepEqual(shared.map(e => e.source), roots.length===2 ? [cathodeSpeed,anodeSpeed] : roots[0]===anode ? [anodeSpeed] : [cathodeSpeed]);
    const plan = discoverJointInfluence(grouped(effective),roots,values);
    const {changes}=propagateJointInfluence(plan,new Map(roots.map(id=>[id,10])),()=>100);
    assert.ok(Math.abs(changes.get(objective).nominal-10)<1e-10);
    if (roots.length===1) {
      const single=discoverInfluence(grouped(effective),roots[0],values);
      assert.ok(single.reachable.has(objective));
      assert.equal(single.reachable.has(roots[0]===anode?cathodeSpeed:anodeSpeed),false);
    }
  }
  const weighted=[...assigned.slice(0,1),edge(cathodeSpeed,objective,.4),edge(shared,objective,.6)];
  for (const roots of [[cathode,anode],[anode,cathode]]) {
    const target=inheritElectrodeRelationships(weighted,values,roots).filter(e=>e.target===objective);
    assert.deepEqual(target.map(e=>e.weight),[.2,.2,.6]);
    assert.ok(Math.abs(target.reduce((sum,e)=>sum+e.weight,0)-1)<1e-10);
  }
  const explicitShared=[...assigned.slice(0,1),edge(cathodeSpeed,objective,.7),edge(anodeSpeed,objective,.3)];
  assert.deepEqual(inheritElectrodeRelationships(explicitShared,values,[cathode,anode]).filter(e=>e.target===objective),explicitShared.slice(1));
});
test("missing equivalent inputs stay fixed rather than rescaling other inherited contributions", () => {
  const otherCathode=product("cathode_density");
  const values=new Map([...options,[otherCathode,{referenceValue:100}]]);
  const assigned=[edge(cathode,cathodeSpeed,.6),edge(otherCathode,cathodeSpeed,.4)];
  const effective=inheritElectrodeRelationships(assigned,values,[anode]);
  const target=effective.filter(e=>e.target===anodeSpeed);
  assert.deepEqual(target.map(e=>[e.source,e.weight]),[[anode,.6],[otherCathode,.4]]);
  const plan=discoverInfluence([[anodeSpeed,target]],anode,values);
  assert.equal(plan.isActive(anodeSpeed,target[1]),false);
  assert.ok(Math.abs(propagateLinearInfluence(plan,anode,10,()=>1).slopes.get(anodeSpeed).nominal-.6)<1e-10);
});

test("anode fields explain missing setup without duplicating selectable inputs", () => {
  const record = { row_id: 3, anode_thickness_mm: 0.1, anode_area_m_2: null, "anode_solid_content_min_w%": 60, mass_load_anode_kg_m2: 0.2 };
  const eligible = new Map([[product("anode_area_m_2"), { referenceValue: null }], [product("mass_load_anode_kg_m2"), { referenceValue: 0.2 }]]);
  const missing = unavailableAnodeInputs(record, eligible);
  assert.deepEqual(missing.map(item => item.reason), ["enable in Interdependency Parameters", "set a numeric nominal value", "enable in Interdependency Parameters"]);
  assert.deepEqual(missing.map(item => item.value), [anode, product("anode_area_m_2"), product("anode_solid_content_min_w%")]);
});
const groups = [
  [shared, [edge(cathode, shared, .5), edge(anode, shared, .5)]],
  [cathodeSpeed, [edge(cathode, cathodeSpeed, .5), edge(shared, cathodeSpeed, .5)]],
  [anodeSpeed, [edge(anode, anodeSpeed, .5), edge(shared, anodeSpeed, .5)]],
];
const options = new Map([
  [cathode, { referenceValue: 100 }], [anode, { referenceValue: 100 }], [shared, { referenceValue: 100 }],
  [cathodeSpeed, { value: cathodeSpeed, referenceValue: 100, occurrenceLabel: "Cathode 2", label: "Cathode 2 / Coating speed", parameterName: "speed_m_min", equipmentId: 7 }],
  [anodeSpeed, { value: anodeSpeed, referenceValue: 100, occurrenceLabel: "Anode 2", label: "Anode 2 / Coating speed", parameterName: "speed_m_min", equipmentId: 7 }],
]);

test("each thickness reaches its own coating and shared outcomes without reaching the other electrode", () => {
  for (const [root, own, opposite] of [[cathode, cathodeSpeed, anodeSpeed], [anode, anodeSpeed, cathodeSpeed]]) {
    const plan = discoverInfluence(groups, root, options);
    assert.deepEqual(plan.objectives.map(([id]) => id), [own]);
    assert.equal(plan.reachable.has(shared), true);
    assert.equal(plan.reachable.has(opposite), false);
    const { slopes } = propagateLinearInfluence(plan, root, 10, () => 1);
    assert.equal(slopes.get(own).nominal, .75);
    const overrides = kpiParameterChanges(options, [...slopes].map(([id, slope]) => [id, 10 * slope.nominal]));
    assert.equal(overrides.filter(change => change.scope === "equipment").length, 1);
    assert.equal(overrides.find(change => change.scope === "equipment").occurrence_id, JSON.parse(own)[2]);
  }
  assert.equal(scientificParameterName(options.get(cathodeSpeed)), "Cathode 2 · Coating speed");
  assert.equal(scientificParameterName(options.get(anodeSpeed)), "Anode 2 · Coating speed");
});

test("joint cases retain distinct electrode changes while a shared response combines both inputs", () => {
  const plan = discoverJointInfluence(groups, [cathode, anode], options);
  const { changes } = propagateJointInfluence(plan, new Map([[cathode, 10], [anode, 20]]), () => 100);
  assert.equal(changes.get(cathodeSpeed).nominal, 5);
  assert.equal(changes.get(anodeSpeed).nominal, 10);
  assert.ok(Math.abs(changes.get(shared).nominal - 15) < 1e-10);
});

const mixer = (branch, id, process, position, fields={container_volume:100,processingtime_min:100}) => ({
  branch, stepId:id, occurrenceId:id, equipmentId:id, process, position,
  equipmentRecord:{...fields,interdependency_parameters:Object.fromEntries(Object.keys(fields).map(field=>[field,true]))}
});
const parameterMap = steps => new Map(buildOccurrenceEquipmentParameters(steps).map(option=>[option.value,option]));
const get = (params, occurrence, field) => [...params].find(([,option])=>option.stepId===occurrence&&option.parameterName===field)?.[0];
const group = edges => [...new Map(edges.map(edge=>[edge.target,edges.filter(other=>other.target===edge.target)]))];

test("Batch Mixer 1 and Batch Mixer 2 inherit every corresponding field relationship through actual route options",()=>{
  const records = [
    {id:1,process:"Batch Mixer 1",container_volume:100,processingtime_min:100,interdependency_parameters:{container_volume:true,processingtime_min:true}},
    {id:2,process:"Batch Mixer 2",container_volume:200,processingtime_min:80,interdependency_parameters:{container_volume:true,processingtime_min:true}},
    {id:3,process:"Formation",processingtime_min:100,interdependency_parameters:{processingtime_min:true}}
  ];
  const steps=buildInterdependencySteps({
    cathode:[{id:"c",equipment_id:1,process:"Batch Mixer 1"}],
    anode:[{id:"a",equipment_id:2,process:"Batch Mixer 2"}],
    assembly:[{id:"f",equipment_id:3,process:"Formation"}]
  },records);
  const values=parameterMap(steps);
  const cv=get(values,"c","container_volume"), av=get(values,"a","container_volume");
  const ct=get(values,"c","processingtime_min"), at=get(values,"a","processingtime_min");
  const f=get(values,"f","processingtime_min");
  assert.notEqual(JSON.parse(cv)[3],JSON.parse(av)[3]);
  assert.deepEqual([...cathodeAnodePairs(values)],[[cv,av],[ct,at]]);
  const assigned=[{...edge(cv,ct,1),direction:"decrease",weight_uncertainty:20},edge(ct,f,1)];
  const before=JSON.stringify(assigned);
  const effective=inheritElectrodeRelationships(assigned,values,[av]);
  assert.deepEqual(effective.find(e=>e.target===at),{...assigned[0],source:av,target:at,inheritedFrom:{source:cv,target:ct}});
  assert.equal(effective.find(e=>e.target===f).source,at);
  const plan=discoverJointInfluence(group(effective),[av],values);
  const {changes}=propagateJointInfluence(plan,new Map([[av,20]]),id=>values.get(id).referenceValue);
  assert.ok(Math.abs(changes.get(at).nominal+8)<1e-10);
  assert.equal(changes.has(ct),false);
  const single=discoverInfluence(group(effective),av,values);
  assert.ok(single.reachable.has(at));
  assert.ok(single.reachable.has(f));
  assert.equal(single.reachable.has(ct),false);
  assert.equal(JSON.stringify(assigned),before);
  // Raw editor/graph remains explicit-only; no copied anode edges persisted.
  assert.deepEqual(currentAnalysisScope(assigned,values,{requireNumeric:true}).storedActive,assigned);
  const split=inheritElectrodeRelationships(assigned,values,[cv,av]).filter(e=>e.target===f);
  assert.deepEqual(split.map(e=>[e.source,e.weight]),[[ct,.5],[at,.5]]);
});

test("inherited direction, weight and sensitivity follow edits and removals; explicit anode groups are respected",()=>{
  const values=parameterMap([mixer("cathode","c","Batch Mixer 1",1),mixer("anode","a","Batch Mixer 2",1)]);
  values.set(shared,{referenceValue:100});
  const cv=get(values,"c","container_volume"),av=get(values,"a","container_volume");
  const ct=get(values,"c","processingtime_min"),at=get(values,"a","processingtime_min");
  const original=[edge(cv,ct,.7),edge(shared,ct,.3)];
  const inherited=edges=>inheritElectrodeRelationships(edges,values,[av]).filter(e=>e.target===at);
  assert.deepEqual(inherited(original).map(e=>[e.source,e.weight]),[[av,.7],[shared,.3]]);
  const edited=[{...original[0],direction:"decrease",weight:.4,sensitivity_category:"weak"}, {...original[1],weight:.6}];
  assert.deepEqual(inherited(edited).map(e=>[e.source,e.weight,e.direction,e.sensitivity_category]),[[av,.4,"decrease","weak"],[shared,.6,"increase","strong"]]);
  assert.deepEqual(inherited([{...edited[1],weight:1}]).map(e=>[e.source,e.weight]),[[shared,1]]);
  assert.deepEqual(inherited([]),[]);
  const override={...edge(av,at,1),direction:"decrease"};
  assert.deepEqual(inherited([...edited,override]),[override]);
});

test("repeated equivalent processes pair by within-process route order even when absolute positions differ",()=>{
  const steps=[
    mixer("anode","a2","Batch Mixer 4",6),
    mixer("cathode","c2","Batch Mixer 2",4),
    mixer("anode","a1","Batch Mixer 3",2),
    mixer("cathode","c1","Batch Mixer 1",1),
    mixer("anode","other","Drying",3)
  ];
  const values=parameterMap(steps);
  const pairs=cathodeAnodePairs(values);
  for(const field of ["container_volume","processingtime_min"]){
    assert.equal(pairs.get(get(values,"c1",field)),get(values,"a1",field));
    assert.equal(pairs.get(get(values,"c2",field)),get(values,"a2",field));
  }
  assert.equal(pairs.size,4);
  // Filtering away every field of a2 does not shift c2 onto a1.
  const filtered=new Map([...values].filter(([,o])=>o.stepId!=="a2"));
  assert.equal(cathodeAnodePairs(filtered).get(get(values,"c1","container_volume")),get(values,"a1","container_volume"));
  assert.equal(cathodeAnodePairs(filtered).has(get(values,"c2","container_volume")),false);
});

test("unequal or ambiguous process occurrences cannot silently inherit onto the wrong machine",()=>{
  const c1=mixer("cathode","c1","Batch Mixer 1",1), c2=mixer("cathode","c2","Batch Mixer 2",2);
  const a1=mixer("anode","a1","Batch Mixer 3",1), a2=mixer("anode","a2","Batch Mixer 4",1);
  assert.equal(cathodeAnodePairs(parameterMap([c1,c2,a1])).size,0);
  assert.equal(cathodeAnodePairs(parameterMap([c1,c2,a1,a2])).size,0);
  assert.equal(cathodeAnodePairs(parameterMap([c1,mixer("anode","a","Drying",1)])).size,0);
  const fields=mixer("anode","a","Batch Mixer 2",1,{roll_temperature:20});
  assert.equal(cathodeAnodePairs(parameterMap([c1,fields])).size,0);
  // An unconfigured machine still counts toward process ambiguity.
  assert.equal(cathodeAnodePairs(parameterMap([c1,c2,a1,mixer("anode","blank","Batch Mixer 4",2,{})])).size,2);
});

test("older snapshots can recover uniquely equivalent numbered process names from canonical and raw field names",()=>{
  const values=parameterMap([mixer("cathode","c","Cathode Batch Mixer 1",1),mixer("anode","a","Anode Batch Mixer 2",1)]);
  const withoutSlot=source=>new Map([...source].map(([id,option])=>{
    const historical={...option};
    delete historical.electrodeProcessSlot;
    delete historical.process;
    return [id,historical];
  }));
  const old=withoutSlot(values);
  assert.equal(cathodeAnodePairs(old).size,2);
  const repeated=parameterMap([mixer("cathode","c1","Mixing",1),mixer("cathode","c2","Mixing",2),mixer("anode","a1","Mixing",1),mixer("anode","a2","Mixing",2)]);
  const historical=withoutSlot(repeated);
  assert.equal(cathodeAnodePairs(historical).size,0);
});

test("the shared R0 scenario comparison includes the inherited Batch Mixer 2 objective",()=>{
  const byId=parameterMap([mixer("cathode","c","Batch Mixer 1",1),mixer("anode","a","Batch Mixer 2",1)]);
  const cv=get(byId,"c","container_volume"),av=get(byId,"a","container_volume");
  const ct=get(byId,"c","processingtime_min"),at=get(byId,"a","processingtime_min");
  const reference={id:"R0",parameters:[...byId.values()]};
  const assigned=[{...edge(cv,ct,1),direction:"decrease"}];
  const snapshot={parameters:[...byId.values()],relationships:assigned,models:{}};
  const result=evaluateScenarioAgainstR0({reference,snapshot,name:"Anode mixer variant",captured:{parameterId:av,current:120,basis:{model:"Matrix sensitivity model",objectives:[{id:at,importance:1}]}}});
  assert.ok(Math.abs(result.nominal-.2)<1e-10);
  assert.deepEqual(result.basis.objectives.map(o=>o.id),[at]);
  assert.equal(snapshot.relationships.length,1);
});
