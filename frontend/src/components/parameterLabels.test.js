import assert from 'node:assert/strict';
import test from 'node:test';
import { directionalParameterName, parameterLabelIdentity, parameterDisplayCode, withParameterLabels } from './parameterLabels.js';

test('directional selector displays only the parameter name without changing its occurrence identity', () => {
  assert.equal(directionalParameterName({ label: 'Cathode 1 / Mixing_Container_Volume', code: 'P12 (Cathode 1)' }), 'Mixing_Container_Volume');
  assert.equal(directionalParameterName({ label: 'Assembly 2 / Mixing_Container_Volume' }), 'Mixing_Container_Volume');
  assert.equal(directionalParameterName({ label: 'Product / particle_size' }), 'particle_size');
  assert.equal(directionalParameterName({ label: 'Product / cathode_thickness_mm', code: 'IP03' }), 'cathode_thickness_mm');
  assert.equal(directionalParameterName({ label: 'Unprefixed' }), 'Unprefixed');
  assert.equal(directionalParameterName({ label: 'Unavailable parameter / legacy-id', legacy: true }), 'Unavailable parameter / legacy-id');
});
import { buildParameterInfluence } from './parameterInfluence.js';
import { createInfluenceCallouts } from './parameterInfluenceLabels.js';
import { createMatrixWorkbook, createMatrixSvg } from './matrixExport.js';
const id = (...parts) => JSON.stringify(parts);

test('product identities use IP and ignore record IDs; equipment/production use P', () => {
 const product = parameterLabelIdentity(id('product_configuration','1','porosity'));
 assert.equal(product.prefix,'IP');
 assert.deepEqual(product,parameterLabelIdentity(id('product_configuration','99','porosity')));
 assert.equal(parameterLabelIdentity(id('production_configuration','1','porosity')).prefix,'P');
 assert.notEqual(product.key,parameterLabelIdentity(id('production_configuration','1','porosity')).key);
 assert.equal(parameterLabelIdentity(id('equipment','Mixing_Speed')).prefix,'P');
});

test('saved codes remain attached to the same parameter across subsets and reorderings', () => {
 const a={value:id('equipment','Mixing_Speed'),label:'Mixing speed'};
 const b={value:id('product_configuration','1','porosity'),label:'Porosity'};
 const c={value:id('equipment','Drying_Temperature'),label:'Drying temperature'};
 const registry={[a.value]:'P01',[b.value]:'IP01',[c.value]:'P03'};
 const first=withParameterLabels([a,b,c],registry);
 const second=withParameterLabels([c,b],registry);
 assert.deepEqual(second.map(parameterDisplayCode),['P03','IP01']);
 const edges=[{source:b.value,target:c.value,direction:'increase'}];
 const points=buildParameterInfluence(first,edges).points;
 assert.deepEqual(createInfluenceCallouts(points,true).map(callout=>callout.text),['IP01','P03']);
 assert.deepEqual(first.map(parameter=>parameter.value),[a.value,b.value,c.value]);
});

test('unavailable registry uses stable descriptive prefixes, never scenario index numbering', () => {
 const parameter={value:id('product_configuration','7','porosity'),label:'Product / porosity'};
 assert.equal(parameterDisplayCode(parameter),'IP · porosity');
 assert.equal(parameterDisplayCode({id:parameter.value,label:parameter.label}),'IP · porosity');
 assert.equal(parameterDisplayCode({id:'legacy',label:'Original name'}),'Original name');
});

test('Excel and SVG use the same registered codes as map labels', async () => {
 const parameters=[{value:'a',label:'Mixing speed',code:'P01'},{value:'b',label:'Porosity',code:'IP01'}];
 const workbook=await createMatrixWorkbook(parameters,[{source:'a',target:'b',direction:'increase'}]);
 assert.equal(workbook.getWorksheet('Matrix').getCell(3,3).value,'IP01 · Porosity');
 assert.equal(workbook.getWorksheet('Matrix').getCell(4,1).value,'P01 · Mixing speed');
 assert.match(createMatrixSvg(parameters,[]),/IP01 · Porosity/);
});
