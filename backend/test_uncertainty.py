"""Offline integration tests: no database connections or writes."""
import copy
import os
import unittest
from contextlib import redirect_stdout
from io import StringIO
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import HTTPException
from models.simulation import SimulationRequest
from simulation.uncertainty import bounds, histogram, summarize

with patch.dict(os.environ, {"DATABASE_URL": "sqlite://"}):
    from simulation import runner


PRODUCT = {
    'cell_capacity_kwh': .01, 'number_of_electrodes_in_cell': 10,
    'cathode_length_m': .1, 'cathode_width_m': .05, 'cathode_coll_width_m': .06,
    'anode_length_m': .11, 'anode_width_m': .05, 'anode_coll_width_m': .06,
    'mass_load_cath_kg_m2': .1, 'mass_load_anode_kg_m2': .1, 'effective_parent_web_width_m': .72,
    'cathode_coll_kg_m2': .01, 'anode_coll_kg_m2': .01,
    'cathode_solid_content_min_w%': 60, 'anode_solid_content_min_w%': 60,
    'cathode_am_w%': 90, 'cathode_additive_w%': 5, 'cathode_binder_w%': 5,
    'anode_am_w%': 90, 'anode_additive_w%': 5, 'anode_binder_w%': 5,
    'electrolite_g_cell_min': 20, 'separator_g_cell_min': 10, 'housing_g_cell_min': 30,
    'sealing_kg_cell': .001, 'sealing_price_kg': 1,
}
PRODUCTION = {
    'annual_output_kwh': .01, 'number_of_days_per_year': 250, 'hours_per_shift': 8,
    'no_of_shifts_per_day': 2, 'available_time_min': 3750, 'electricity_cost_rate_min_eur_per_kwh': .2,
    'gas_cost_rate_min_eur_per_kwh': .1, 'operator_rate': 20, 'Cost_Overhead_Factor_(%)': 10,
    'floor_space_cost_rate_eur_per_m2': 1, 'elec_ghge_rate': .3, 'gas_ghge_rate': .2,
}
MATERIAL = {'cathode_ccoll_mat_price': 1, 'anode_ccoll_mat_price': 1, 'electr_mat_price': 1}


def equipment(name, category, **args):
    return {'technology_name': name, 'process': name, 'process_category': category,
            'capacity': 1, 'processingtime_min': 10, 'processing_time_max': 30,
            'speed_m_min': None, 'speed_max': None, 'web_width': .8,
            'no_of_operators_min': 1, 'no_of_operators_max': 1, 'equipment_floor_space_m_2': 10,
            'electricity_consumption_kwhcell_kwh_min': 2, 'natural_gas_energy_consumption_of_kw_min': 1, **args}


def step(key, name, category, equipment_id, parameter=None):
    return {'id': key, 'technology_id': equipment_id, 'process': name, 'technology_name': name,
            'process_category': category, 'quality_rate': 99, 'uncertainty_parameter': parameter}


class UncertaintyTests(unittest.TestCase):
    def setUp(self):
        self.equipment = {1: equipment('Mixing', 'MASS'), 2: equipment('Coating', 'ROLL', speed_m_min=2, speed_max=8),
                          3: equipment('Assembly', 'CELL', capacity=50)}

    def request(self, selected=False, iterations=100, seed=42):
        return SimulationRequest(plant_code='P', product_code='C', plant_id=1, product_id=2,
            cathode_route=[step('mix-a', 'Mixing', 'MASS', 1, 'processing_time' if selected else None),
                           step('mix-b', 'Mixing', 'MASS', 1), step('coat', 'Coating', 'ROLL', 2, 'speed' if selected else None)],
            anode_route=[step('mix-other', 'Mixing', 'MASS', 1), step('coat-other', 'Coating', 'ROLL', 2)],
            assembly_route=[step('cell', 'Assembly', 'CELL', 3)],
            uncertainty={'iterations': iterations, 'seed': seed} if selected else None)

    def simulate(self, request, material=MATERIAL):
        with patch.object(runner, 'load_product_configuration', return_value=PRODUCT) as product, \
             patch.object(runner, 'load_product_material', return_value=material), \
             patch.object(runner, 'load_production_configuration', return_value=PRODUCTION), \
             patch.object(runner, 'load_environment_configurations', return_value={}), \
             patch.object(runner, 'load_equipment', return_value=self.equipment) as equipment_loader, redirect_stdout(StringIO()):
            result = runner.run(request, SimpleNamespace(id='offline'))
            self.assertEqual(product.call_count, 1)
            self.assertEqual(equipment_loader.call_count, 1)
            return result

    def test_anode_material_factors_use_reverse_flow_quantities_in_total_carbon(self):
        demand_fields = {
            'ano_am': 'anode_active_material_kg', 'ano_add': 'anode_additive_kg',
            'ano_binder': 'anode_binder_kg', 'ano_solvent': 'anode_solvent_kg',
            'ano_curr_coll': 'anode_collector_kg',
        }
        material = {**MATERIAL}
        for i, prefix in enumerate(demand_fields, 1):
            material[f'{prefix}_kgco2_eq_kg_inv_min'] = i
            material[f'{prefix}_kgco2_eq_kg_inv_max'] = 3 * i
        baseline = self.simulate(self.request())
        result = self.simulate(self.request(), material)
        carbon = result['overall']['carbon']
        estimate = carbon['anode_materials']
        expected_lower = sum(i * result['material_requirements'][field] for i, field in enumerate(demand_fields.values(), 1))
        self.assertAlmostEqual(estimate['lower'], expected_lower)
        self.assertAlmostEqual(estimate['nominal'], 2 * expected_lower)
        self.assertAlmostEqual(estimate['upper'], 3 * expected_lower)
        self.assertAlmostEqual(carbon['total'], baseline['overall']['carbon']['total'] + estimate['nominal'], delta=.01)

        config = self.request().model_dump()
        config['simulation_case'] = {'name': 'Higher anode loading', 'changes': [
            {'scope': 'product', 'record_id': 2, 'field': 'mass_load_anode_kg_m2', 'value': .2},
        ]}
        changed = self.simulate(SimulationRequest(**config), material)['overall']['carbon']['anode_materials']
        for field in list(demand_fields.values())[:-1]:
            self.assertAlmostEqual(changed['items'][field]['nominal_kgco2e_day'], 2 * estimate['items'][field]['nominal_kgco2e_day'], delta=.002)
        self.assertEqual(changed['items']['anode_collector_kg'], estimate['items']['anode_collector_kg'])

    def test_cathode_minimum_factors_add_to_anode_and_operating_carbon(self):
        demand_fields = {
            'cath_am': 'cathode_active_material_kg', 'cath_add': 'cathode_additive_kg',
            'cath_binder': 'cathode_binder_kg', 'cath_solvent': 'cathode_solvent_kg',
            'cath_curr_coll': 'cathode_collector_kg',
        }
        material = {**MATERIAL, 'ano_am_kgco2_eq_kg_inv_min': 7}
        for i, prefix in enumerate(demand_fields, 1):
            material[f'{prefix}_kgco2_eq_kg_inv_min'] = i
        baseline = self.simulate(self.request())
        result = self.simulate(self.request(), material)
        carbon = result['overall']['carbon']
        expected_cathode = sum(i * result['material_requirements'][field] for i, field in enumerate(demand_fields.values(), 1))
        expected_anode = 7 * result['material_requirements']['anode_active_material_kg']
        self.assertAlmostEqual(carbon['cathode_materials']['nominal'], expected_cathode)
        self.assertIsNone(carbon['cathode_materials']['upper'])
        self.assertAlmostEqual(carbon['anode_materials']['nominal'], expected_anode)
        self.assertAlmostEqual(carbon['total'], baseline['overall']['carbon']['total'] + expected_cathode + expected_anode, delta=.01)

    def test_reference_replays_frozen_inputs_and_rejects_another_route_or_owner(self):
        from simulation.reference_scenario import create_reference

        user = SimpleNamespace(id='offline')
        request = self.request()
        inputs = {'product': PRODUCT, 'product_material': MATERIAL, 'production': PRODUCTION,
                  'equipment': self.equipment, 'environments': {}}
        with patch.dict(os.environ, {'APP_JWT_SECRET': 'offline-test-reference-secret-only'}), redirect_stdout(StringIO()):
            reference_id, token = create_reference(request, user, inputs)
            baseline = runner.run(request, user, inputs)
            frozen_run = request.model_copy(update={'reference_token': token})
            with patch.object(runner, 'load_simulation_inputs', side_effect=AssertionError('Reference run used live inputs')):
                result = runner.run(frozen_run, user)
                self.assertEqual(result['overall'], baseline['overall'])
                self.assertEqual(result['reference_scenario_id'], reference_id)
                with self.assertRaises(HTTPException):
                    runner.run(frozen_run, SimpleNamespace(id='other'))
                with self.assertRaises(HTTPException):
                    runner.run(frozen_run.model_copy(update={'plant_id': 9}), user)

    def test_missing_and_inverted_material_factors_are_explicit(self):
        material = {**MATERIAL, 'ano_am_kgco2_eq_kg_inv_min': 2}
        estimate = self.simulate(self.request(), material)['overall']['carbon']['anode_materials']
        self.assertIsNone(estimate['lower'])
        self.assertIsNone(estimate['items']['anode_additive_kg']['nominal_kgco2e_day'])
        self.assertEqual(estimate['nominal'], 2 * estimate['items']['anode_active_material_kg']['quantity_kg_day'])
        with self.assertRaises(HTTPException) as error:
            self.simulate(self.request(), {**material, 'ano_am_kgco2_eq_kg_inv_max': 1})
        self.assertEqual(error.exception.status_code, 422)

    def test_seeded_full_route_independent_sampling_and_no_mutation(self):
        original = copy.deepcopy(self.equipment)
        deterministic = self.simulate(self.request())
        request = self.request(True)
        result = self.simulate(request)
        self.assertNotIn('uncertainty', deterministic)
        self.assertEqual(deterministic['overall'], result['overall'])
        self.assertEqual(deterministic['capacity'], result['capacity'])
        self.assertEqual(original, self.equipment)
        summary = result['uncertainty']
        self.assertEqual(summary, self.simulate(request)['uncertainty'])
        self.assertNotEqual(summary, self.simulate(self.request(True, seed=43))['uncertainty'])
        self.assertEqual(summary['iterations'], 100)
        self.assertEqual(sum(b['count'] for b in summary['cost_histogram']), 100)
        self.assertEqual(set(summary['histograms']), set(summary['metrics']))
        self.assertEqual(summary['cost_histogram'], summary['histograms']['cost_per_cell'])
        for key, metric in summary['metrics'].items():
            self.assertEqual(sum(b['count'] for b in summary['histograms'][key]), 100)
            self.assertEqual(metric['min'], summary['histograms'][key][0]['min'])
            self.assertEqual(metric['max'], summary['histograms'][key][-1]['max'])
            self.assertEqual(sorted(metric[q] for q in ('min','p5','p25','p50','p75','p95','max')),
                             [metric[q] for q in ('min','p5','p25','p50','p75','p95','max')])
        self.assertEqual([x['step_id'] for x in summary['steps']], ['mix-a','coat'])
        for item in summary['steps']:
            self.assertGreaterEqual(item['sampled_parameter']['min'], item['minimum'])
            self.assertLessEqual(item['sampled_parameter']['max'], item['maximum'])
        self.assertNotEqual(summary['metrics']['daily_cost']['min'], summary['metrics']['daily_cost']['max'])
        self.assertEqual(len(result['technologies']), 6)
        self.assertEqual(len({t['uncertainty_step_id'] for t in result['technologies'] if 'uncertainty_step_id' in t}), 2)

    def test_parameter_case_flows_to_kpis_for_only_the_selected_occurrence(self):
        baseline = self.simulate(self.request())
        request = self.request()
        request.cathode_route[0].matrix_occurrence_id = 'stable-mixing-id'
        configuration = request.model_dump()
        configuration['simulation_case'] = {'name': 'Mixing and plant cost', 'changes': [
            {'scope': 'equipment', 'record_id': 1, 'branch': 'cathode',
             'occurrence_id': 'stable-mixing-id', 'field': 'processingtime_min', 'value': 20},
            {'scope': 'production', 'record_id': 1, 'field': 'operator_rate', 'value': 40},
            {'scope': 'product', 'record_id': 2, 'field': 'mass_load_cath_kg_m2', 'value': .2},
            {'scope': 'product', 'record_id': 2, 'field': 'cathode_thickness_mm', 'value': .15},
        ]}
        changed = self.simulate(SimulationRequest(**configuration))
        old_mixing = [row['machines']['daily_capacity_per_machine'] for row in baseline['technologies'] if row['technology_id'] == 1]
        new_mixing = [row['machines']['daily_capacity_per_machine'] for row in changed['technologies'] if row['technology_id'] == 1]
        self.assertAlmostEqual(new_mixing[0], old_mixing[0] / 2, places=5)
        self.assertEqual(new_mixing[1:], old_mixing[1:])
        self.assertNotEqual(changed['overall']['costs']['total'], baseline['overall']['costs']['total'])
        self.assertGreater(changed['material_requirements']['cathode_active_material_kg'], baseline['material_requirements']['cathode_active_material_kg'])
        old_demand = baseline['geometry']['cathode']['slurry_demand']
        new_demand = changed['geometry']['cathode']['slurry_demand']
        for field in ('dry_coating_kg_day', 'wet_slurry_required_kg_day', 'upstream_slurry_input_kg_day'):
            self.assertAlmostEqual(new_demand[field], 2 * old_demand[field])
        self.assertEqual(changed['geometry']['anode']['slurry_demand'], baseline['geometry']['anode']['slurry_demand'])
        self.assertEqual(len(changed['simulation_case']['applied']), 3)
        self.assertEqual(changed['simulation_case']['skipped'][0]['field'], 'cathode_thickness_mm')
        self.assertEqual(self.equipment[1]['processingtime_min'], 10)
        self.assertEqual(PRODUCTION['operator_rate'], 20)
        self.assertEqual(PRODUCT['mass_load_cath_kg_m2'], .1)

    def test_hybrid_reverse_flow_scales_purchased_slurry_quantity_and_cost(self):
        from simulation.capacity import calculate_required_material_flow

        cathode = [
            {'process': 'Buy slurry', 'process_category': 'MASS', 'execution_mode': 'purchased_intermediate',
             'input_material': 'Cathode slurry', 'fee_eur_per_unit': 2},
            step('coat', 'Coating', 'ROLL', 2),
        ]
        baseline = calculate_required_material_flow(product=PRODUCT, required_good_cells_day=1000, cathode_route=cathode)
        changed = calculate_required_material_flow(product={**PRODUCT, 'mass_load_cath_kg_m2': .15}, required_good_cells_day=1000, cathode_route=cathode)
        old_purchase, new_purchase = baseline['external_processing'][0], changed['external_processing'][0]
        self.assertAlmostEqual(new_purchase['quantity'], 1.5 * old_purchase['quantity'], places=5)
        self.assertAlmostEqual(new_purchase['total_cost'], 1.5 * old_purchase['total_cost'], delta=.02)
        demand = changed['geometry']['cathode']['slurry_demand']
        self.assertAlmostEqual(demand['upstream_slurry_input_kg_day'], new_purchase['quantity'], places=5)
        self.assertEqual(changed['material_requirements']['cathode_active_material_kg'], 0)

    def test_equal_ranges_match_deterministic(self):
        self.equipment[1]['processing_time_max'] = self.equipment[1]['processingtime_min']
        self.equipment[2]['speed_max'] = self.equipment[2]['speed_m_min']
        summary = self.simulate(self.request(True))['uncertainty']
        for metric in summary['metrics'].values():
            self.assertEqual(metric['p5'], metric['deterministic'])
            self.assertEqual(metric['p95'], metric['deterministic'])
            self.assertEqual(metric['p25'], metric['p75'])
        for bins in summary['histograms'].values():
            self.assertEqual(len(bins), 1)
            self.assertEqual(bins[0]['count'], 100)

    def test_invalid_bounds_and_unsupported_parameter_are_rejected(self):
        self.equipment[1]['processing_time_max'] = 1
        with self.assertRaises(HTTPException) as error:
            self.simulate(self.request(True))
        self.assertEqual(error.exception.status_code, 422)
        self.equipment[1]['processing_time_max'] = 30
        request = self.request(True)
        request.cathode_route[0].uncertainty_parameter = 'speed'
        with self.assertRaises(HTTPException):
            self.simulate(request)

    def test_disabled_has_no_uncertainty_and_empty_selection_errors(self):
        req = self.request(True)
        req.uncertainty = None
        self.assertNotIn('uncertainty', self.simulate(req))
        req = self.request()
        req.uncertainty = self.request(True).uncertainty
        with self.assertRaises(HTTPException):
            self.simulate(req)

    def test_statistics_and_bounds(self):
        self.assertEqual(summarize([1, 2, 3], discrete=True)['p95'], 3)
        self.assertEqual(summarize([0, 10, 20, 30, 40])['p25'], 10)
        self.assertEqual(summarize([0, 10, 20, 30, 40])['p75'], 30)
        self.assertEqual(histogram([2, 2]), [{'min': 2, 'max': 2, 'count': 2}])
        for low, high in [(None, 2), (0, 2), (3, 2), (1, float('inf'))]:
            with self.assertRaises(ValueError):
                bounds({'speed_m_min': low, 'speed_max': high}, 'speed')


if __name__ == '__main__':
    unittest.main()
