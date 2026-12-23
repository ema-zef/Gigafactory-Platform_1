import assert from 'node:assert/strict';
import test from 'node:test';
import { createInfluenceCallouts, positionInfluenceLabels } from './parameterInfluenceLabels.js';
test('dense callouts avoid each other and remain inside the chart without moving data', () => {
 const items=Array.from({length:16},(_,i)=>({x:4,y:4,text:`P${i+1}`}));
 const labels=positionInfluenceLabels(items,[-.5,8],[-.5,8],800,500);
 labels.forEach((label,index)=>{
  assert.equal(label.x,4); assert.equal(label.y,4);
  assert.ok(label.box.left>=0 && label.box.right<=800 && label.box.top>=0 && label.box.bottom<=500);
  labels.slice(0,index).forEach(other=>assert.ok(label.box.right<=other.box.left || label.box.left>=other.box.right || label.box.bottom<=other.box.top || label.box.top>=other.box.bottom));
 });
});

test('every parameter at a shared point gets its own full-name or short-label callout', () => {
 const points = [
  {id:'A',label:'Mixing speed',code:'P01',outgoing:2,incoming:3},
  {id:'B',label:'Slurry viscosity',code:'IP01',outgoing:2,incoming:3},
  {id:'C',label:'Drying temperature',code:'P03 (Assembly 4)',outgoing:1,incoming:0},
 ];
 const callouts = createInfluenceCallouts(points);
 assert.deepEqual(callouts.map(item => item.text), points.map(point => point.label));
 assert.deepEqual(callouts.map(item => [item.x,item.y]), [[2,3],[2,3],[1,0]]);
 assert.deepEqual(createInfluenceCallouts(points,true).map(item => item.text), ['P01','IP01','P03']);
 const positioned = positionInfluenceLabels(callouts,[-.5,4],[-.5,4]);
 assert.equal(positioned.length,3);
 assert.deepEqual(positioned.map(item => item.id),['A','B','C']);
 assert.notDeepEqual([positioned[0].ax,positioned[0].ay],[positioned[1].ax,positioned[1].ay]);
});
