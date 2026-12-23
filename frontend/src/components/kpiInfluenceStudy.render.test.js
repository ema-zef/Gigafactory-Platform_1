import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { createServer } from "vite";

test("KPI influence panel exposes independent reference, shared importance and safe capture controls", async()=>{
  const server=await createServer({cacheDir:"node_modules/.vite-kpi-influence-render",server:{middlewareMode:true},appType:"custom"});
  try {
    const {default:Panel}=await server.ssrLoadModule("/src/components/KpiInfluenceStudy.jsx");
    const result={overall:{costs:{total:100},carbon:{total:50},energy:{total:100},machines:2},capacity:{required_good_cells_day:100},product:{cell_capacity_kwh:1}};
    const reference={id:"saved:1",source:"saved",name:"Reference Test",result};
    const render=props=>renderToString(React.createElement(Panel,props));
    const html=render({reference,result,scenarioName:"S0"});
    assert.match(html,/Techno-Economic and Environmental Influence Map/);
    assert.match(html,/Reference Test/);
    assert.match(html,/Cost per produced kWh/);
    assert.match(html,/GHG per produced kWh/);
    assert.match(html,/Factory energy per produced kWh/);
    assert.match(html,/Total equipment required/);
    assert.match(html,/value="40"/); assert.match(html,/value="30"/);
    assert.match(html,/<button type="button">Plot displayed KPI result<\/button>/);
    assert.match(html,/aria-label="Techno-economic and environmental influence map against R0"/);
    const old=render({reference,result:{...result,uncertainty:{iterations:100}}});
    assert.match(old,/aligned KPI draws/);
    assert.match(old,/<button type="button" disabled="">Plot displayed KPI result<\/button>/);
    const pending=render({reference,result,busy:true});
    assert.match(pending,/<button type="button" disabled="">Plot displayed KPI result<\/button>/);
    assert.match(render({reference:null,result}),/Load a saved Reference Scenario/);
  } finally {await server.close();}
});
