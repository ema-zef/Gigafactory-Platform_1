import assert from "node:assert/strict";
import test from "node:test";
import { categoryLocalSlope, sensitivityCategories } from "./relationshipSensitivity.js";
import { initializeMatrixWeights, restoreMissingSensitivityCategories, setMatrixSensitivity, setMatrixWeight, updateMatrixDependency } from "./matrixWeights.js";
import { buildOccurrenceEquipmentParameters, resolveMatrixReferenceOption } from "./interdependencyMatrix.js";
import { discoverInfluence, propagateLinearInfluence } from "./automaticInfluence.js";

const near = (a,b) => assert.ok(Math.abs(a-b)<1e-10, `${a} ≠ ${b}`);

test("weak/moderate/strong convert a relative change to physical target units without applying weight twice", () => {
  for (const [category, expected] of [["weak",.5],["moderate",1],["strong",2]]) {
    near(.2 * categoryLocalSlope(category,.1,100) * .01, expected);
  }
  assert.deepEqual(sensitivityCategories,{weak:.25,moderate:.5,strong:1});
  assert.throws(()=>categoryLocalSlope("",.1,100),/Assign/);
  assert.throws(()=>categoryLocalSlope("strong",0,100),/positive/);
  assert.throws(()=>categoryLocalSlope("strong",1,null),/positive/);
});

test("category persists through weight edits, direction edits, and JSON normalization", () => {
  const edges=[{source:"A",target:"T",direction:"increase",weight:.6},{source:"B",target:"T",direction:"decrease",weight:.4}];
  const selected=setMatrixSensitivity(edges,"A","T","moderate");
  const stored=initializeMatrixWeights(JSON.parse(JSON.stringify(selected)));
  assert.equal(stored[0].sensitivity_category,"moderate");
  assert.equal(stored[1].sensitivity_category,undefined);
  const weighted=setMatrixWeight(stored,"A","T",7);
  const direction=updateMatrixDependency(weighted,"A","T","decrease");
  assert.equal(direction.find(edge=>edge.source==="A").sensitivity_category,"moderate");
  assert.equal(setMatrixSensitivity(direction,"A","T","").find(edge=>edge.source==="A").sensitivity_category,undefined);
});

test("reopened server snapshot restores only matching missing local categories, never stale edges", () => {
  const saved=[{source:"A",target:"T",direction:"increase",weight:.5},{source:"B",target:"T",direction:"decrease",weight:.5,sensitivity_category:"strong"}];
  const draft=[{...saved[0],sensitivity_category:"moderate"},{...saved[1],sensitivity_category:"weak"},{source:"X",target:"Y",direction:"increase",weight:1,sensitivity_category:"strong"}];
  const result=restoreMissingSensitivityCategories(saved,draft);
  assert.equal(result.length,2);
  assert.equal(result[0].sensitivity_category,"moderate");
  assert.equal(result[1].sensitivity_category,"strong");
  assert.equal(restoreMissingSensitivityCategories([{...saved[0],direction:"decrease"},saved[1]],draft)[0].sensitivity_category,undefined);
});

test("scientific reference uses the matching configured route override without changing the original equipment value", () => {
  const [option]=buildOccurrenceEquipmentParameters([{stepId:"ui",occurrenceId:"stable",equipmentId:7,branch:"cathode",process:"Drying",equipmentRecord:{temperature:null,interdependency_parameters:{temperature:true}}}]);
  const configured=resolveMatrixReferenceOption(option,{ui:{temperature:100}},{ui:"7"});
  assert.equal(configured.referenceValue,100);
  assert.equal(configured.originalReferenceValue,null);
  assert.equal(option.referenceValue,null);
  assert.equal(resolveMatrixReferenceOption(option,{ui:{temperature:100}},{ui:"8"}).referenceValue,null);
});

test("relative categories automatically propagate through intermediate references and ignore fixed sources", () => {
  const options=new Map([["A",{referenceValue:100,parameterName:"thickness"}],["B",{referenceValue:200,parameterName:"temperature"}],["C",{referenceValue:50,parameterName:"speed"}],["D",{referenceValue:2,parameterName:"other"}]]);
  const groups=[["B",[{source:"A",target:"B",weight:.5,direction:"increase",sensitivity_category:"strong"},{source:"D",target:"B",weight:.5,direction:"increase"}]],["C",[{source:"B",target:"C",weight:1,direction:"decrease",sensitivity_category:"moderate"}]]];
  const plan=discoverInfluence(groups,"A",options);
  const result=propagateLinearInfluence(plan,"A",10,(target,source,edge)=>categoryLocalSlope(edge.sensitivity_category,options.get(source).referenceValue,options.get(target).referenceValue));
  near(result.slopes.get("B").nominal*10,10);
  near(result.slopes.get("C").nominal*10,-1.25);
  assert.equal(result.localCoefficients.length,2);
});
