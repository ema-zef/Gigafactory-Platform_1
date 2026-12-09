"""Daily capacity and independent cathode/anode/assembly material flows."""
import math
def _number(row, key, *, positive=False, default=None):
    value = row.get(key) if hasattr(row, "get") else row[key]
    if value is None:
        if default is not None:
            return default
        raise ValueError(f"Missing product/production field: {key}")
    number = float(value)
    if positive and number <= 0:
        raise ValueError(f"{key} must be greater than zero; received {value}")
    return number


def calculate_capacity(product, production):
    cell_capacity = _number(product, "cell_capacity_kwh", positive=True)
    annual_energy_kwh = _number(production, "annual_output_kwh", positive=True) * 1_000_000
    good_cells_year = annual_energy_kwh / cell_capacity
    days = _number(production, "number_of_days_per_year", positive=True)
    if not math.isfinite(days) or not days.is_integer() or days > 366:
        raise ValueError("number_of_days_per_year must be a whole number from 1 to 366")
    return {
        "annual_energy_kwh": annual_energy_kwh,
        "required_good_cells_year": good_cells_year,
        "required_good_cells_day": good_cells_year / days,
    }


def _step_value(step, name, default=None):
    if isinstance(step, dict):
        return step.get(name, default)
    return getattr(step, name, default)


def _reverse_route(steps, finished_output, unit, branch):
    """Reverse one independent branch; quantities share the specified unit."""
    required_output = finished_output
    results = []
    for step in reversed(steps):
        quality_percent = float(_step_value(step, "quality_rate", 100) or 0)
        if not 0 < quality_percent <= 100:
            raise ValueError(
                f"Invalid quality_rate={quality_percent} for "
                f"{_step_value(step, 'technology_name', 'unknown technology')}"
            )
        required_input = required_output / (quality_percent / 100)
        results.append({
            "technology_id": _step_value(step, "technology_id"),
            "technology_name": _step_value(step, "technology_name"),
            "process": _step_value(step, "process"),
            "category": _step_value(step, "process_category"),
            "branch": branch,
            "quality_rate": quality_percent,
            "environment": _step_value(step, "environment", "none"),
            "unit": unit,
            "required_output": round(required_output, 6),
            "required_input": round(required_input, 6),
        })
        if _step_value(step, "uncertainty_parameter") is not None:
            results[-1]["uncertainty_step_id"] = _step_value(step, "id")
        occurrence_id = _step_value(step, "matrix_occurrence_id") or _step_value(step, "id")
        if occurrence_id is not None:
            results[-1]["_matrix_occurrence_id"] = occurrence_id
        required_output = required_input
    results.reverse()
    return results, required_output


def _optional_number(row, key, default=0.0):
    """Read a nullable, nonnegative geometry field without changing legacy rows."""
    value = row.get(key) if hasattr(row, "get") else row[key]
    if value is None:
        return default
    number = float(value)
    if number < 0:
        raise ValueError(f"{key} must not be negative; received {value}")
    return number


def _electrode_geometry(product, side):
    """Return coated area and full foil geometry, in stored metre units.

    Cathode coated_length and coated_width override the older *_length_m and
    *_width_m fields when provided. All geometry values are in metres.
    A gap is uncoated foil length per electrode repeat. Tab area is *extra*
    collector area outside the full-width rectangular strip; a tab already
    included in that strip must not be entered again.
    """
    if side == "cathode":
        legacy_length_key = "cathode_length_m"
        legacy_width_key = "cathode_width_m"
        collector_width_key = "cathode_coll_width_m"
        loading_key = "mass_load_cath_kg_m2"
        coated_length_key = "cathode_coated_length_m"
        coated_width_key = "cathode_coated_width_m"
        gap_key = "cathode_uncoated_gap_m"
        tab_key = "cathode_tab_area_m2"
    elif side == "anode":
        legacy_length_key = "anode_length_m"
        legacy_width_key = "anode_width_m"
        collector_width_key = "anode_coll_width_m"
        loading_key = "mass_load_anode_kg_m2"
        coated_length_key = coated_width_key = gap_key = tab_key = None
    else:
        raise ValueError(f"Unknown electrode side: {side}")

    electrodes_per_cell = _number(product, "number_of_electrodes_in_cell", positive=True)
    # The new cathode fields can be rolled out without breaking older products.
    coated_length_m = _number(
        product, coated_length_key, positive=True
    ) if coated_length_key and product.get(coated_length_key) is not None else _number(
        product, legacy_length_key, positive=True
    )
    coated_width_m = _number(
        product, coated_width_key, positive=True
    ) if coated_width_key and product.get(coated_width_key) is not None else _number(
        product, legacy_width_key, positive=True
    )
    gap_m = _optional_number(product, gap_key) if gap_key else 0.0
    extra_tab_area_m2 = _optional_number(product, tab_key) if tab_key else 0.0
    collector_width_m = _number(product, collector_width_key, positive=True)
    loading_kg_m2 = _number(product, loading_key, positive=True)
    if coated_width_m > collector_width_m:
        raise ValueError(f"{side} coated width cannot exceed collector width")

    foil_length_per_electrode_m = coated_length_m + gap_m
    metres_per_cell = electrodes_per_cell * foil_length_per_electrode_m
    coated_area_per_cell_m2 = electrodes_per_cell * coated_length_m * coated_width_m
    collector_area_per_cell_m2 = electrodes_per_cell * (
        foil_length_per_electrode_m * collector_width_m + extra_tab_area_m2
    )
    return {
        "metres_per_cell": metres_per_cell,
        "coated_length_m": coated_length_m,
        "uncoated_gap_m": gap_m,
        "coated_width_m": coated_width_m,
        "collector_width_m": collector_width_m,
        "coating_fraction_of_web_length": coated_length_m / foil_length_per_electrode_m,
        "extra_tab_area_per_web_m2_per_m": extra_tab_area_m2 / foil_length_per_electrode_m,
        "coated_area_per_cell_m2": coated_area_per_cell_m2,
        "collector_area_per_cell_m2": collector_area_per_cell_m2,
        "dry_coating_kg_per_cell": coated_area_per_cell_m2 * loading_kg_m2,
        "loading_kg_m2": loading_kg_m2,
    }


def _slurry_demand(product, side, geometry, foil_length):
    coated_area = foil_length * geometry["coating_fraction_of_web_length"] * geometry["coated_width_m"]
    loading = geometry["loading_kg_m2"]
    solids_key = f"{side}_solid_content_min_w%"
    solids = _number(product, solids_key, positive=True) / 100
    if not 0 < solids <= 1:
        raise ValueError(f"Invalid {solids_key}: {solids * 100}%")
    dry_mass = coated_area * loading
    return {
        "coated_area_m2_day": coated_area,
        "mass_loading_kg_m2": loading,
        "solids_content_w_pct": solids * 100,
        "dry_coating_kg_day": dry_mass,
        "wet_slurry_required_kg_day": dry_mass / solids,
    }


def _electrode_materials(product, side, wet_slurry_kg, collector_area_m2, materials):
    prefix = side
    active = _number(product, f"{prefix}_am_w%") / 100
    additive = _number(product, f"{prefix}_additive_w%") / 100
    binder = _number(product, f"{prefix}_binder_w%") / 100
    solids = _number(product, f"{prefix}_solid_content_min_w%", positive=True) / 100
    if not 0 < solids <= 1:
        raise ValueError(f"Invalid {prefix} solid content: {solids * 100}%")
    if any(x < 0 or x > 1 for x in (active, additive, binder)):
        raise ValueError(f"Invalid {prefix} dry composition fractions")
    if abs(active + additive + binder - 1) > 0.02:
        raise ValueError(f"{prefix} dry composition must sum to approximately 100%")
    dry_kg = wet_slurry_kg * solids
    materials[f"{prefix}_active_material_kg"] = round(dry_kg * active, 4)
    materials[f"{prefix}_additive_kg"] = round(dry_kg * additive, 4)
    materials[f"{prefix}_binder_kg"] = round(dry_kg * binder, 4)
    materials[f"{prefix}_solvent_kg"] = round(wet_slurry_kg - dry_kg, 4)
    collector_key = "cathode_coll_kg_m2" if side == "cathode" else "anode_coll_kg_m2"
    collector_kg_m2 = _number(product, collector_key, positive=True)
    materials[f"{prefix}_collector_kg"] = round(collector_area_m2 * collector_kg_m2, 4)


def _calculate_legacy_material_flow(
    route=None,
    product=None,
    required_good_cells_day=None,
    *,
    cathode_route=None,
    anode_route=None,
    assembly_route=None,
):
    """Calculate independent branches and return the existing dashboard schema.

    Each electrode branch ends at the assembly input. Product loading is
    assumed to be dry coating kg/m² and mixing capacity wet slurry kg/cycle.
    Confirm these source-data units before treating machine counts as validated.
    """
    if route is not None and any(x is None for x in (cathode_route, anode_route, assembly_route)):
        raise ValueError("Pass cathode_route, anode_route and assembly_route separately, not one serial route")
    if product is None or required_good_cells_day is None:
        raise ValueError("product and required_good_cells_day are required")
    cathode_route = cathode_route or []
    anode_route = anode_route or []
    assembly_route = assembly_route or []
    if not cathode_route or not anode_route or not assembly_route:
        raise ValueError("Cathode, anode and assembly routes must each contain equipment")

    good_cells = float(required_good_cells_day)
    if good_cells <= 0:
        raise ValueError("required_good_cells_day must be positive")
    materials = {
        "number_of_cells": good_cells,
        "cathode_active_material_kg": 0, "cathode_solvent_kg": 0,
        "cathode_additive_kg": 0, "cathode_binder_kg": 0,
        "cathode_collector_kg": 0, "anode_active_material_kg": 0,
        "anode_solvent_kg": 0, "anode_additive_kg": 0,
        "anode_binder_kg": 0, "anode_collector_kg": 0,
        "separator_kg": 0, "electrolyte_kg": 0, "housing_kg": 0,
        "housing_units": good_cells, "sealing_units": good_cells, "sealing_kg": 0,
    }

    assembly_results, assembly_input_cells = _reverse_route(
        assembly_route, good_cells, "cells/day", "assembly"
    )
    branch_results = []
    geometry_results = {}
    for side, steps in (("cathode", cathode_route), ("anode", anode_route)):
        geometry = _electrode_geometry(product, side)
        assembly_input_length = assembly_input_cells * geometry["metres_per_cell"]
        roll_steps = [s for s in steps if (_step_value(s, "process_category") or "").upper() == "ROLL"]
        mass_steps = [s for s in steps if (_step_value(s, "process_category") or "").upper() == "MASS"]
        if not roll_steps or not mass_steps:
            raise ValueError(f"{side} route needs MASS mixing and ROLL equipment")

        roll_results, _roll_input_length = _reverse_route(
            roll_steps, assembly_input_length, "m/day", side
        )
        # Coating introduces the collector. Its input web length is the
        # purchased collector requirement; earlier roll steps are not counted twice.
        coating = next(
            (s for s in roll_results if "COAT" in (s["process"] or "").upper()), None
        )
        if coating is None:
            raise ValueError(f"{side} route has no coating step")
        collector_length = coating["required_input"]
        parent_width = _number(product, "effective_parent_web_width_m", positive=True)
        lane_width = geometry["collector_width_m"]
        lanes = math.floor(parent_width / lane_width + 1e-9)
        if lanes < 1:
            raise ValueError(f"{side}: parent web {parent_width:g} m cannot fit one {lane_width:g} m collector lane")
        usable_width = lanes * lane_width
        trim_width = max(0.0, parent_width - usable_width)
        parent_length = collector_length / lanes
        parent_foil_area_m2 = parent_length * parent_width
        trim_area_m2 = parent_length * trim_width
        # Only explicitly extra tab foil is outside the parent web. Tabs already
        # included in the rectangular parent strip must not be added again.
        extra_tab_area_m2 = collector_length * geometry["extra_tab_area_per_web_m2_per_m"]
        gross_collector_area_m2 = parent_foil_area_m2 + extra_tab_area_m2
        collector_density_key = "cathode_coll_kg_m2" if side == "cathode" else "anode_coll_kg_m2"
        foil_kg_m2 = _number(product, collector_density_key, positive=True)
        materials[f"{side}_collector_trim_kg"] = round(trim_area_m2 * foil_kg_m2, 4)
        materials[f"{side}_collector_usable_kg"] = round((collector_length * lane_width + extra_tab_area_m2) * foil_kg_m2, 4)


        # The machine processes the full web pitch, but slurry is deposited
        # only on the coated fraction; gaps and tabs receive no coating.
        demand = _slurry_demand(product, side, geometry, collector_length)
        rectangular_foil_area_m2 = collector_length * geometry["collector_width_m"]
        collector_area_m2 = gross_collector_area_m2
        coated_area_m2 = (
            collector_length * geometry["coating_fraction_of_web_length"]
            * geometry["coated_width_m"]
        )
        gap_foil_area_m2 = (
            collector_length * (1 - geometry["coating_fraction_of_web_length"])
            * geometry["collector_width_m"]
        )
        geometry_results[side] = {
            "electrodes_per_cell": _number(product, "number_of_electrodes_in_cell", positive=True),
            "coated_length_per_electrode_m": geometry["coated_length_m"],
            "uncoated_gap_per_electrode_m": geometry["uncoated_gap_m"],
            "foil_length_per_cell_m": geometry["metres_per_cell"],
            "coated_width_m": geometry["coated_width_m"],
            "collector_width_m": geometry["collector_width_m"],
            "coated_area_per_cell_m2": geometry["coated_area_per_cell_m2"],
            "gap_foil_area_per_cell_m2": (
                geometry["metres_per_cell"] -
                geometry["coated_area_per_cell_m2"] / geometry["coated_width_m"]
            ) * geometry["collector_width_m"],
            "additional_tab_area_per_cell_m2": (
                geometry["collector_area_per_cell_m2"] -
                geometry["metres_per_cell"] * geometry["collector_width_m"]
            ),
            "collector_area_per_cell_m2": geometry["collector_area_per_cell_m2"],
            "dry_coating_kg_per_cell": geometry["dry_coating_kg_per_cell"],
            "coating_input_foil_length_m_day": collector_length,
            "coated_area_m2_day": coated_area_m2,
            "gap_foil_area_m2_day": gap_foil_area_m2,
            "rectangular_foil_area_m2_day": rectangular_foil_area_m2,
            "additional_tab_area_m2_day": extra_tab_area_m2,
            "total_collector_area_m2_day": collector_area_m2,
            "effective_parent_web_width_m": parent_width,
            "lanes_per_web": lanes,
            "usable_lane_width_m": usable_width,
            "uncoated_trim_width_m": trim_width,
            "parent_web_length_m_day": parent_length,
            "gross_parent_foil_area_m2_day": parent_foil_area_m2,
            "uncoated_trim_area_m2_day": trim_area_m2,
            "gross_purchased_collector_area_m2_day": gross_collector_area_m2,
            "gross_purchased_collector_kg_day": gross_collector_area_m2 * foil_kg_m2,
            "uncoated_trim_kg_day": trim_area_m2 * foil_kg_m2,
            "dry_coating_kg_day": demand["dry_coating_kg_day"],
        }
        mass_results, wet_slurry_input = _reverse_route(
            mass_steps, demand["wet_slurry_required_kg_day"], "kg/day", side
        )
        geometry_results[side]["slurry_demand"] = {**demand, "upstream_slurry_input_kg_day": wet_slurry_input}
        _electrode_materials(
            product, side, wet_slurry_input, collector_area_m2, materials
        )
        # Keep the original user-defined order within each branch.
        # A technology can appear more than once in a route; retain each step's identity.
        by_step = {id(s): result for s, result in (*zip(mass_steps, mass_results), *zip(roll_steps, roll_results))}
        branch_results.extend(by_step[id(s)] for s in steps)

    # Cell-level materials currently use finished-cell demand, consistent with
    # the previous implementation. Move to each introduction step if waste
    # accounting for separator/electrolyte/housing is required.
    for result_key, product_key in (
        ("electrolyte_kg", "electrolite_g_cell_min"),
        ("separator_kg", "separator_g_cell_min"),
        ("housing_kg", "housing_g_cell_min"),
    ):
        materials[result_key] = round(
            good_cells * _number(product, product_key, default=0) / 1000, 4
        )
    # sealing_kg_cell is stored in kg/cell (unlike the gram/cell fields above).
    # Require the new field rather than silently using the old per-cell price.
    sealing_kg_cell = _number(product, "sealing_kg_cell")
    if sealing_kg_cell < 0:
        raise ValueError("sealing_kg_cell must not be negative")
    materials["sealing_kg"] = round(good_cells * sealing_kg_cell, 4)
    return {
        "technologies": branch_results + assembly_results,
        "material_requirements": materials,
        "geometry": geometry_results,
    }


# Hybrid routes retain the proven integrated calculation for legacy scenarios.
def calculate_required_material_flow(route=None, product=None, required_good_cells_day=None, *,
                                     cathode_route=None, anode_route=None, assembly_route=None):
    branches = {"cathode": cathode_route or [], "anode": anode_route or [],
                "assembly": assembly_route or []}
    if route is not None:
        raise ValueError("Provide independent cathode/anode/assembly routes")
    if product is None or required_good_cells_day is None:
        raise ValueError("Product and required_good_cells_day are required")
    if not any(branches.values()):
        raise ValueError("Select at least one manufacturing process")
    def mode(s):
        return _step_value(s, "execution_mode", "in_house") or "in_house"
    if (all(branches.values()) and all(mode(s) == "in_house" for b in branches.values() for s in b)
        and all(any("MASS" in str(_step_value(t, "process_category", "")).strip().upper() for t in branches[b])
                and any("ROLL" in str(_step_value(t, "process_category", "")).strip().upper() for t in branches[b])
                and any("COAT" in str(_step_value(t, "process", "")).upper() for t in branches[b])
                for b in ("cathode", "anode"))):
        return _calculate_legacy_material_flow(product=product,
            required_good_cells_day=required_good_cells_day, **{k + "_route": v for k, v in branches.items()})

    good = float(required_good_cells_day)
    if good <= 0 or not math.isfinite(good):
        raise ValueError("required_good_cells_day must be positive and finite")
    materials = {k: 0.0 for k in (
        "cathode_active_material_kg cathode_solvent_kg cathode_additive_kg cathode_binder_kg cathode_collector_kg "
        "anode_active_material_kg anode_solvent_kg anode_additive_kg anode_binder_kg anode_collector_kg "
        "separator_kg electrolyte_kg housing_kg sealing_kg cathode_collector_trim_kg anode_collector_trim_kg").split()}
    materials.update(number_of_cells=good, housing_units=0, sealing_units=0)
    technologies, external, geometry_results = [], [], {}

    def process_branch(branch, steps, target, unit):
        if not steps:
            return target, []
        # A purchased intermediate is a source boundary, not an extra manufacturing operation.
        purchases = [i for i, s in enumerate(steps) if mode(s) == "purchased_intermediate"]
        if len(purchases) > 1 or (purchases and purchases[0] != 0):
            raise ValueError(f"{branch}: purchased intermediate must be the first step")
        results, upstream = _reverse_route(steps[1:] if purchases else steps, target, unit, branch)
        for step, result in zip(steps[1:] if purchases else steps, results):
            result["execution_mode"] = mode(step)
            if mode(step) == "in_house" and result["technology_id"] is None:
                raise ValueError(f"{branch}: in-house step requires equipment")
            if mode(step) not in ("in_house", "outsourced"):
                raise ValueError(f"{branch}: invalid execution mode")
            if mode(step) == "outsourced":
                result["technology_id"] = None
                result["environment"] = "none"
                external.append(_external_entry(step, result, "outsourced"))
        if purchases:
            step = steps[0]
            declared = (_step_value(step, "input_material") or "").strip()
            if not declared:
                raise ValueError(f"{branch}: purchased intermediate requires input_material")
            external.append(_external_entry(step, {"branch": branch, "unit": unit,
                "required_output": upstream, "required_input": upstream,
                "technology_name": declared, "process": declared}, "purchased_intermediate"))
        return upstream, results

    def _external_entry(step, result, kind):
        q_lane = float(result["required_input"] if kind == "outsourced" else result["required_output"])
        q = q_lane
        billing_unit = result["unit"]
        # Reverse-flow ROLL quantities are combined electrode-strip metres.
        # External ROLL rates are billed per metre of full-width parent web.
        if result["branch"] in ("cathode", "anode") and result["unit"] == "m/day":
            parent_width = _number(product, "effective_parent_web_width_m", positive=True)
            lane_width = _electrode_geometry(product, result["branch"])["collector_width_m"]
            lanes = math.floor(parent_width / lane_width + 1e-9)
            if lanes < 1:
                raise ValueError(f"{result['branch']}: parent web narrower than electrode lane")
            q = q_lane / lanes
            billing_unit = "parent_web_m/day"
        fee = float(_step_value(step, "fee_eur_per_unit", 0) or 0)
        transport = float(_step_value(step, "transport_eur_per_unit", 0) or 0)
        carbon = float(_step_value(step, "emissions_kgco2e_per_unit", 0) or 0)
        if any(not math.isfinite(v) or v < 0 for v in (fee, transport, carbon)):
            raise ValueError("External prices and emissions must be finite and nonnegative")
        # Zero is an explicitly entered assumption, never an implicit free purchase.
        if kind == "purchased_intermediate" and _step_value(step, "fee_eur_per_unit", None) is None:
            raise ValueError("Purchased intermediate requires an explicit price")
        return {"mode": kind, "branch": result["branch"], "process": result.get("process"),
                "name": result.get("technology_name"), "quantity": round(q, 6),
                "unit": billing_unit, "processing_or_purchase_cost": round(q * fee, 2),
                "transport_cost": round(q * transport, 2),
                "total_cost": round(q * (fee + transport), 2),
                "carbon_kgco2e": round(q * carbon, 2)}

    assembly = branches["assembly"]
    assembly_input, assembly_results = process_branch("assembly", assembly, good, "cells/day")
    technologies.extend(assembly_results)
    # Attribute cell-level materials to their actual introduction step. Explicit
    # operations override the bundled Assembly fallback, preventing double count.
    # Purchased intermediates are source boundaries, not introduction operations.
    operations = [r for r in assembly_results
                  if r.get("execution_mode") in ("in_house", "outsourced")]

    def introduction_step(*keywords, assembly_fallback=False):
        for result in operations:
            process = str(result.get("process") or "").casefold()
            if any(keyword in process for keyword in keywords):
                return result
        if assembly_fallback:
            return next((r for r in operations
                         if str(r.get("process") or "").strip().casefold().startswith("assembly")), None)
        return None

    # The quantity entering the introduction step includes that step's own scrap.
    separator_step = introduction_step("stack", "wind", assembly_fallback=True)
    if separator_step is not None:
        materials["separator_kg"] = (separator_step["required_input"]
                                     * _number(product, "separator_g_cell_min", default=0) / 1000)

    electrolyte_step = introduction_step("fill")
    if electrolyte_step is not None:
        materials["electrolyte_kg"] = (electrolyte_step["required_input"]
                                      * _number(product, "electrolite_g_cell_min", default=0) / 1000)

    housing_step = introduction_step("hous", "insert")
    if housing_step is not None:
        materials["housing_units"] = housing_step["required_input"]
        materials["housing_kg"] = (housing_step["required_input"]
                                  * _number(product, "housing_g_cell_min", default=0) / 1000)

    sealing_step = introduction_step("seal", assembly_fallback=True)
    if sealing_step is not None:
        materials["sealing_units"] = sealing_step["required_input"]
        materials["sealing_kg"] = (sealing_step["required_input"]
                                  * _number(product, "sealing_kg_cell", default=0))

    for side in ("cathode", "anode"):
        steps = branches[side]
        if not steps:
            continue
        geom = _electrode_geometry(product, side)
        geometry_results[side] = {"collector_width_m": geom["collector_width_m"],
            "effective_parent_web_width_m": _number(product, "effective_parent_web_width_m", positive=True),
            "coated_area_per_cell_m2": geom["coated_area_per_cell_m2"],
            "foil_length_per_cell_m": geom["metres_per_cell"]}
        target_m = assembly_input * geom["metres_per_cell"] if assembly else good * geom["metres_per_cell"]
        def category(s):
            c = str(_step_value(s, "process_category", "") or "").strip().upper()
            return "MASS" if "MASS" in c else "ROLL" if "ROLL" in c else c
        mass = [s for s in steps if category(s) == "MASS"]
        roll = [s for s in steps if category(s) == "ROLL"]
        if len(mass) + len(roll) != len(steps):
            raise ValueError(f"{side}: every step must have MASS or ROLL category")
        if mass and roll and max(steps.index(s) for s in mass) > min(steps.index(s) for s in roll):
            raise ValueError(f"{side}: MASS steps must precede ROLL steps")
        roll_upstream, roll_results = process_branch(side, roll, target_m, "m/day")
        technologies.extend(roll_results)
        coating_steps = [r for r in roll_results if "coat" in str(r["process"]).lower()]
        if coating_steps:
            collector_length = coating_steps[0]["required_input"]
            parent_width = _number(product, "effective_parent_web_width_m", positive=True)
            lane_width = geom["collector_width_m"]
            lanes = math.floor(parent_width / lane_width + 1e-9)
            if lanes < 1:
                raise ValueError(f"{side}: parent web narrower than electrode lane")
            parent_length = collector_length / lanes
            collector_area = parent_length * parent_width + collector_length * geom["extra_tab_area_per_web_m2_per_m"]
            trim_area = parent_length * (parent_width - lanes * lane_width)
            collector_density = _number(product, f"{side}_coll_kg_m2", positive=True)
            materials[f"{side}_collector_kg"] = collector_area * collector_density
            materials[f"{side}_collector_trim_kg"] = trim_area * collector_density
            geometry_results[side].update(lanes_per_web=lanes,
                parent_web_length_m_day=parent_length,
                coating_input_foil_length_m_day=collector_length,
                gross_purchased_collector_area_m2_day=collector_area)
        if mass:
            if roll and not coating_steps:
                raise ValueError(f"{side}: MASS-to-ROLL transition requires a coating step")
            demand = _slurry_demand(product, side, geom, collector_length if coating_steps else target_m)
            mass_upstream, mass_results = process_branch(side, mass, demand["wet_slurry_required_kg_day"], "kg/day")
            geometry_results[side]["slurry_demand"] = {**demand, "upstream_slurry_input_kg_day": mass_upstream}
            technologies.extend(mass_results)
            if not any(mode(s) == "purchased_intermediate" for s in mass):
                # Toll processing retains ownership of raw materials.
                _electrode_materials(product, side, mass_upstream, materials[f"{side}_collector_kg"] / _number(product, f"{side}_coll_kg_m2", positive=True), materials)
        elif coating_steps and not any(mode(s) == "purchased_intermediate" for s in roll):
            # Missing mixing is a purchased slurry boundary; explicit price required.
            raise ValueError(f"{side}: coating without mixing requires a purchased slurry boundary with price")
        if mass and not roll:
            # MASS-only produces slurry equivalent to the requested electrode output.
            pass
    return {"technologies": technologies, "material_requirements": materials,
            "geometry": geometry_results, "external_processing": external,
            "production_mode": "finished_cells" if assembly else "cell_equivalent_electrodes"}
