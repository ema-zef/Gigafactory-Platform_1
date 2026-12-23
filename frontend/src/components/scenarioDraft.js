export const routeBranches = ["cathode_route", "anode_route", "assembly_route"];

export function resolveDraftSimulation(draft, { plants, products, equipment }) {
    function findCode(options, id, label) {
        const code = options.find(record => Number(record.id) === id)?.code;
        if (!code) throw new Error(`Select an available ${label} before running the simulation.`);
        return code;
    }

    const equipmentById = new Map(equipment.map(record => [Number(record.id), record]));
    const payload = {
        ...draft,
        plant_code: findCode(plants, draft.plant_id, "plant"),
        product_code: findCode(products, draft.product_id, "product"),
    };
    for (const branch of routeBranches) {
        payload[branch] = draft[branch].map(step => {
            if (step.execution_mode && step.execution_mode !== "in_house") return { ...step };
            const equipmentId = Number(step.equipment_id ?? step.technology_id);
            const record = equipmentById.get(equipmentId);
            if (!record) throw new Error(`Select available equipment for ${step.technology_name || "the in-house step"}.`);
            return {
                ...step,
                equipment_id: equipmentId,
                technology_id: equipmentId,
                technology_name: record.technology_name ?? step.technology_name,
                process: record.process ?? step.process,
                process_category: String(record.process_category ?? step.process_category ?? "").trim().toUpperCase(),
                quality_rate: record.quality_rate ?? step.quality_rate,
            };
        });
    }
    return payload;
}

export function scenarioNameIssue(name, sourceName, savedScenarios) {
    const normalized = name.trim().toLowerCase();
    if (!normalized) return "Enter a name for the new scenario.";
    if (sourceName?.trim().toLowerCase() === normalized || savedScenarios.some(scenario => scenario.scenario_name?.trim().toLowerCase() === normalized)) {
        return "Choose a name that differs from your saved scenarios.";
    }
    return "";
}
