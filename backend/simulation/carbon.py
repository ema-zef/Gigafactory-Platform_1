from math import isfinite


ELECTRODE_FACTORS = {
    "active_material_kg": "am",
    "additive_kg": "add",
    "binder_kg": "binder",
    "solvent_kg": "solvent",
    "collector_kg": "curr_coll",
}


class MaterialEmissionFactorError(ValueError):
    pass


def calculate_electrode_material_carbon(quantities, product_material, product, electrode):
    """Apply kg CO₂e/kg factors to gross required material in kg/day."""
    def factor(row, key):
        value = row.get(key)
        if value is None or value == "":
            return None
        try:
            number = float(value)
        except (ValueError, TypeError):
            number = float("nan")
        if not isfinite(number) or number < 0:
            raise MaterialEmissionFactorError(f"{key} must be a nonnegative numeric emission factor.")
        return number

    rows = {}
    factor_prefix = {"cathode": "cath", "anode": "ano"}[electrode]
    for quantity_suffix, factor_suffix in ELECTRODE_FACTORS.items():
        quantity_key = f"{electrode}_{quantity_suffix}"
        quantity = float(quantities.get(quantity_key, 0) or 0)
        if quantity <= 0:
            continue
        key = f"{factor_prefix}_{factor_suffix}_kgco2_eq_kg_inv"
        minimum, maximum = (factor(product_material, f"{key}_{bound}") for bound in ("min", "max"))
        source = "product_material"
        if minimum is None and maximum is None:
            minimum, maximum = (factor(product, f"{key}_{bound}") for bound in ("min", "max"))
            source = "product_configuration" if minimum is not None or maximum is not None else None
        if minimum is not None and maximum is not None:
            if maximum < minimum:
                raise MaterialEmissionFactorError(f"{key}: maximum must be greater than or equal to minimum.")
            nominal = minimum / 2 + maximum / 2
        else:
            nominal = minimum if minimum is not None else maximum
        rows[quantity_key] = {
            "quantity_kg_day": quantity,
            "factor_source": source,
            "factor_min": minimum,
            "factor_max": maximum,
            "nominal_kgco2e_day": None if nominal is None else quantity * nominal,
        }

    nominal = sum(row["nominal_kgco2e_day"] for row in rows.values() if row["nominal_kgco2e_day"] is not None)
    complete = all(row["factor_min"] is not None and row["factor_max"] is not None for row in rows.values())
    return {
        "items": rows,
        "nominal": nominal,
        "lower": sum(row["quantity_kg_day"] * row["factor_min"] for row in rows.values()) if complete else None,
        "upper": sum(row["quantity_kg_day"] * row["factor_max"] for row in rows.values()) if complete else None,
    }


def calculate_carbon(
    energy,
    production
):
    electricity_factor = float(
        production["elec_ghge_rate"]
        or 0
    )

    gas_factor = float(
        production["gas_ghge_rate"]
        or 0
    )

    electricity_carbon = (
        energy["electricity"]
        * electricity_factor
    )

    gas_carbon = (
        energy["gas"]
        * gas_factor
    )

    total = (
        electricity_carbon
        + gas_carbon
    )

    return {
        "electricity": round(
            electricity_carbon, 2
        ),

        "gas": round(
            gas_carbon, 2
        ),

        "total": round(
            total, 2
        )
    }
