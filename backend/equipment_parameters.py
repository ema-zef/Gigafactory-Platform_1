"""Nullable equipment process parameters; no database access at import time."""
from decimal import Decimal, InvalidOperation
import re
from fastapi import HTTPException

EQUIPMENT_PARAMETERS = {
    'container_volume': {'label': 'Container volume', 'unit': 'm³'},
    'inert_gas_vacuum': {'label': 'Inert gas/vacuum', 'unit': 'm³'},
    'foil_pre_tensioning': {'label': 'Foil pre-tensioning', 'unit': 'Pa'},
    'deposition_rate': {'label': 'Deposition rate', 'unit': 'g/m³'},
    'chamber_length': {'label': 'Chamber length', 'unit': 'm'},
    'line_pressure': {'label': 'Line pressure', 'unit': 'Pa'},
    'roll_temperature': {'label': 'Roll temperature', 'unit': '°C'},
    'working_pressure': {'label': 'Working pressure', 'unit': 'Pa'},
    'drying_temperature': {'label': 'Drying temperature', 'unit': '°C'},
    'fixation_force': {'label': 'Fixation force', 'unit': 'N'},
    'placement_accuracy': {'label': 'Placement accuracy', 'unit': 'n/a'},
    'gravimetric_measurement': {'label': 'Gravimetric measurement', 'unit': 'g, m³'},
    'wetting_time': {'label': 'Wetting Time', 'unit': 'min'},
    'evacuation_pressure': {'label': 'Evacuation Pressure', 'unit': 'Pa'},
    'gassing_pressure': {'label': 'Gassing Pressure', 'unit': 'Pa'},
    'c_rate': {'label': 'C-Rate', 'unit': 'C'},
}

_NUMBER = re.compile(r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?")


def normalize_equipment_parameters(payload):
    """Validate only supplied new fields, preserving partial-update semantics."""
    result = dict(payload)
    for name in EQUIPMENT_PARAMETERS.keys() & result.keys():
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


def equipment_values_for_json(record):
    """Keep NUMERIC precision on JSON round trips, including published snapshots."""
    return {key: str(value) if key in EQUIPMENT_PARAMETERS and isinstance(value, Decimal)
            else value for key, value in record.items()}
