"""Only whitelisted tables/columns. Public SOTA rows are immutable snapshots."""
import json
from fastapi import HTTPException
from sqlalchemy import text
from database import engine
from equipment_parameters import (
    EQUIPMENT_PARAMETERS, normalize_equipment_parameters, equipment_values_for_json,
)
from product_parameters import (
    PRODUCT_PARAMETERS, normalize_product_parameters, product_values_for_json,
)
from interdependency_parameters import (
    ELIGIBILITY_TABLES,
    default_eligibility,
    validate_eligibility,
)

TABLES = {
    'equipment': ('id', None),
    'product_configuration': ('row_id', 'productcode'),
    'product_material': ('seq', 'productcode'),
    'production_configuration': ('id', 'code'),
    'environment_configuration': ('id', 'code'),
}


def jsonb_bind_value(table, column, value):
    if (
        table in ELIGIBILITY_TABLES
        and column == "interdependency_parameters"
    ):
        return json.dumps(value)

    return value


def columns(conn, table):
    if table not in TABLES:
        raise HTTPException(404, 'Unknown resource')
    return {r['column_name']: r for r in conn.execute(text("SELECT column_name, data_type FROM information_schema.columns WHERE table_schema='public' AND table_name=:table"), {'table': table}).mappings()}


def snapshot_rows(conn, table):
    return conn.execute(text("""
      SELECT p.source_snapshot -> :table AS items, p.line_type
      FROM public.sota_publication p
      JOIN public.scenario_baseline b ON b.scenario_id=p.scenario_id AND b.line_type=p.line_type
      WHERE p.source_snapshot ? :table
    """), {'table': table}).mappings().all()


def visible_rows(table, user):
    pk, _ = TABLES[table]
    with engine.connect() as conn:
        if user.is_admin:
            rows = conn.execute(text(f'SELECT * FROM public.{table} ORDER BY "{pk}"')).mappings().all()
        else:
            rows = conn.execute(text(f'SELECT * FROM public.{table} WHERE owner_id=:owner ORDER BY "{pk}"'), {'owner': user.id}).mappings().all()
        result = [dict(r, is_sota=False, read_only=False) for r in rows]
        if not user.is_admin:
            seen = {r[pk] for r in result}
            for publication in snapshot_rows(conn, table):
                for record in publication['items'] or []:
                    if record[pk] not in seen:
                        result.append({**{k:v for k,v in record.items() if k != 'owner_id'}, 'is_sota': True, 'read_only': True, 'sota_line_type': publication['line_type']})
                        seen.add(record[pk])
        if table == "equipment":
            return [equipment_values_for_json(row) for row in result]
        if table == "product_configuration":
            return [product_values_for_json(row) for row in result]
        return result


def record_for(table, record_id, user, allow_published=True):
    pk, _ = TABLES[table]
    with engine.connect() as conn:
        row = conn.execute(text(f'SELECT * FROM public.{table} WHERE "{pk}"=:id' + ('' if user.is_admin else ' AND owner_id=:owner')), {'id': record_id, 'owner': user.id}).mappings().first()
        if row:
            return dict(row)
        if allow_published:
            for pub in snapshot_rows(conn, table):
                for item in pub['items'] or []:
                    if item[pk] == record_id:
                        return {k:v for k,v in item.items() if k != 'owner_id'}
    raise HTTPException(404, 'Record not found')


def own_record(conn, table, record_id, user):
    pk, _ = TABLES[table]
    row = conn.execute(text(f'SELECT * FROM public.{table} WHERE "{pk}"=:id' + ('' if user.is_admin else ' AND owner_id=:owner') + ' FOR UPDATE'), {'id': record_id, 'owner': user.id}).mappings().first()
    if not row:
        raise HTTPException(404, 'Record not found')
    return row


def clean_payload(conn, table, payload):
    pk, _ = TABLES[table]
    allowed = columns(conn, table)
    forbidden = {
        pk,
        'owner_id',
        'created_at',
        'updated_at',
        'is_sota',
        'read_only',
        'sota_line_type',
    }
    unknown = set(payload) - set(allowed) - {'is_sota', 'read_only', 'sota_line_type'}
    if unknown:
        raise HTTPException(422, f'Unknown fields: {sorted(unknown)}')
    if 'owner_id' in payload or pk in payload:
        raise HTTPException(422, 'Owner and generated ID cannot be submitted')
    # Normalize blank form values to SQL NULL. This prevents PostgreSQL
    # numeric/date columns from receiving invalid empty strings.
    # Non-empty values such as "0", "0.5", and normal text are preserved.

    result = {
        k: (None if isinstance(v, str) and v.strip() == "" else v)
        for k, v in payload.items()
        if k in allowed and k not in forbidden
    }

    if "interdependency_parameters" in result:
        result["interdependency_parameters"] = validate_eligibility(
            table,
            allowed.keys(),
            result["interdependency_parameters"],
        )

    if table == "equipment":
        result = normalize_equipment_parameters(result)
    elif table == "product_configuration":
        result = normalize_product_parameters(result)

    return result


def create(table, payload, user):
    pk, _ = TABLES[table]

    with engine.begin() as conn:
        values = clean_payload(conn, table, payload)

        if table in ELIGIBILITY_TABLES:
            available_columns = columns(conn, table)

            if "interdependency_parameters" in available_columns:
                values.setdefault(
                    "interdependency_parameters",
                    default_eligibility(table, available_columns.keys()),
                )

        values["owner_id"] = user.id

        keys = list(values)

        # Use safe SQLAlchemy bind names for columns containing
        # special characters such as %, (, and ).
        bind_values = {
            f"v{i}": jsonb_bind_value(table, key, values[key])
            for i, key in enumerate(keys)
        }

        column_sql = ", ".join(
            f'"{key}"' for key in keys
        )

        value_sql = ", ".join(
            f"CAST(:v{i} AS JSONB)"
            if table in ELIGIBILITY_TABLES
            and key == "interdependency_parameters"
            else f":v{i}"
            for i, key in enumerate(keys)
        )

        sql = (
            f"INSERT INTO public.{table} ({column_sql}) "
            f'VALUES ({value_sql}) RETURNING "{pk}"'
        )

        record_id = conn.execute(
            text(sql),
            bind_values,
        ).scalar_one()

    return {
        "status": "created",
        pk: record_id,
    }


def update(table, record_id, payload, user):
    pk, _ = TABLES[table]

    with engine.begin() as conn:
        own_record(conn, table, record_id, user)

        values = clean_payload(conn, table, payload)

        if not values:
            raise HTTPException(422, "No editable fields")

        items = list(values.items())

        bind_values = {
            f"v{i}": jsonb_bind_value(table, column, value)
            for i, (column, value) in enumerate(items)
        }

        bind_values["record_id"] = record_id

        assignments = ", ".join(
            f'"{column}"=CAST(:v{i} AS JSONB)'
            if table in ELIGIBILITY_TABLES
            and column == "interdependency_parameters"
            else f'"{column}"=:v{i}'
            for i, (column, _) in enumerate(items)
        )

        if table == 'environment_configuration':
            assignments += ', "updated_at"=now()'

        conn.execute(
            text(
                f'UPDATE public.{table} '
                f'SET {assignments} '
                f'WHERE "{pk}"=:record_id'
            ),
            bind_values,
        )

    return {"status": "updated"}


def delete(table, record_id, user):
    pk, _ = TABLES[table]
    with engine.begin() as conn:
        own_record(conn, table, record_id, user)
        # Prevent breaking published scenarios, even for admin.
        for publication in snapshot_rows(conn, table):
            if any(item[pk] == record_id for item in publication['items'] or []):
                raise HTTPException(409, 'Record is used by a published SOTA; unpublish before deletion')
        conn.execute(text(f'DELETE FROM public.{table} WHERE "{pk}"=:id'), {'id': record_id})
    return {'status': 'deleted'}


def schema(table):
    with engine.connect() as conn:
        pk, _ = TABLES[table]
        return {'columns': [
            {**dict(v), **(EQUIPMENT_PARAMETERS.get(k, {}) if table == 'equipment'
                          else PRODUCT_PARAMETERS.get(k, {}) if table == 'product_configuration' else {})}
            for k, v in columns(conn, table).items() if k != 'owner_id'
        ]}


def options(table, user):
    pk, code = TABLES[table]
    if not code:
        raise HTTPException(404, 'No options')
    rows = visible_rows(table, user)
    return [r[code] for r in rows if r.get(code)]


def selectable_options(table, user):
    pk, code = TABLES[table]
    if not code:
        raise HTTPException(404, 'No selectable options')

    rows = visible_rows(table, user)

    # A private product is simulation-ready only when the same owner has the
    # corresponding product_material row. Published SOTA snapshots are already
    # self-contained immutable scenario inputs, so keep those selectable.
    if table == 'product_configuration':
        with engine.connect() as conn:
            material_codes = set(conn.execute(text("""
                SELECT productcode
                FROM public.product_material
                WHERE owner_id = :owner
                  AND productcode IS NOT NULL
            """), {'owner': user.id}).scalars().all())

        rows = [
            r for r in rows
            if r.get('is_sota') or r.get(code) in material_codes
        ]

    return [
        {
            'id': r[pk],
            'code': r[code],
            'is_sota': r['is_sota'],
            'sota_line_type': r.get('sota_line_type'),
        }
        for r in rows
        if r.get(code)
    ]
