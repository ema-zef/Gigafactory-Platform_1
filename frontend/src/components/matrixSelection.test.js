import assert from 'node:assert/strict';
import test from 'node:test';
import { getEligibleEquipmentParameters, getEligibleRecordParameters, groupCanonicalEquipmentParameters } from './interdependencyMatrix.js';
import { buildParameterInfluence } from './parameterInfluence.js';

for (const [name, eligible] of [['equipment',getEligibleEquipmentParameters],['product or production',getEligibleRecordParameters]]) {
 test(`${name}: only explicit boolean selections appear, including selected null and zero values`, () => {
  const record={ id:7, speed:0, temperature:null, name:'Mixer', hidden:2, absent:3, invalid:4,
   interdependency_parameters: { id:true, speed:true, temperature:true, hidden:false, invalid:'true' } };
  assert.deepEqual(eligible(record), [{name:'speed',value:0},{name:'temperature',value:null}]);
 });
 test(`${name}: absent, null, malformed and empty selection flags do not opt in parameters`, () => {
  for (const flags of [undefined,null,{},[],true,'{"speed":true}']) {
   assert.deepEqual(eligible({speed:10,interdependency_parameters:flags}),[]);
  }
 });
}
test('matrix parameter grouping and map omit unchecked parameters without deleting saved relationships', () => {
 const steps=[{stepId:'one',process:'Mixing',equipmentRecord:{speed:10,temperature:20,pressure:5,
  interdependency_parameters:{speed:true,temperature:true,pressure:false}}}];
 const selected=groupCanonicalEquipmentParameters(steps);
 assert.deepEqual(selected.map(parameter=>parameter.name),['Mixing_Speed','Mixing_Temperature']);
 const relationships=[{source:selected[0].value,target:selected[1].value,direction:'increase'}];
 assert.equal(buildParameterInfluence(selected,relationships).edgeCount,1);
 steps[0].equipmentRecord.interdependency_parameters.temperature=false;
 const after=groupCanonicalEquipmentParameters(steps);
 assert.deepEqual(after.map(parameter=>parameter.name),['Mixing_Speed']);
 assert.equal(buildParameterInfluence(after,relationships).edgeCount,0);
 assert.equal(relationships.length,1);
});
