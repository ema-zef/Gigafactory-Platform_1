import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'vite';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { buildOccurrenceEquipmentParameters } from './interdependencyMatrix.js';
import { updateMatrixDependency } from './matrixWeights.js';

test('occurrence matrix and contribution editor display independent ratings and valid half-star choices', async () => {
  const server = await createServer({ cacheDir: 'node_modules/.vite-weight-render', server: { middlewareMode: true }, appType: 'custom' });
  try {
    const { default: Matrix } = await server.ssrLoadModule('/src/components/InterdependencyMatrix.jsx');
    const { default: Editor } = await server.ssrLoadModule('/src/components/MatrixContributionWeights.jsx');
    const steps = ['a', 'b', 'c'].map((stepId, index) => ({
      stepId, branch: 'cathode', position: index + 1, process: 'Mixing', equipmentRecord: { speed: 10, temperature: 20, interdependency_parameters: { speed: true, temperature: true } },
    }));
    const parameters = buildOccurrenceEquipmentParameters(steps);
    const target = parameters[0];
    const relationships = parameters.slice(1).reduce((edges, source, index) => updateMatrixDependency(edges, source.value, target.value, index % 2 ? 'decrease' : 'increase'), []);
    const html = renderToString(React.createElement(Matrix, { steps, routeId: 'offline', isLoaded: true, initialRelationships: relationships, storage: { getItem: () => null, setItem: () => {} } }));
    assert.match(html, /Cathode 1 \/ Mixing_Speed/);
    assert.match(html, /Cathode 2 \/ Mixing_Speed/);
    assert.match(html, /Cathode 3 \/ Mixing_Speed/);
    assert.equal((html.match(/<input(?=[^>]*name="dependency-(?:source|target)")[^>]*\/>\s*(?:<!-- -->)?Mixing_Speed<\/label>/g) ?? []).length, 6);
    assert.match(html, /<input(?=[^>]*name="dependency-source")(?=[^>]*aria-label="Cathode 1 \/ Mixing_Speed")[^>]*>/);
    assert.match(html, /<input(?=[^>]*name="dependency-target")(?=[^>]*aria-label="Cathode 2 \/ Mixing_Speed")[^>]*>/);
    assert.match(html, /20% contribution/);
    assert.match(html, /Contribution weights/);
    assert.match(html, /Scientific weight analysis/);
    assert.match(html, /Assess multiple parameters simultaneously/);
    const oversized = [...relationships.map((edge,index)=>({...edge,weight:index===4?.1:.2})),{source:"legacy-extra",target:target.value,direction:"increase",weight:.1}];
    const invalidHtml = renderToString(React.createElement(Matrix,{steps,routeId:"offline-invalid",isLoaded:true,initialRelationships:oversized,storage:{getItem:()=>null,setItem:()=>{}}}));
    assert.match(invalidHtml,/Contribution weight validation/);
    assert.match(invalidHtml,/Mixing_Speed \(Cathode 1\)<\/th><td>6<\/td><td>100%<\/td>/);
    assert.match(invalidHtml,/Exceeds maximum of 5 influencing parameters/);
    assert.match(invalidHtml,/Inspect target/);
    const historicalTarget='["equipment","Mixing_Speed"]';
    const historical=Array.from({length:8},(_,index)=>({source:`historic-${index}`,target:historicalTarget,direction:"increase"}));
    const compatibleHtml=renderToString(React.createElement(Matrix,{steps,routeId:"offline-legacy",isLoaded:true,initialRelationships:[...relationships,...historical],storage:{getItem:()=>null,setItem:()=>{}}}));
    assert.match(compatibleHtml,/Preserved unweighted legacy relationships \(1 target group — not blocking save\)/);
    assert.match(compatibleHtml,/Mixing_Speed \(Legacy grouped\)<\/th><td>8<\/td><td>Preserved; unweighted/);
    assert.doesNotMatch(compatibleHtml,/Contribution weight validation/);
    const parameterById = new Map(parameters.map(parameter => [parameter.value, parameter]));
    const editor = renderToString(React.createElement(Editor, { targetOption: target, relationships, parameterById, onUncertaintyChange: () => {}, onSensitivityChange: () => {} }));
    assert.equal((editor.match(/aria-label="Sensitivity for/g) ?? []).length, 5);
    assert.match(editor, /Weak \(0\.25\)/);
    assert.match(editor, /Moderate \(0\.50\)/);
    assert.match(editor, /Strong \(1\.00\)/);
    assert.equal((editor.match(/aria-label="Relative uncertainty for/g) ?? []).length, 5);
    assert.match(editor, /<h4 title="Cathode 1 \/ Mixing_Speed">Mixing_Speed<\/h4>/);
    assert.match(editor, /<td title="Cathode 2 \/ Mixing_Speed">Mixing_Speed<\/td>/);
    assert.match(editor, /Feasible contribution/);
    assert.match(editor, /Reference nominal value \(original configuration\)/);
    assert.match(editor, /Calculated nominal value \(Equation 1\)/);
    assert.match(editor, /Uncertain response value \(admissible range\)/);
    assert.equal((editor.match(/aria-label="Contribution rating for/g) ?? []).length, 5);
    assert.match(editor, /1\.00 \(100%\)/);
    assert.match(editor, /★★★ \(60%\)/);
    assert.doesNotMatch(editor, /70%\)/);
    const one = updateMatrixDependency([], parameters[1].value, target.value, 'increase');
    const single = renderToString(React.createElement(Editor, { targetOption: target, relationships: one, parameterById }));
    assert.match(single, /<select[^>]*disabled=""/);
    assert.match(single, /★★★★★ \(100%\)/);
    assert.match(single, /Calculated nominal value[^<]*<\/dt><dd[^>]*>10<\/dd>/);
    assert.match(single, /Reference operating condition: no individual response changes/);
    const responseEditor = renderToString(React.createElement(Editor, { targetOption: target, relationships: one, parameterById, responseTerms: { [one[0].source]: { yReference: 18, y: 23, yLower: 20, yUpper: 26 } }, onResponseTermChange: () => {} }));
    assert.match(responseEditor, /Reference nominal value[^<]*<\/dt><dd[^>]*>10<\/dd>/);
    assert.match(responseEditor, /Calculated nominal value[^<]*<\/dt><dd[^>]*>15<\/dd>/);
    assert.match(responseEditor, /Uncertain response value[^<]*<\/dt><dd[^>]*>12 – 18<\/dd>/);
  } finally { await server.close(); }
});

test('response hydrates rendered matrix independently of stale or unavailable storage', async () => {
  const server = await createServer({ cacheDir: "node_modules/.vite-render-tests", server: { middlewareMode: true }, appType: 'custom' });
  try {
    const { default: Matrix } = await server.ssrLoadModule('/src/components/InterdependencyMatrix.jsx');
    const relationships = [{ source: '["equipment","Mixing_Speed"]', target: '["equipment","Mixing_Temperature"]', direction: 'increase' }];
    for (const storage of [
      { getItem: () => '[]', setItem: () => {} },
      { getItem: () => { throw new Error('Storage unavailable'); } },
    ]) {
      const html = renderToString(React.createElement(Matrix, {
        routeId: 'scenario:1', isLoaded: true, storage, initialRelationships: relationships,
        steps: [{ stepId: 'new', process: 'Mixing', equipmentRecord: { speed: 1, temperature: 2, interdependency_parameters: { speed: true, temperature: true } } }],
      }));
      assert.match(html, /↑/);
      assert.doesNotMatch(html, /saved relationship\(s\) reference/);
    }
    const empty = renderToString(React.createElement(Matrix, {
      routeId: 'scenario:1', isLoaded: true, initialRelationships: [],
      storage: { getItem: () => JSON.stringify(relationships) },
    }));
    assert.doesNotMatch(empty, /saved relationship\(s\) reference/);
    const stale = renderToString(React.createElement(Matrix, {
      routeId: 'scenario:2', isLoaded: true, initialRelationships: relationships,
    }));
    assert.match(stale, /saved relationship\(s\) reference/);
    const { default: Grid } = await server.ssrLoadModule('/src/components/ParameterDependencyGrid.jsx');
    const parameters = Array.from({length: 14}, (_, i) => ({value: `p${i}`, label: `Parameter ${i}`}));
    const gridHtml = renderToString(React.createElement(Grid, { parameters, relationships: [
      {source:'p0', target:'p12', direction:'decrease'},
      {source:'p12', target:'p13', direction:'increase'},
    ] }));
    const rows = [...gridHtml.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map(match => match[1]);
    const firstParameterCells = [...rows[1].matchAll(/<td[^>]*>(.*?)<\/td>/g)].map(match => match[1]);
    assert.deepEqual(firstParameterCells.slice(-4), ['1','0','1','2']);
    assert.match(gridHtml, /Number of impacts/);
    assert.match(gridHtml, /Impacted by increase/);
    assert.match(gridHtml, /Impacted by decrease/);
  } finally { await server.close(); }
});
