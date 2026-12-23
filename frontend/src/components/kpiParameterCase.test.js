import assert from "node:assert/strict";
import test from "node:test";
import { kpiParameterChanges } from "./kpiParameterCase.js";
import { resolveDraftSimulation } from "./scenarioDraft.js";
import { discoverJointInfluence, propagateJointInfluence } from "./jointInfluence.js";

test("KPI case retains the equipment occurrence and raw database field for each nominal change", () => {
  const equipment = JSON.stringify(["equipment_occurrence", "cathode", "route-occurrence", "Coating_Speed_M_Min"]);
  const product = JSON.stringify(["product_configuration", "8", "cell_capacity_kwh"]);
  const parameters = new Map([
    [equipment, { equipmentId: 7, parameterName: "speed_m_min", referenceValue: 20 }],
    [product, { referenceValue: null }],
  ]);
  assert.deepEqual(kpiParameterChanges(parameters, [[equipment, -3], [product, 1]]), [
    { scope: "equipment", record_id: 7, field: "speed_m_min", branch: "cathode", occurrence_id: "route-occurrence", value: 17 },
  ]);
});

test("doubling cell capacity is retained as an absolute product override even if it is disconnected from the scored objective",()=>{
  const id=JSON.stringify(["product_configuration","8","cell_capacity_kwh"]);
  const params=new Map([[id,{value:id,parameterName:"cell_capacity_kwh",referenceValue:.00997}]]);
  const plan=discoverJointInfluence([], [id], params);
  const computed=propagateJointInfluence(plan,new Map([[id,.00997]]),id=>params.get(id).referenceValue);
  const changes=kpiParameterChanges(params,[...computed.changes].map(([id,change])=>[id,change.nominal]));
  assert.deepEqual(changes,[{scope:"product",record_id:8,field:"cell_capacity_kwh",value:.01994}]);
  const draft={plant_id:1,product_id:8,cathode_route:[],anode_route:[],assembly_route:[],simulation_case:{name:"J1",changes}};
  const payload=resolveDraftSimulation(draft,{plants:[{id:1,code:"P"}],products:[{id:8,code:"C1"}],equipment:[]});
  assert.deepEqual(payload.simulation_case,draft.simulation_case);
});
