import assert from 'node:assert/strict';
import test from 'node:test';
import { buildMatrixMetrics } from './matrixMetrics.js';
const parameters=['A','B','C','unused'].map(value=>({value,label:value}));
const edge=(source,target,direction)=>({source,target,direction});
test('counts signed direct impacts, incoming impacts and distinct propagation through cycles',()=>{
 const {edges,metrics}=buildMatrixMetrics(parameters,[edge('A','B','increase'),edge('A','C','decrease'),edge('B','C','increase'),edge('C','A','decrease'),edge('A','B','decrease'),edge('A','missing','increase'),edge('A','A','increase'),edge('B','A','invalid')]);
 assert.equal(edges.length,4);
 assert.deepEqual(metrics.get('A'),{outgoing:2,increase:1,decrease:1,propagated:2,incoming:1,incomingIncrease:0,incomingDecrease:1});
 assert.deepEqual(metrics.get('C'),{outgoing:1,increase:0,decrease:1,propagated:2,incoming:2,incomingIncrease:1,incomingDecrease:1});
 assert.deepEqual(metrics.get('unused'),{outgoing:0,increase:0,decrease:0,propagated:0,incoming:0,incomingIncrease:0,incomingDecrease:0});
 for(const value of metrics.values()) {
  assert.equal(value.outgoing,value.increase+value.decrease);
  assert.equal(value.incoming,value.incomingIncrease+value.incomingDecrease);
 }
 assert.equal([...metrics.values()].reduce((sum,value)=>sum+value.outgoing,0),4);
 assert.equal([...metrics.values()].reduce((sum,value)=>sum+value.incoming,0),4);
});
test('counts reachable parameters once across converging paths and handles empty inputs',()=>{
 const {metrics}=buildMatrixMetrics(parameters,[edge('A','B','increase'),edge('A','C','increase'),edge('B','C','decrease')]);
 assert.equal(metrics.get('A').propagated,2);
 assert.equal(metrics.get('C').propagated,0);
 assert.equal(buildMatrixMetrics([],null).metrics.size,0);
});
