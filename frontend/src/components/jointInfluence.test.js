import assert from "node:assert/strict";
import test from "node:test";
import { discoverJointInfluence, propagateJointInfluence } from "./jointInfluence.js";
import { processObjective } from "./automaticInfluence.js";
import { evaluateScientificResponses } from "./scientificWeights.js";

const options=new Map(Object.entries({A:{parameterName:"thickness",referenceValue:100},B:{parameterName:"temperature",referenceValue:200},T:{parameterName:"speed",referenceValue:50},I:{parameterName:"viscosity",referenceValue:10},U:{parameterName:"processingtime_min",referenceValue:20}}));
const edge=(source,target,weight=1,direction="increase",category="strong",uncertainty=0)=>({source,target,weight,direction,sensitivity_category:category,weight_uncertainty:uncertainty});
const scale=id=>options.get(id).referenceValue;
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);

test("simultaneous sources combine using one jointly normalized uncertain weight group",()=>{
  const plan=discoverJointInfluence([["T",[edge("A","T",.5,"increase","strong",50),edge("B","T",.5,"increase","strong",50)]]],["A","B"],options);
  const propagation=propagateJointInfluence(plan,new Map([["A",10],["B",-20]]),scale);
  const target=propagation.changes.get("T"); near(target.nominal,0);near(target.lower,-2.5);near(target.upper,2.5);
  const response={id:"T",edges:plan.objectives[0][1],lambda:1,q:1,targetReference:50,reference:50,terms:propagation.termsByTarget.get("T")};
  const impact=evaluateScientificResponses([response],1);near(impact.change,0);near(impact.lower,-.05);near(impact.upper,.05);
  assert.equal(impact.classification,"inconclusive");
});

test("controlled inputs stay at chosen values even when one has incoming links from another",()=>{
  const groups=[["B",[edge("A","B")]], ["I",[edge("B","I")]], ["T",[edge("I","T")]], ["U",[edge("A","U",1,"decrease")]]];
  const plan=discoverJointInfluence(groups,["A","B"],options);
  assert.equal(plan.affected.some(([id])=>id==="B"),false);
  assert.deepEqual(new Set(plan.objectives.map(([id])=>id)),new Set(["T","U"]));
  const result=propagateJointInfluence(plan,new Map([["A",10],["B",20]]),scale);
  near(result.changes.get("B").nominal,20);near(result.changes.get("I").nominal,1);near(result.changes.get("T").nominal,5);near(result.changes.get("U").nominal,-2);
  const responses=plan.objectives.map(([id,edges])=>({id,edges,lambda:.5,q:processObjective(options.get(id)),targetReference:scale(id),reference:scale(id),terms:result.termsByTarget.get(id)}));
  near(evaluateScientificResponses(responses,1).change,.1);
});

test("a controlled performance variable counts directly, and stable joint feedback can be solved",()=>{
  const direct=discoverJointInfluence([], ["A","T"],options);
  const directResult=propagateJointInfluence(direct,new Map([["A",2],["T",5]]),scale);
  assert.equal(directResult.termsByTarget.get("T")[0].y,5);
  const plan=discoverJointInfluence([["I",[edge("A","I",.4),edge("B","I",.4),edge("T","I",.2)]],["T",[edge("I","T",1,"increase","moderate")]]],["A","B"],options);
  assert.equal(plan.cyclic,true);
  const result=propagateJointInfluence(plan,new Map([["A",10],["B",20]]),scale);
  near(result.changes.get("I").nominal,10*(.08/.9));
  near(result.changes.get("T").nominal,50*.5*(.08/.9));
  assert.ok(result.changes.get("T").lower<=result.changes.get("T").nominal&&result.changes.get("T").upper>=result.changes.get("T").nominal);
  assert.throws(()=>propagateJointInfluence(plan,new Map([["A",10]]),scale),/Every selected input/);
});
