import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";
import React from "react";
import { renderToString } from "react-dom/server";

test("uncertainty result renders three box plots and three empirical distributions",async()=>{
  const server=await createServer({cacheDir:"node_modules/.vite-uncertainty-render",server:{middlewareMode:true},appType:"custom"});
  try{
    const {default:Charts}=await server.ssrLoadModule("/src/components/KpiUncertaintyCharts.jsx");
    const keys=["cost_per_cell","carbon_per_cell","energy_per_cell","daily_cost","daily_carbon","daily_energy"];
    const summary={min:2,max:6,p5:2.2,p25:3,p50:4,p75:5,p95:5.8,deterministic:1};
    const bins=[{min:2,max:4,count:30},{min:4,max:6,count:70}];
    const result={metrics:Object.fromEntries(keys.map(k=>[k,summary])),histograms:Object.fromEntries(keys.map(k=>[k,bins]))};
    const html=renderToString(React.createElement(Charts,{result}));
    assert.equal((html.match(/role="img"/g)||[]).length,6);
    assert.match(html,/CO₂ emissions box plot/);
    assert.match(html,/Cost empirical distribution/);
    assert.match(html,/Energy consumption box plot/);
    assert.match(html,/Deterministic:/);
    assert.match(html,/Per day/);
    assert.doesNotMatch(html,/NaN|Infinity|undefined/);
    const {p25,p75,...legacy}=summary;
    const oldHtml=renderToString(React.createElement(Charts,{result:{metrics:{cost_per_cell:legacy,carbon_per_cell:legacy,energy_per_cell:legacy},cost_histogram:bins}}));
    assert.equal((oldHtml.match(/role="img"/g)||[]).length,1);
    assert.match(oldHtml,/Rerun the uncertainty simulation to calculate quartiles/);
  }finally{await server.close();}
});
