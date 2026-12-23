import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { createServer } from "vite";

test("route sections render expanded with distinct accessible controls and existing content", async () => {
    const server = await createServer({ cacheDir: "node_modules/.vite-route-disclosure", server: { middlewareMode: true }, appType: "custom" });
    try {
        const { default: RouteBuilder } = await server.ssrLoadModule("/src/components/ManufacturingRouteBuilder.jsx");
        const { UncertaintyResults } = await server.ssrLoadModule("/src/components/RouteUncertainty.jsx");
        const { default: Matrix } = await server.ssrLoadModule("/src/components/InterdependencyMatrix.jsx");
        const steps = ["Cathode", "Anode", "Assembly"].map((branch, index) => ({
            branch, position: 1, stepId: `occurrence-${index}`, process: "Mixing", equipmentId: "same-equipment",
        }));
        const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
        const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
        Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: storage });
        let builderHtml;
        try {
            builderHtml = renderToString(React.createElement(RouteBuilder, { user: { id: "offline", role: "admin" } }));
        } finally {
            if (originalStorage) Object.defineProperty(globalThis, "sessionStorage", originalStorage);
            else delete globalThis.sessionStorage;
        }
        assert.match(builderHtml, /aria-label="Hide Saved Scenarios"[^>]*aria-expanded="true"/);
        assert.match(builderHtml, /No saved scenarios yet/);
        assert.match(builderHtml, /Compare two saved scenarios/);
        assert.match(builderHtml, /First scenario/);
        assert.match(builderHtml, /<h2>Hybrid Interdependency Matrix<\/h2>/);
        assert.match(builderHtml, /aria-label="Hide Hybrid Interdependency Matrix"[^>]*aria-expanded="true"/);
        const html = renderToString(React.createElement(React.Fragment, null,
            React.createElement(UncertaintyResults, { result: { iterations: 100, seed: 1, metrics: {} } }),
            React.createElement(Matrix, { steps, routeId: "draft", isLoaded: true, storage, initialRelationships: [] }),
        ));
        const toggles = [...html.matchAll(/<button[^>]*aria-label="Hide ([^"]+)"[^>]*aria-expanded="true"[^>]*aria-controls="([^"]+)"[^>]*>Hide<\/button>/g)];
        assert.deepEqual(toggles.map(match => match[1]), ["Monte Carlo uncertainty results", "Hybrid Interdependency Matrix", "Configured in-house manufacturing steps"]);
        assert.equal(new Set(toggles.map(match => match[2])).size, 3);
        for (const [, , id] of toggles) {
            assert.ok(html.includes(`<div id="${id}" class="route-section-content">`));
        }
        assert.match(html, /Configured in-house manufacturing steps across Cathode,\s*Anode, and Assembly/);
        for (const step of steps) assert.ok(html.includes(`<code>${step.stepId}</code>`));
        assert.match(html, /Directional Parameter Dependencies/);
        assert.match(html, /Production Configuration Parameters/);
        assert.match(html, /Product Configuration Parameters/);
        const matrixContent = html.slice(html.indexOf(`<div id="${toggles[1][2]}" class="route-section-content">`));
        assert.match(matrixContent, /Directional Interdependency Matrix/);
        assert.match(matrixContent, /Configured in-house manufacturing steps/);
        assert.match(matrixContent, /Directional Parameter Dependencies/);
    } finally {
        await server.close();
    }
});
