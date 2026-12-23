import assert from "node:assert/strict";
import test from "node:test";
import { buildScientificMonteCarloModel, captureScientificMonteCarlo, usesScientificUncertainty, usesEquipmentUncertainty, physicalReferenceKey, scientificReferencePayload, equipmentScientificOverlap, uncertaintyResultRows, uncertaintyResultSheets } from "./scientificMonteCarlo.js";
import { discoverJointInfluence, propagateJointInfluence } from "./jointInfluence.js";
import { kpiParameterChanges } from "./kpiParameterCase.js";

const prod=field=>JSON.stringify(["product_configuration","1",field]);
const eq=(branch,occ,field)=>JSON.stringify(["equipment_occurrence",branch,occ,field]);
const sei=prod("sei_state"), cei=prod("cei_state"), cat=eq("cathode","c","Mixing_Processingtime_Min"), ano=eq("anode","a","Mixing_Processingtime_Min"), formation=eq("assembly","f","Formation_Processingtime_Min");
const parameters=new Map([[sei,{referenceValue:.001,parameterName:"sei_state"}],[cei,{referenceValue:.001,parameterName:"cei_state"}],
  [cat,{referenceValue:100,equipmentId:1,parameterName:"processingtime_min"}],[ano,{referenceValue:200,equipmentId:2,parameterName:"processingtime_min"}],[formation,{referenceValue:100,equipmentId:3,parameterName:"processingtime_min"}]]);
const edge=(source,target,weight,extra={})=>({source,target,weight,weight_uncertainty:20,direction:"increase",sensitivity_category:"strong",...extra});
const scale=id=>parameters.get(id).referenceValue;

test("capture all controlled and propagated values, including zero changes, with nominal propagation parity",()=>{
  const controlled=new Map([[sei,-.0003],[cei,0]]);
  const groups=[[formation,[edge(sei,formation,.6),edge(cei,formation,.4)]]];
  const plan=discoverJointInfluence(groups,[...controlled.keys()],parameters);
  const model=buildScientificMonteCarloModel({plan,parameterById:parameters,controlled,getScale:scale});
  assert.equal(model.nodes.length,3);
  assert.deepEqual(model.nodes.map(n=>n.delta),[-.0003,0,null]);
  assert.equal(model.nodes[2].parameter.occurrence_id,"f");
  assert.deepEqual(model.groups,[{weights:[.4,.6],uncertainty:[20,20]}]); // sorted original source identities
  const calculated=propagateJointInfluence(plan,controlled,scale);
  const nominal=model.rows[0].links.reduce((sum,l)=>sum+(model.nodes[l.source].delta/model.nodes[l.source].scale)*l.coefficient*l.share*model.groups[0].weights[l.weight_index],0);
  assert.ok(Math.abs(nominal*100-calculated.changes.get(formation).nominal)<1e-10);
  assert.equal(kpiParameterChanges(parameters,[...calculated.changes].map(([id,c])=>[id,c.nominal])).find(c=>c.field==="processingtime_min").value,82);
});

test("inherited and split electrode edges reuse one original group and retain exact original total",()=>{
  const controlled=new Map([[sei,-.0003],[cei,-.0001]]);
  const catEdges=[edge(sei,cat,.6),edge(cei,cat,.4)];
  const anoEdges=catEdges.map(e=>({...e,target:ano,inheritedFrom:{source:e.source,target:e.target}}));
  const shared=[edge(cat,formation,.3,{sharedElectrodeWeight:true}),edge(ano,formation,.3,{sharedElectrodeWeight:true,inheritedFrom:{source:cat,target:formation}}),edge(sei,formation,.4)];
  const plan=discoverJointInfluence([[cat,catEdges],[ano,anoEdges],[formation,shared]],[...controlled.keys()],parameters);
  const model=buildScientificMonteCarloModel({plan,parameterById:parameters,controlled,getScale:scale});
  assert.equal(model.groups.length,2);
  assert.equal(model.rows[0].group,model.rows[1].group);
  const sharedRow=model.rows[2];
  const copies=sharedRow.links.filter(l=>l.share===.5);
  assert.equal(copies.length,2);
  assert.equal(copies[0].weight_index,copies[1].weight_index);
  assert.equal(model.groups[sharedRow.group].weights[copies[0].weight_index],.6);
});

test("invalid models leave ordinary capture available",()=>{
  const plan=discoverJointInfluence([], [sei],parameters);
  const captured=captureScientificMonteCarlo({plan,parameterById:parameters,controlled:new Map([[sei,-.0003]]),getScale:()=>0});
  assert.match(captured.scientificUncertaintyIssue,/positive numeric/);
  assert.equal(captured.scientificModel,undefined);
});

test("three modes and immutable physical reference payload",()=>{
  assert.equal(usesScientificUncertainty({enabled:true,mode:"scientific"}),true);
  assert.equal(usesEquipmentUncertainty({enabled:true,mode:"scientific"}),false);
  assert.equal(usesScientificUncertainty({enabled:true,mode:"combined"}),true);
  assert.equal(usesEquipmentUncertainty({enabled:true,mode:"combined"}),true);
  assert.equal(usesScientificUncertainty({enabled:false,mode:"combined"}),false);
  assert.equal(usesEquipmentUncertainty({enabled:true}),true);
  const old={plant_id:1,cathode_route:[{id:"A"}],anode_route:[],assembly_route:[]};
  const draft={...old,cathode_route:[{id:"A",uncertainty_parameter:"processing_time"}],uncertainty:{mode:"combined",seed:42,iterations:100}};
  assert.equal(physicalReferenceKey(JSON.stringify(["draft",old])),physicalReferenceKey(JSON.stringify(["draft",draft])));
  const payload=scientificReferencePayload({payload:old},draft);
  assert.equal(payload.cathode_route[0].uncertainty_parameter,"processing_time");
  assert.equal(old.cathode_route[0].uncertainty_parameter,undefined);
  assert.notEqual(physicalReferenceKey(JSON.stringify(["draft",{...old,plant_id:2}])),physicalReferenceKey(JSON.stringify(["draft",draft])));
});

test("overlap is occurrence-specific and both range ends are protected",()=>{
  const simulationCase={scientific_model:{nodes:[{parameter:{scope:"equipment",branch:"assembly",occurrence_id:"f",field:"processing_time_max"}}]}};
  assert.equal(equipmentScientificOverlap(simulationCase,"assembly",{id:"f"},{kind:"processing_time"}),true);
  assert.equal(equipmentScientificOverlap(simulationCase,"assembly",{id:"other"},{kind:"processing_time"}),false);
  assert.equal(equipmentScientificOverlap(simulationCase,"assembly",{id:"f"},{kind:"speed"}),false);
});

test("uncertainty table and Excel use actual R0 capacity, keep missing reference data blank",()=>{
  const result={mode:"scientific",iterations:100,seed:42,metrics:{cost_per_kwh:{deterministic:12,p5:10,p50:12,p95:14}}};
  const ref={product:{cell_capacity_kwh:.01},capacity:{required_good_cells_day:1000},overall:{costs:{total:100}}};
  const row=uncertaintyResultRows(result,ref)[0];
  assert.equal(row.reference,10);
  assert.deepEqual(uncertaintyResultSheets(result,ref)[0].rows[0],["Cost per kWh (€/kWh)",10,12,10,12,14,null,null,null]);
  assert.equal(uncertaintyResultRows(result,{...ref,product:{}})[0].reference,null);
});
