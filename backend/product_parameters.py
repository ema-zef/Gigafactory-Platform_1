"""Nullable product properties; no database access at import time."""
from decimal import Decimal, InvalidOperation
import re
from fastapi import HTTPException

PRODUCT_PARAMETERS = {
    'particle_size': {'label': 'Particle Size', 'unit': 'nm'},
    'density': {'label': 'Density', 'unit': 'kg/m³'},
    'slurry_viscosity': {'label': 'Slurry Viscosity', 'unit': 'Pa⋅s'},
    'residual_moisture': {'label': 'Residual Moisture', 'unit': '%'},
    'friction_coefficient': {'label': 'Friction Coefficient', 'unit': ''},
    'poissons_ratio': {'label': 'Poisson’s ratio', 'unit': ''},
    'sei_state': {'label': 'SEI State', 'unit': ''},
    'cei_state': {'label': 'CEI State', 'unit': ''},
    'porosity': {'label': 'Porosity', 'unit': ''},
}

_NUMBER = re.compile(r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?")


def normalize_product_parameters(payload):
    """Validate only supplied new fields, preserving partial-update semantics."""
    result = dict(payload)
    for name in PRODUCT_PARAMETERS.keys() & result.keys():
        value = result[name]
        if value is None or isinstance(value, str) and not value.strip():
            result[name] = None
            continue
        raw = str(value).strip()
        try:
            if isinstance(value, bool) or not _NUMBER.fullmatch(raw):
                raise InvalidOperation
            number = Decimal(raw)
            if not number.is_finite():
                raise InvalidOperation
        except (InvalidOperation, ValueError):
            raise HTTPException(422, f"{name} must be a finite numeric value or null")
        result[name] = number
    return result


def product_values_for_json(record):
    """Keep NUMERIC precision on JSON round trips, including published snapshots."""
    return {key: str(value) if key in PRODUCT_PARAMETERS and isinstance(value, Decimal)
            else value for key, value in record.items()}
