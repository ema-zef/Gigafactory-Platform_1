import assert from "node:assert/strict";
import test from "node:test";
import { canCompareReference, isSavedScenarioReference, referenceDifference, savedScenarioReference, simulationReferenceFor, dailyProducedKwh, costPerProducedKwh, referenceComparisonRows, referenceKpiSheets, productionOutputDiffers, fixedEnergyOutputComparison, cellCapacityCaseCheck } from "./scenarioReference.js";

const baseline = { overall: { costs: { total: 100 } }, capacity: { required_good_cells_day: 1000 } };
const analysed = { overall: { costs: { total: 125 } }, capacity: { required_good_cells_day: 1200 } };
const snapshot = { scenario_id: 7, scenario_name: "Reference route", line_type: "Pilot Line", result_json: baseline, route_json: { plant_id: 1, product_id: 2 }, interdependency_relationships: [{ source: "A", target: "B", direction: "increase" }] };

test("saved R0 uses its saved result, not a recalculation or the active scenario", () => {
  const active = { route: { plant_id: 3 }, result: analysed, relationships: [{ source: "X", target: "Y", direction: "decrease" }] };
  const original = JSON.stringify(active);
  const reference = savedScenarioReference(snapshot, "7");
  assert.equal(reference.id, "saved:7");
  assert.equal(reference.name, "Reference route");
  assert.equal(reference.lineType, "Pilot Line");
  assert.deepEqual(reference.result, baseline);
  assert.equal(JSON.stringify(active), original);
  assert.equal(reference.payload, undefined);
  assert.equal(reference.token, undefined);
  assert.ok(isSavedScenarioReference(JSON.parse(JSON.stringify(reference))));
});

test("a saved reference does not change the active simulation or its reference token", () => {
  const saved = savedScenarioReference(snapshot, 7);
  assert.equal(simulationReferenceFor(saved), null);
  const captured = { id: "live-r0", routeKey: "route-A", payload: { plant_id: 4 }, token: "token", result: baseline };
  assert.equal(simulationReferenceFor(captured), captured);
  assert.equal(simulationReferenceFor(null), null);
});

test("saved R0 compares independent results, while captured references require matching backend IDs", () => {
  const saved = savedScenarioReference(snapshot, 7);
  assert.ok(canCompareReference(saved, analysed));
  assert.ok(canCompareReference(saved, { ...analysed, reference_scenario_id: "different" }));
  const live = { id: "live-r0", token: "token", result: baseline };
  assert.equal(canCompareReference(live, analysed), false);
  assert.equal(canCompareReference(live, { ...analysed, reference_scenario_id: "different" }), false);
  assert.ok(canCompareReference(live, { ...analysed, reference_scenario_id: "live-r0" }));
  for (const missing of [null, [], {}, undefined]) assert.equal(canCompareReference(saved, missing), false);
});

test("missing, empty, malformed and incorrectly identified snapshots are rejected", () => {
  for (const result_json of [null, undefined, [], {}, "invalid"]) assert.throws(() => savedScenarioReference({ ...snapshot, result_json }, 7), /valid result snapshot/);
  assert.throws(() => savedScenarioReference(snapshot, 8), /valid result snapshot/);
  assert.throws(() => savedScenarioReference(null, 7), /valid result snapshot/);
});

test("KPI differences preserve valid zeroes, avoid missing data and omit percentage if R0 is zero", () => {
  assert.deepEqual(referenceDifference(100, 125), { change: 25, percent: 25 });
  assert.deepEqual(referenceDifference(100, 75), { change: -25, percent: -25 });
  assert.deepEqual(referenceDifference(100, 0), { change: -100, percent: -100 });
  assert.deepEqual(referenceDifference(0, 20), { change: 20, percent: undefined });
  assert.deepEqual(referenceDifference(null, 10), { change: undefined, percent: undefined });
  assert.deepEqual(referenceDifference(10, undefined), { change: undefined, percent: undefined });
});

const kpiResult=(cost=1000,cells=10000,capacity=.01)=>({overall:{costs:{total:cost},energy:{total:777}},capacity:{required_good_cells_day:cells},product:{cell_capacity_kwh:capacity}});
const costRow=(reference,result)=>referenceComparisonRows(reference,result).find(row=>row.label==="Cost per kWh (€/kWh)");
const saved=result=>({source:"saved",id:"saved:27",result});

test("cost per manufactured kWh uses each scenario's own daily good cells and cell capacity",()=>{
  const base=kpiResult(1000,10000,.01), current=kpiResult(1200,10000,.02);
  const original=JSON.stringify([base,current]);
  assert.equal(dailyProducedKwh(base),100);
  assert.equal(dailyProducedKwh(current),200);
  assert.equal(costPerProducedKwh(base),10);
  assert.equal(costPerProducedKwh(current),6);
  assert.deepEqual(costRow(saved(base),current),{label:"Cost per kWh (€/kWh)",baseline:10,current:6,change:-4,percent:-40});
  assert.equal(productionOutputDiffers(base,current),true);
  assert.equal(JSON.stringify([base,current]),original);
  // Factory electricity use is intentionally unrelated to produced battery kWh.
  assert.equal(costPerProducedKwh({...current,overall:{...current.overall,energy:{total:1e6}}}),6);
});

test("missing, zero or invalid capacity/throughput and missing cost do not become zero or Infinity",()=>{
  for (const data of [
    {...kpiResult(),product:undefined},
    kpiResult(100,0,.01),kpiResult(100,-1,.01),kpiResult(100,100,0),kpiResult(100,100,-.01),
    kpiResult(100,100,""),kpiResult(100,100,null),kpiResult(100,true,.01),
    kpiResult(null,100,.01),kpiResult("",100,.01),kpiResult(Infinity,100,.01),
    kpiResult(100,1e308,1e308),
  ]) assert.equal(costPerProducedKwh(data),undefined);
  assert.equal(costPerProducedKwh(kpiResult(0,100,.01)),0);
  assert.equal(costPerProducedKwh(kpiResult("100","100",".01")),100);
});

test("cost intensity comparison leaves missing historical values blank and honors captured reference matching",()=>{
  const old={...kpiResult(),product:undefined},current=kpiResult();
  const row=costRow(saved(old),current);
  assert.equal(row.baseline,undefined);
  assert.equal(row.current,10);
  assert.equal(row.change,undefined);
  assert.deepEqual(referenceKpiSheets(saved(old),current)[0].rows.find(r=>r[0]===row.label),[row.label,null,10,null,null]);
  const captured={id:"R1",result:kpiResult()};
  assert.equal(costRow(captured,current).current,undefined);
  assert.equal(costRow(captured,{...current,reference_scenario_id:"R1"}).current,10);
  assert.equal(costRow(saved(kpiResult(0)),current).percent,undefined);
});

test("doubling cell capacity halves required good cells at a fixed kWh output, so unchanged daily cost gives unchanged cost per kWh",()=>{
  const base=kpiResult(1000,10000,.00997),current=kpiResult(1000,5000,.01994);
  assert.equal(dailyProducedKwh(base),dailyProducedKwh(current));
  assert.equal(fixedEnergyOutputComparison(base,current),true);
  assert.equal(costRow(saved(base),current).change,0);
  assert.ok(Math.abs(costRow(saved(base),{...current,overall:{costs:{total:800}}}).percent+20)<1e-10);
  const rows=referenceComparisonRows(saved(base),current);
  assert.equal(rows.some(r=>r.label==="Cell capacity (kWh/cell)"),false);
  assert.equal(referenceKpiSheets(saved(base),current)[0].rows.some(r=>r[0]==="Cell capacity (kWh/cell)"),false);
  assert.equal(rows.find(r=>r.label==="Battery energy produced (kWh/day)").change,0);
  assert.ok(referenceKpiSheets(saved(base),current)[1].rows.some(r=>r[0]==="Fixed energy output"));
});

test("verify the actual returned capacity, distinguish pending, skipped, missing and contradictory backend values",()=>{
  const change={scope:"product",field:"cell_capacity_kwh",record_id:1,value:.01994};
  const selected={name:"J1",changes:[change]};
  const result={...kpiResult(1000,5000,.01994),simulation_case:{name:"J1",applied:[change],skipped:[]}};
  assert.equal(cellCapacityCaseCheck(selected,result).state,"matched");
  assert.equal(cellCapacityCaseCheck(selected,result,true).state,"pending");
  assert.equal(cellCapacityCaseCheck(selected,{...result,simulation_case:{...result.simulation_case,name:"J2"}}).state,"pending");
  assert.equal(cellCapacityCaseCheck(selected,{...result,simulation_case:{name:"J1",applied:[],skipped:[change]}}).state,"skipped");
  assert.equal(cellCapacityCaseCheck(selected,{...result,product:undefined}).state,"missing");
  const contradictory={...result,product:{cell_capacity_kwh:.00997}};
  assert.equal(cellCapacityCaseCheck(selected,contradictory).state,"mismatch");
  assert.equal(costPerProducedKwh(contradictory),1000/(5000*.00997));
  assert.equal(cellCapacityCaseCheck({name:"J1",changes:[]},result),null);
});
