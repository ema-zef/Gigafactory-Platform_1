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

    def simulate(self, request):
        with patch.object(runner, 'load_product_configuration', return_value=PRODUCT) as product, \
             patch.object(runner, 'load_product_material', return_value=MATERIAL), \
             patch.object(runner, 'load_production_configuration', return_value=PRODUCTION), \
             patch.object(runner, 'load_environment_configurations', return_value={}), \
             patch.object(runner, 'load_equipment', return_value=self.equipment) as equipment_loader, redirect_stdout(StringIO()):
            result = runner.run(request, SimpleNamespace(id='offline'))
            self.assertEqual(product.call_count, 1)
            self.assertEqual(equipment_loader.call_count, 1)
            return result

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
