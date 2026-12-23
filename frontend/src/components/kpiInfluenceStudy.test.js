import {test} from "node:test";
import assert from "node:assert/strict";
import {captureKpiCase,scoreKpiCase,DEFAULT_KPI_WEIGHTS,kpiReferenceKey,kpiStudySheets,kpiValues,validateKpiWeights} from "./kpiInfluenceStudy.js";
const result=(cost=100,carbon=100,energy=100,machines=100,cells=100,capacity=1)=>({overall:{costs:{total:cost},carbon:{total:carbon},energy:{total:energy},machines},capacity:{required_good_cells_day:cells},product:{cell_capacity_kwh:capacity},production_mode:"finished_cells"});
const ref={id:"saved:1",source:"saved",name:"R0",result:result()};
const weighted={cost_per_kwh:50,carbon_per_kwh:50,energy_per_kwh:0,machines:0};
const drawResult=(base,draws)=>({...base,uncertainty:{mode:"scientific",iterations:draws.cost_per_kwh.length,seed:42,kpi_draws:draws}});
const near=(x,y)=>assert.ok(Math.abs(x-y)<1e-10,`${x} != ${y}`);

test("KPI intensities use each run's own produced battery energy",()=>{
  assert.deepEqual(kpiValues(result(100,50,200,30,50,2)),{cost_per_kwh:1,carbon_per_kwh:.5,energy_per_kwh:2,machines:30});
  assert.deepEqual(kpiValues(result(100,50,200,30,50,1)),{cost_per_kwh:2,carbon_per_kwh:1,energy_per_kwh:4,machines:30});
});
test("nominal weighted score rewards lower costs and penalizes increased machines",()=>{
  const p=scoreKpiCase(captureKpiCase(ref,result(90,80,70,200),"J1"),ref,DEFAULT_KPI_WEIGHTS);
  near(p.nominal,.06);assert.equal(p.margin,null);assert.equal(p.region,"favourable");
  assert.equal(p.favourableShare,null);assert.equal(p.contributions.length,4);
});
test("joint samples preserve correlation instead of combining separate marginal quantiles",()=>{
  const base=result(90,90,100,100);
  const p=scoreKpiCase(captureKpiCase(ref,drawResult(base,{cost_per_kwh:[.5,1.3],carbon_per_kwh:[1.3,.5],energy_per_kwh:[1,1],machines:[100,100]})),ref,weighted);
  near(p.nominal,.1);near(p.lower,.1);near(p.upper,.1);near(p.margin,.1);near(p.p5,.1);near(p.p95,.1);
  assert.equal(p.favourableShare,1);assert.equal(p.region,"favourable");
});
test("a reversal yields conditional favourable and a negative empirical margin",()=>{
  const p=scoreKpiCase(captureKpiCase(ref,drawResult(result(90,90),{cost_per_kwh:[.5,1.2],carbon_per_kwh:[.5,1.2],energy_per_kwh:[1,1],machines:[100,100]})),ref,weighted);
  near(p.nominal,.1);near(p.margin,-.2);assert.equal(p.region,"conditionalFavourable");assert.equal(p.favourableShare,.5);
});
test("higher KPI burden across all draws is unfavourable even with positive direction margin",()=>{
  const p=scoreKpiCase(captureKpiCase(ref,drawResult(result(120,120),{cost_per_kwh:[1.1,1.4],carbon_per_kwh:[1.1,1.4],energy_per_kwh:[1,1],machines:[100,100]})),ref,weighted);
  assert.equal(p.region,"unfavourable");near(p.margin,.1);assert.equal(p.favourableShare,0);
});
test("nominal outside sample range is included but does not change observed percentiles",()=>{
  const p=scoreKpiCase(captureKpiCase(ref,drawResult(result(80,80),{cost_per_kwh:[.9,.95],carbon_per_kwh:[.9,.95],energy_per_kwh:[1,1],machines:[100,100]})),ref,weighted);
  near(p.upper,.2);near(p.sampleMax,.1);near(p.p95,.0975);
});
test("older marginal-only results, invalid draws and missing reference metrics are rejected",()=>{
  assert.throws(()=>captureKpiCase(ref,{...result(),uncertainty:{iterations:100,metrics:{}}}),/aligned KPI draws/);
  assert.throws(()=>captureKpiCase(ref,drawResult(result(),{cost_per_kwh:[1],carbon_per_kwh:[1],energy_per_kwh:[-1],machines:[100]})),/aligned KPI draws/);
  assert.throws(()=>captureKpiCase({...ref,result:result(0)},result()),/positive values/);
  assert.throws(()=>captureKpiCase(ref,{...result(),production_mode:"cell_equivalent_electrodes"}),/cannot be compared/);
});
test("weights must total 100 percent, and R0 changes invalidate captured cases",()=>{
  assert.throws(()=>validateKpiWeights({...DEFAULT_KPI_WEIGHTS,machines:0}),/total 100/);
  const captured=captureKpiCase(ref,result());
  const changed={...ref,result:result(200)};
  assert.notEqual(kpiReferenceKey(ref),kpiReferenceKey(changed));
  assert.throws(()=>scoreKpiCase(captured,changed,DEFAULT_KPI_WEIGHTS),/different R0/);
});
test("captures freeze draws, reweight consistently, and export all KPI contributions",()=>{
  const raw=drawResult(result(90,80,70,200),{cost_per_kwh:[.9],carbon_per_kwh:[.8],energy_per_kwh:[.7],machines:[200]});
  const captured={...captureKpiCase(ref,raw,"S0"),id:"K1"};
  raw.uncertainty.kpi_draws.cost_per_kwh[0]=50;
  const p=scoreKpiCase(captured,ref,{cost_per_kwh:100,carbon_per_kwh:0,energy_per_kwh:0,machines:0});
  near(p.nominal,.1);near(p.margin,.1);
  const sheets=kpiStudySheets([p],ref,{cost_per_kwh:100,carbon_per_kwh:0,energy_per_kwh:0,machines:0});
  assert.equal(sheets[0].rows[0][0],"K1");assert.equal(sheets[1].rows.length,4);
  assert.equal(captureKpiCase(ref,result(100,100,100,100,200,1)).differentOutput,true);
});
