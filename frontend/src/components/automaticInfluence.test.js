import assert from "node:assert/strict";
import test from "node:test";
import { discoverInfluence, objectiveSensitivityBounds, processObjective, propagateLinearInfluence, propagateCategoricalInfluence } from "./automaticInfluence.js";
import { evaluateScientificResponses } from "./scientificWeights.js";

const options = new Map(Object.entries({ A:{parameterName:"container_volume"}, B:{parameterName:"temperature"}, C:{parameterName:"speed_m_min"}, D:{parameterName:"processingtime_min"}, E:{parameterName:"other"}, F:{parameterName:"speed_max"} }));
const e = (source,target,weight=1,direction="increase",weight_uncertainty=0) => ({source,target,weight,direction,weight_uncertainty});
const groups = [["C", [e("B","C")]], ["D", [e("A","D",1,"decrease")]], ["B", [e("A","B",.6,"increase",50), e("E","B",.4,"increase",25)]], ["F",[e("E","F")]]];
const near = (a,b) => assert.ok(Math.abs(a-b)<1e-10, `${a} ≠ ${b}`);

test("matrix discovers direct and indirect process objectives automatically, not unrelated targets", () => {
  assert.equal(processObjective({parameterName:"processing_time_max"}), -1);
  assert.equal(processObjective({parameterName:"speed_m_min"}), 1);
  assert.equal(processObjective({parameterName:"speed_max"}), 1);
  assert.equal(processObjective({parameterName:"temperature"}), null);
  const plan=discoverInfluence(groups,"A",options);
  assert.deepEqual(plan.objectives.map(([id])=>id),["C","D"]);
  assert.deepEqual(new Set(plan.affected.map(([id])=>id)),new Set(["B","C","D"]));
  assert.ok(plan.ordered.findIndex(([id])=>id==="B")<plan.ordered.findIndex(([id])=>id==="C"));
  assert.equal(plan.cyclic,false);
});

test("local slopes propagate over paths, keep other inputs fixed, and conserve joint weight bounds", () => {
  const plan=discoverInfluence(groups,"A",options);
  const slope=(target,source)=>({"B:A":2,"C:B":3,"D:A":4}[`${target}:${source}`]);
  const propagated=propagateLinearInfluence(plan,"A",10,slope);
  const {slopes,termsByTarget}=propagated;
  near(slopes.get("B").nominal,1.2); near(slopes.get("B").lower,1); near(slopes.get("B").upper,1.4);
  near(slopes.get("C").nominal,3.6); near(slopes.get("D").nominal,-4);
  const responses=plan.objectives.map(([id,edges])=>({id,edges,lambda:.5,q:processObjective(options.get(id)),targetReference:100,reference:100,terms:termsByTarget.get(id)}));
  const result=evaluateScientificResponses(responses,10);
  near(result.change,.38); near(result.lower,.35); near(result.upper,.41);
  assert.equal(result.classification,"favourable");
  const bounds=objectiveSensitivityBounds(responses,slopes); near(bounds.lower,.035); near(bounds.upper,.041);
  assert.throws(()=>propagateLinearInfluence(plan,"A",10,()=>""), /local sensitivity/);
  assert.throws(()=>propagateLinearInfluence(plan,"A",10,()=>-1), /nonnegative/);
});

test("a directly changed performance response counts as an objective and its upstream feedback stays fixed", () => {
  const plan=discoverInfluence([["A",[e("C","A")]], ["C",[e("A","C")]]],"C",options);
  assert.equal(plan.cyclic,false);
  assert.equal(plan.objectives[0][0],"C");
  const propagated=propagateLinearInfluence(plan,"C",-5,()=>2);
  assert.equal(propagated.termsByTarget.get("C")[0].y,-5);
  near(propagated.slopes.get("C").nominal,1);
});

test("downstream feedback loops require advanced model instead of repeated uncontrolled propagation", () => {
  const cyclic=discoverInfluence([["B",[e("A","B",.5),e("C","B",.5)]],["C",[e("B","C")]]],"A",options);
  assert.equal(cyclic.cyclic,true);
  assert.throws(()=>propagateLinearInfluence(cyclic,"A",1,()=>1),/feedback cycle/);
});

test("bounded qualitative feedback with a controlled input converges to the simultaneous response", () => {
  const cyclic=discoverInfluence([["B",[e("A","B",.5),e("C","B",.5)]],["C",[e("B","C")]]],"A",options);
  const result=propagateCategoricalInfluence(cyclic,"A",10,(target)=>target==="C"?.5:1,()=>1);
  assert.equal(result.feedback,true);
  near(result.slopes.get("B").nominal,2/3);
  near(result.slopes.get("C").nominal,1/3);
  assert.ok(result.slopes.get("C").lower<=1/3 && result.slopes.get("C").upper>=1/3);
});
