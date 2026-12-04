import assert from 'node:assert/strict';
import test from 'node:test';
import process from 'node:process';
import { buildInterdependencySteps, groupCanonicalEquipmentParameters, normalizeMatrixRelationships } from './interdependencyMatrix.js';
import { buildParameterInfluence } from './parameterInfluence.js';

const equipment = [{ id: 7, process: 'Mixing', speed: 10, temperature: 20, interdependency_parameters: { speed: true, temperature: true } }];
const options = id => groupCanonicalEquipmentParameters(buildInterdependencySteps({
  cathode: [{ id, equipment_id: 7, process: '' }],
}, equipment));

test('save → JSON response → regenerated step UUID → matrix and map preserves edges', () => {
  const before = options('original-uuid');
  const relationships = [{ source: before[0].value, target: before[1].value, direction: 'increase' }];
  const response = JSON.parse(JSON.stringify({ interdependency_relationships: relationships }));
  const after = options('restored-uuid');
  assert.deepEqual(after.map(p => p.value), before.map(p => p.value));
  assert.deepEqual(normalizeMatrixRelationships(response.interdependency_relationships), relationships);
  assert.equal(buildParameterInfluence(after, response.interdependency_relationships).edgeCount, 1);
});

test('formatted JSON tuples match canonical parameter IDs and deduplicate', () => {
  const [source, target] = options('step');
  const edges = normalizeMatrixRelationships([
    { source: JSON.stringify(JSON.parse(source.value), null, 2), target: target.value, direction: 'decrease' },
    { source: source.value, target: target.value, direction: 'increase' },
  ]);
  assert.equal(edges.length, 1);
  assert.equal(buildParameterInfluence([source, target], edges).edgeCount, 1);
});

test('unresolved legacy UUID endpoints are preserved without inventing an association', () => {
  const edges = [{ source: '["equipment","old-uuid","speed"]', target: 'missing', direction: 'increase' }];
  assert.deepEqual(normalizeMatrixRelationships(edges), edges);
  assert.equal(buildParameterInfluence(options('new'), edges).edgeCount, 0);
});

test('backend POST persistence and GET response feed the frontend influence map offline', async () => {
  const { execFileSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const backend = fileURLToPath(new URL('../../../backend/', import.meta.url));
  const parameters = options('restored-step');
  const relationships = [{ source: parameters[0].value, target: parameters[1].value, direction: 'decrease' }];
  const script = `
import json, sys, unittest
from unittest.mock import patch
from test_scenario_interdependency import ScenarioStore, SIMULATION_RESULT, scenario_routes
relationships = json.loads(sys.argv[1])
user = scenario_routes.User(id='owner', username='offline', role='user')
store = ScenarioStore(unittest.TestCase())
payload = scenario_routes.SaveScenario(scenario_name='Round trip', line_type='Gigafactory', configuration={'plant_code':'P','product_code':'C','plant_id':1,'product_id':2}, interdependency_relationships=relationships)
with patch.object(scenario_routes, 'engine', store), patch.object(scenario_routes, 'run', return_value=SIMULATION_RESULT):
    saved = scenario_routes.save_scenario(payload, user)
    print(json.dumps(scenario_routes.get_scenario(saved['scenario_id'], user)))
`;
  const loaded = JSON.parse(execFileSync('python', ['-c', script, JSON.stringify(relationships)], {
    cwd: backend, env: { ...process.env, DATABASE_URL: 'sqlite://' }, encoding: 'utf8',
  }));
  assert.deepEqual(loaded.interdependency_relationships, relationships);
  const map = buildParameterInfluence(parameters, loaded.interdependency_relationships);
  assert.equal(map.edgeCount, 1);
  assert.equal(map.points[0].outgoing, 1);
  assert.equal(map.points[1].incoming, 1);
});
