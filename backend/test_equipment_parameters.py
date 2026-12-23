"""Offline equipment CRUD contract tests; the database module is replaced before import."""
import importlib.util
import re
import sys
import unittest
from contextlib import nullcontext
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch
from fastapi import HTTPException
from equipment_parameters import EQUIPMENT_PARAMETERS, normalize_equipment_parameters
from interdependency_parameters import effective_eligibility, validate_eligibility

# Never import database.py or config.py, and never create a real engine.
with patch.dict(sys.modules, {'database': SimpleNamespace(engine=None)}):
    spec = importlib.util.spec_from_file_location('_equipment_access_under_test', Path(__file__).with_name('access.py'))
    access = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(access)

FIELDS = list(EQUIPMENT_PARAMETERS)
COLUMNS = {k: {'column_name': k, 'data_type': 'numeric'} for k in FIELDS}
COLUMNS.update({k: {'column_name': k, 'data_type': t} for k, t in
                [('id', 'integer'), ('owner_id', 'integer'), ('process', 'text'),
                 ('interdependency_parameters', 'jsonb')]})

class EquipmentTests(unittest.TestCase):
    def test_all_fields_null_zero_decimal_and_partial(self):
        for field in FIELDS:
            for value, expected in [(None, None), ('', None), ('  ', None), (0, Decimal(0)),
                    ('-0.25', Decimal('-0.25')), ('1e-3', Decimal('.001')),
                    ('12345678901234567890.123456789', Decimal('12345678901234567890.123456789'))]:
                with self.subTest(field=field, value=value):
                    self.assertEqual(normalize_equipment_parameters({field: value}), {field: expected})
        self.assertEqual(normalize_equipment_parameters({'process': 'Mixing'}), {'process': 'Mixing'})

    def test_invalid_values_rejected_for_every_field(self):
        for field in FIELDS:
            for value in [True, False, 'NaN', 'Infinity', '-inf', '1_000', '1,2', '2 Pa', [], {}]:
                with self.subTest(field=field, value=value), self.assertRaises(HTTPException) as err:
                    normalize_equipment_parameters({field: value})
                self.assertEqual(err.exception.status_code, 422)

    def test_crud_bindings_and_precise_reload(self):
        conn = Mock()
        conn.execute.return_value.scalar_one.return_value = 17
        conn.execute.return_value.mappings.return_value.all.return_value = [
            {'id': 17, 'owner_id': 4, **{f: Decimal('0.1234567890123456789') for f in FIELDS}}]
        engine = SimpleNamespace(begin=lambda: nullcontext(conn), connect=lambda: nullcontext(conn))
        user = SimpleNamespace(id=4, is_admin=True)
        payload = {f: '0.1234567890123456789' for f in FIELDS}
        with patch.object(access, 'engine', engine), patch.object(access, 'columns', return_value=COLUMNS), patch.object(access, 'own_record'):
            self.assertEqual(access.create('equipment', payload, user)['id'], 17)
            sql, values = conn.execute.call_args.args
            for field in FIELDS:
                self.assertIn('"'+field+'"', str(sql))
            self.assertTrue(all(isinstance(values['v'+str(i)], Decimal) for i in range(16)))
            access.update('equipment', 17, {'c_rate': '', 'container_volume': '0'}, user)
            sql, values = conn.execute.call_args.args
            self.assertIn('"c_rate"=:v0', str(sql))
            self.assertIsNone(values['v0'])
            self.assertEqual(values['v1'], Decimal(0))
            self.assertNotIn('"roll_temperature"=', str(sql))
            rows = access.visible_rows('equipment', user)
            self.assertEqual(rows[0]['c_rate'], payload['c_rate'])
            schema = access.schema('equipment')['columns']
            for col in schema:
                if col['column_name'] in FIELDS:
                    self.assertEqual(col['unit'], EQUIPMENT_PARAMETERS[col['column_name']]['unit'])
            with patch.object(access, 'snapshot_rows', return_value=[]):
                self.assertEqual(access.delete('equipment', 17, user), {'status': 'deleted'})
                self.assertIn('DELETE FROM public.equipment', str(conn.execute.call_args.args[0]))

    def test_ownership_and_delete_guards_remain(self):
        engine = SimpleNamespace(begin=lambda: nullcontext(Mock()))
        with patch.object(access, 'engine', engine), patch.object(access, 'own_record', side_effect=HTTPException(404, 'Record not found')):
            with self.assertRaises(HTTPException):
                access.update('equipment', 17, {'c_rate': '1'}, SimpleNamespace(id=4))
            with self.assertRaises(HTTPException):
                access.delete('equipment', 17, SimpleNamespace(id=4))
        with patch.object(access, 'engine', engine), patch.object(access, 'own_record'), patch.object(access, 'snapshot_rows', return_value=[{'items': [{'id': 17}]}]):
            with self.assertRaises(HTTPException) as err:
                access.delete('equipment', 17, SimpleNamespace(id=4))
            self.assertEqual(err.exception.status_code, 409)

    def test_eligibility_preserves_existing_false_flags(self):
        result = effective_eligibility('equipment', COLUMNS, {'c_rate': False})
        self.assertFalse(result['c_rate'])
        self.assertTrue(all(result[f] for f in FIELDS if f != 'c_rate'))
        self.assertEqual(validate_eligibility('equipment', COLUMNS, result), result)

    def test_migration_is_exactly_nullable_numeric_additions(self):
        sql = (Path(__file__).parents[1]/'database/migrations/003_equipment_numeric_parameters.sql').read_text()
        self.assertEqual(re.findall(r'ADD COLUMN (\w+) NUMERIC NULL', sql), FIELDS)
        self.assertNotRegex(sql, r'(?i)\b(UPDATE|DELETE|INSERT|DROP|DEFAULT)\b')
        self.assertIn('ALTER TABLE public.equipment', sql)
        self.assertIn('BEGIN;', sql)
        self.assertIn('COMMIT;', sql)

if __name__ == '__main__':
    unittest.main()
