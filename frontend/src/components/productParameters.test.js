import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { getEligibleRecordParameters } from './interdependencyMatrix.js';
const sql = readFileSync(new URL('../../../database/migrations/004_product_numeric_parameters.sql', import.meta.url), 'utf8');
const fields = [...sql.matchAll(/ADD COLUMN (\w+) NUMERIC NULL/g)].map(m => m[1]);
test('all eight selected product properties are matrix eligible, including nulls and zero', () => {
  assert.equal(fields.length, 8);
  const product = { row_id: 17, productcode: 'example', ...Object.fromEntries(fields.map(f => [f, null])), interdependency_parameters: Object.fromEntries(fields.map(field => [field, true])) };
  assert.deepEqual(getEligibleRecordParameters(product).map(p => p.name), fields);
  product.sei_state = '0';
  product.interdependency_parameters.cei_state = false;
  const result = getEligibleRecordParameters(product);
  assert.equal(result.length, 7);
  assert.equal(result.find(p => p.name === 'sei_state').value, '0');
  assert.ok(!result.some(p => p.name === 'cei_state'));
  assert.equal(product.density, null);
});


test('porosity is unitless numeric data eligible in the product matrix, with opt-out preserved', () => {
  const product = { row_id: 17, porosity: '0', interdependency_parameters: { porosity: true } };
  assert.deepEqual(getEligibleRecordParameters(product), [{ name: 'porosity', value: '0' }]);
  product.porosity = null;
  assert.deepEqual(getEligibleRecordParameters(product), [{ name: 'porosity', value: null }]);
  product.interdependency_parameters.porosity = false;
  assert.deepEqual(getEligibleRecordParameters(product), []);
});
