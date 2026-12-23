from fastapi import HTTPException

# Only fields read by the KPI model belong here. Matrix-only parameters can
# still propagate changes to these fields without being passed to calculations.
SIMULATION_FIELDS = {
    "equipment": set("""
        speed_m_min speed_max processingtime_min processing_time_max capacity web_width
        quality_rate no_of_operators_min no_of_operators_max equipment_floor_space_m_2
        electricity_consumption_kwhcell_kwh_min natural_gas_energy_consumption_of_kw_min
    """.split()),
    "product": set("""
        cell_capacity_kwh effective_parent_web_width_m number_of_electrodes_in_cell
        cathode_length_m cathode_width_m cathode_coll_width_m cathode_coated_length_m
        cathode_coated_width_m cathode_uncoated_gap_m cathode_tab_area_m2
        anode_length_m anode_width_m anode_coll_width_m
        mass_load_cath_kg_m2 mass_load_anode_kg_m2 cathode_coll_kg_m2 anode_coll_kg_m2
        electrolite_g_cell_min separator_g_cell_min housing_g_cell_min sealing_kg_cell
        cath_prec_material_price_€ ano_raw_material_price_€ solvent_price_c solvent_price_a
        additive_price binder_price separater_price_e_kg housing_price sealing_price_kg
        cathode_am_w% cathode_additive_w% cathode_binder_w% anode_am_w% anode_additive_w% anode_binder_w%
        cathode_solid_content_min_w% anode_solid_content_min_w%
    """.split()),
    "production": set("""
        annual_output_kwh hours_per_shift no_of_shifts_per_day available_time_min number_of_days_per_year
        electricity_cost_rate_min_eur_per_kwh gas_cost_rate_min_eur_per_kwh floor_space_cost_rate_eur_per_m2
        Cost_Overhead_Factor_(%) elec_ghge_rate gas_ghge_rate operator_rate
    """.split()),
}


def apply_simulation_case(request, product, production, equipment, *, allow_empty=False):
    case = getattr(request, "simulation_case", None)
    if case is None:
        return request, product, production, {}, None

    product, production = dict(product), dict(production)
    routes = {branch: list(getattr(request, f"{branch}_route")) for branch in ("cathode", "anode", "assembly")}
    steps = {(branch, step.matrix_occurrence_id or step.id): (index, step)
             for branch, route in routes.items() for index, step in enumerate(route)}
    equipment_overrides, applied, skipped, seen = {}, [], [], set()

    def reject(message):
        raise HTTPException(422, message)

    for change in case.changes:
        field, value = change.field, change.value
        identity = (change.scope, change.record_id, change.branch, change.occurrence_id, field)
        if identity in seen:
            reject(f"Duplicate change for {field}.")
        seen.add(identity)
        if change.scope == "equipment":
            key = (change.branch, change.occurrence_id)
            index, step = steps.get(key, (None, None))
            if not change.occurrence_id or step is None or step.execution_mode != "in_house" or step.technology_id != change.record_id:
                reject(f"The equipment occurrence for {field} changed. Capture the case again on the current route.")
            row = equipment[step.technology_id]
        else:
            expected_id = request.product_id if change.scope == "product" else request.plant_id
            if change.record_id != expected_id or change.branch is not None or change.occurrence_id is not None:
                reject(f"The configuration for {field} changed. Capture the case again on the current route.")
            row = product if change.scope == "product" else production
        if field not in SIMULATION_FIELDS[change.scope] or (field not in row and field != "quality_rate"):
            skipped.append(change.model_dump())
            continue
        if change.scope == "equipment":
            if field == "quality_rate":
                if not 0 < value <= 100:
                    reject("Equipment quality_rate must be greater than 0 and at most 100.")
                routes[change.branch][index] = step.model_copy(update={field: value})
            else:
                equipment_overrides.setdefault(key, {})[field] = value
        else:
            row[field] = value
        applied.append(change.model_dump())

    if not applied and not allow_empty:
        reject("This case changes no fields used by the KPI simulation.")
    request = request.model_copy(update={f"{branch}_route": route for branch, route in routes.items()})
    return request, product, production, equipment_overrides, {"name": case.name, "applied": applied, "skipped": skipped}
