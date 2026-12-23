import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_UNCERTAINTY, eligibleParameter } from "./routeUncertainty.js";
import { equipmentUnits } from "./equipmentUnits.js";
import { productUnits } from "./productUnits.js";
import { productionUnits } from "./productionUnits.js";

test("deterministic simulation is the default", () => assert.equal(DEFAULT_UNCERTAINTY.enabled,false));
test("roll speed takes precedence over cycle time", () => {
  assert.deepEqual(eligibleParameter({process_category:"ROLL",speed_m_min:10,speed_max:30,processingtime_min:3,processing_time_max:7,capacity:4}),
    {kind:"speed",low:10,high:30,unit:"m/min",valid:true});
});
test("batch, cell, and non-speed roll machines use processing time", () => {
  for (const process_category of ["MASS","CELL","ROLL"]) assert.deepEqual(eligibleParameter({process_category,processingtime_min:10,processing_time_max:20,capacity:4}),
    {kind:"processing_time",low:10,high:20,unit:"min",valid:true});
});
test("invalid, missing and inverted bounds cannot be selected; equal bounds are valid", () => {
  for (const speed_max of [null,"",0,5,Infinity]) assert.equal(eligibleParameter({process_category:"ROLL",speed_m_min:10,speed_max}).valid,false);
  assert.equal(eligibleParameter({process_category:"ROLL",speed_m_min:10,speed_max:10}).valid,true);
  assert.equal(eligibleParameter({process_category:"CELL",capacity:5}),null);
});
test("production unit mappings are retained alongside staging-specific metadata", () => {
  assert.equal(Object.keys(equipmentUnits).length,23); // 21 units + N/A + legacy processing-time alias
  assert.equal(equipmentUnits.no_of_operators_min,"");
  assert.equal(equipmentUnits.speed_m_min,"m/min");
  assert.equal(Object.keys(productUnits).length,70);
  assert.equal(productUnits["cathode_am_w%"],"W%");
  assert.equal(Object.keys(productionUnits).length,11);
  assert.equal(productionUnits.operator_rate,"€/h");
  assert.equal(productionUnits.floor_space,"m²");
});

test("Product Configurator displays the requested material property units", () => {
  const expected = { particle_size: "nm", slurry_viscosity: "mPa·s", sei_state: "nm", cei_state: "nm", porosity: "%", residual_moisture: "w%", density: "kg·m⁻³" };
  for (const [field, unit] of Object.entries(expected)) assert.equal(productUnits[field], unit, field);
});
