import assert from "node:assert/strict";
import test from "node:test";
import { matrixWeightIssues, issueTotalLabel, matrixWeightIssueMessage, validationParameterLabel, preservedLegacyWeightGroups } from "./matrixWeightValidation.js";
import { matrixWeightsValid } from "./matrixWeights.js";

const edge = (source,target,weight) => Object.freeze({source,target,direction:"increase",...(weight === undefined ? {} : {weight}),sensitivity_category:"moderate"});

test("diagnostic lists only invalid targets and preserves every relationship and category",()=>{
  const relationships=Object.freeze([
    ...[.2,.2,.2,.2,.1,.1].map((w,i)=>edge(`legacy${i}`,"oversized",w)),
    edge("a","short",.4),edge("b","short",.5),
    edge("x","missing",.5),edge("y","missing"),
    edge("good","valid",1),edge("bad","fraction",.15),edge("other","fraction",.85),
  ]);
  const before=JSON.stringify(relationships);
  const issues=matrixWeightIssues(relationships);
  assert.deepEqual(issues.map(issue=>issue.target),["oversized","short","missing","fraction"]);
  assert.equal(issues[0].count,6);assert.equal(issueTotalLabel(issues[0]),"100%");
  assert.match(issues[0].problems[0],/maximum of 5/);
  assert.equal(issueTotalLabel(issues[1]),"90%");
  assert.equal(issueTotalLabel(issues[2]),"50% assigned; 1 missing");
  assert.deepEqual(issues[2].invalidSources,["y"]);
  assert.deepEqual(issues[3].invalidSources,["bad","other"]);
  assert.equal(JSON.stringify(relationships),before);
  assert.equal(matrixWeightsValid(relationships),false);
  assert.equal(matrixWeightIssues([edge("a","valid",.4),edge("b","valid",.6)]).length,0);
});

test("alert includes exact parameter, occurrence, total and source details",()=>{
  const target='["equipment_occurrence","cathode","uuid","Mixing_Speed"]';
  const params=new Map([[target,{label:"Cathode 1 / Mixing_Speed"}]]);
  const issues=matrixWeightIssues([edge("source",target,.5)]);
  const message=matrixWeightIssueMessage(issues,params);
  assert.match(message,/Mixing_Speed \(Cathode 1\)/);
  assert.match(message,/1 influencing parameter; 50%/);
  assert.match(message,/Nothing was changed/);
  assert.equal(validationParameterLabel('["product_configuration","r1","porosity"]'),"porosity (Product, record r1)");
  assert.match(validationParameterLabel(target),/occurrence uuid/);
});

test("diagnostics and existing validator agree on admissible and inadmissible groups",()=>{
  for (const weights of [[1],[.5,.5],[.4,.4],[.15,.85],[0,1],[undefined,1],[.2,.2,.2,.2,.1,.1]]) {
    const data=weights.map((w,i)=>edge(String(i),"T",w));
    assert.equal(matrixWeightIssues(data).length===0,matrixWeightsValid(data));
  }
});

test("unweighted legacy deposition and speed groups are preserved without blocking separately weighted occurrences",()=>{
  const deposition='["equipment","Coating_Drying_Deposition_Rate"]';
  const speed='["equipment","Coating_Drying_Speed_M_Min"]';
  const currentDeposition='["equipment_occurrence","cathode","step","Coating_Drying_Deposition_Rate"]';
  const currentSpeed='["equipment_occurrence","cathode","step","Coating_Drying_Speed_M_Min"]';
  const old=(count,target)=>Array.from({length:count},(_,i)=>Object.freeze({source:`legacy-${i}`,target,direction:"increase"}));
  const relationships=Object.freeze([...old(8,deposition),...old(7,speed),edge("source",currentDeposition,1),...Array.from({length:4},(_,i)=>edge(`active-${i}`,currentSpeed,i<2?.3:.2))]);
  const before=JSON.stringify(relationships);
  assert.deepEqual(preservedLegacyWeightGroups(relationships),[{target:deposition,count:8},{target:speed,count:7}]);
  assert.deepEqual(matrixWeightIssues(relationships),[]);
  assert.equal(JSON.stringify(relationships),before);
  assert.equal(matrixWeightIssues([...old(7,deposition),edge("weighted",deposition,.1)]).length,1);
  assert.equal(matrixWeightIssues(old(6,currentSpeed)).length,1);
  assert.equal(matrixWeightIssues([{source:currentSpeed,target:deposition,direction:"increase"}]).length,1);
});
