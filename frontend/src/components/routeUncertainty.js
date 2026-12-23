export const DEFAULT_UNCERTAINTY = {enabled: false, mode: "equipment", iterations: 1000, seed: 42};

export function eligibleParameter(equipment) {
    if (!equipment) return null;
    const positive = n => Number.isFinite(Number(n)) && Number(n) > 0;
    const category = String(equipment.process_category ?? "").trim().toUpperCase();
    const roll = ["ROLL", "CATHODE_ROLL", "ANODE_ROLL"].includes(category);
    const kind = roll && positive(equipment.speed_m_min) ? "speed" :
        positive(equipment.processingtime_min) && positive(equipment.capacity) ? "processing_time" : null;
    if (!kind) return null;
    const [low, high, unit] = kind === "speed" ? [equipment.speed_m_min, equipment.speed_max, "m/min"] :
        [equipment.processingtime_min, equipment.processing_time_max, "min"];
    return {kind, low, high, unit, valid: positive(low) && positive(high) && Number(high) >= Number(low)};
}
