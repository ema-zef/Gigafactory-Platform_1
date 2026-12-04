import assert from "node:assert/strict";
import test from "node:test";
import { kpiChartData, KPI_SERIES } from "./uncertaintyCharts.js";

const summary={min:2,max:6,p5:2.2,p25:3,p50:4,p75:5,p95:5.8,deterministic:1};
const bins=[{min:2,max:4,count:30},{min:4,max:6,count:70}];

test("KPI chart data shows sampled quartiles, empirical shares and a baseline outside the range",()=>{
  const result={metrics:{cost_per_cell:summary},histograms:{cost_per_cell:bins}};
  const chart=kpiChartData(result,"cost_per_cell");
  assert.equal(chart.boxAvailable,true);
  assert.deepEqual([chart.low,chart.high],[1,6]);
  assert.deepEqual(chart.histogram.map(b=>b.share),[30,70]);
  assert.equal(chart.total,100);
  assert.equal(chart.maxShare,70);
});

test("equal outcomes retain a finite domain and 100 percent sample frequency",()=>{
  const fixed=Object.fromEntries(Object.keys(summary).map(key=>[key,0]));
  const chart=kpiChartData({metrics:{carbon_per_cell:fixed},histograms:{carbon_per_cell:[{min:0,max:0,count:1000}]}},"carbon_per_cell");
  assert.equal(chart.boxAvailable,true);
  assert.ok(chart.high>chart.low);
  assert.equal(chart.histogram[0].share,100);
});

test("older saved scenarios preserve their available cost histogram without inventing quartiles",()=>{
  const {p25,p75,...oldSummary}=summary;
  const old={metrics:{cost_per_cell:oldSummary,carbon_per_cell:oldSummary},cost_histogram:bins};
  assert.equal(kpiChartData(old,"cost_per_cell").boxAvailable,false);
  assert.equal(kpiChartData(old,"cost_per_cell").histogram.length,2);
  assert.equal(kpiChartData(old,"carbon_per_cell").histogram.length,0);
  assert.equal(kpiChartData(old,"energy_per_cell"),null);
});

test("cost, CO₂ and energy all support daily and per-cell data",()=>{
  const metricKeys=KPI_SERIES.flatMap(s=>[s.perCell,s.daily]);
  assert.equal(new Set(metricKeys).size,6);
  const result={metrics:Object.fromEntries(metricKeys.map(k=>[k,summary])),histograms:Object.fromEntries(metricKeys.map(k=>[k,bins]))};
  for(const key of metricKeys) assert.equal(kpiChartData(result,key).histogram.length,2);
});
