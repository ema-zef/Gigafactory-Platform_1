import assert from "node:assert/strict";
import test from "node:test";
import { resolveDraftSimulation, scenarioNameIssue } from "./scenarioDraft.js";

test("rerun uses current master records and draft edits while leaving the source route intact", () => {
    const savedStep = Object.freeze({ id: "step", technology_id: 7, quality_rate: 90, process_category: "ROLL", environment: "none" });
    const draft = {
        plant_id: 1, product_id: 2, plant_code: "old plant", product_code: "old product",
        cathode_route: [{ ...savedStep, environment: "dry_room" }],
        anode_route: [{ execution_mode: "purchased_intermediate", fee_eur_per_unit: 4 }],
        assembly_route: [],
    };
    const references = { plants: [{ id: 1, code: "updated plant" }], products: [{ id: 2, code: "updated product" }], equipment: [{ id: 7, quality_rate: 98, process_category: " roll " }] };
    const run = resolveDraftSimulation(draft, references);
    assert.equal(run.plant_code, "updated plant");
    assert.equal(run.product_code, "updated product");
    assert.equal(run.cathode_route[0].quality_rate, 98);
    assert.equal(run.cathode_route[0].environment, "dry_room");
    assert.deepEqual(run.anode_route, draft.anode_route);
    assert.equal(savedStep.quality_rate, 90);
    assert.equal(savedStep.environment, "none");
    assert.throws(() => resolveDraftSimulation(draft, { ...references, equipment: [] }), /available equipment/);
});

test("save-as requires a new name even before the saved scenario list loads", () => {
    assert.ok(scenarioNameIssue(" loaded ", "Loaded", []));
    assert.ok(scenarioNameIssue("alternative", "Loaded", [{ scenario_name: "Alternative" }]));
    assert.ok(scenarioNameIssue("  ", "Loaded", []));
    assert.equal(scenarioNameIssue("Revision 2", "Loaded", []), "");
});
