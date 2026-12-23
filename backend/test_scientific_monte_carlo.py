"""Offline regression tests. All manufacturing data is synthetic; no DB or HTTP."""
import contextlib
import copy
import importlib
import io
import random
import sys
import types
import unittest
from unittest.mock import patch

from fastapi import HTTPException
from models.simulation import SimulationRequest
from simulation.scientific_uncertainty import ScientificCaseSampler
from simulation.uncertainty import metrics

DB = types.ModuleType("database")
def offline_only(*args, **kwargs):
    raise AssertionError("Unexpected database call")
for name in ("load_product_configuration","load_product_material","load_production_configuration","load_equipment","load_environment_configurations"):
    setattr(DB,name,offline_only)
AUTH=types.ModuleType("auth")
AUTH.User=object
with patch.dict(sys.modules,{"database":DB,"auth":AUTH}):
    runner=importlib.import_module("simulation.runner")


def descriptor(field, value, branch=None, occurrence=None, record=1):
    return {"scope":"equipment" if branch else "product", "record_id":record,
            "branch":branch, "occurrence_id":occurrence,"field":field,"value":value}

def fixture(mode="scientific", iterations=100, target="processingtime_min", uncertainty=20):
    product={
        'number_of_electrodes_in_cell':10,'cathode_length_m':.1,'cathode_width_m':.05,'cathode_coll_width_m':.06,
        'anode_length_m':.11,'anode_width_m':.05,'anode_coll_width_m':.06,
        'mass_load_cath_kg_m2':.1,'mass_load_anode_kg_m2':.1,'effective_parent_web_width_m':.72,
        'cathode_coll_kg_m2':.01,'anode_coll_kg_m2':.01,
        'cathode_solid_content_min_w%':60,'anode_solid_content_min_w%':60,
        'cathode_am_w%':90,'cathode_additive_w%':5,'cathode_binder_w%':5,
        'anode_am_w%':90,'anode_additive_w%':5,'anode_binder_w%':5,
        'electrolite_g_cell_min':20,'separator_g_cell_min':10,'housing_g_cell_min':30,'sealing_kg_cell':.001,
        'sealing_price_kg':1.,'cell_capacity_kwh':.01,'sei_state':.001,'cei_state':.001,
        'cath_prec_material_price_€':10,'ano_raw_material_price_€':8,
    }
    prod={'annual_output_kwh':1,'hours_per_shift':8,'no_of_shifts_per_day':3,'available_time_min':8760,
          'number_of_days_per_year':365,'electricity_cost_rate_min_eur_per_kwh':.1,'gas_cost_rate_min_eur_per_kwh':.06,
          'operator_rate':25,'Cost_Overhead_Factor_(%)':20,'floor_space_cost_rate_eur_per_m2':.2,
          'elec_ghge_rate':.3,'gas_ghge_rate':.2}
    mat={'cathode_ccoll_mat_price':1,'anode_ccoll_mat_price':1,'electr_mat_price':1}
    equipment={}
    routes={}
    for i,branch,name,cat in [(1,'cathode','Mixing','MASS'),(2,'anode','Mixing','MASS'),(3,'assembly','Formation','CELL')]:
        equipment[str(i)]={'technology_name':name,'process':name,'process_category':cat,'processingtime_min':60,
                      'processing_time_max':80,'capacity':100,'no_of_operators_min':1,'no_of_operators_max':2,
                      'electricity_consumption_kwhcell_kwh_min':5,'natural_gas_energy_consumption_of_kw_min':2,
                      'equipment_floor_space_m_2':5,'quality_rate':100}
        routes[branch+'_route']=[{'id':branch,'matrix_occurrence_id':branch,'technology_id':i,
              'technology_name':name,'process':name,'process_category':cat,
              **({'uncertainty_parameter':'processing_time'} if branch=='cathode' and mode in ('equipment','combined') else {})}]
    target_param=descriptor(target,60,'assembly','assembly',3) if target=='processingtime_min' else descriptor(target,.01)
    sign=1 if target=='processingtime_min' else -1
    nodes=[{'parameter':descriptor('sei_state',.001),'scale':.001,'delta':-.0003},
           {'parameter':descriptor('cei_state',.001),'scale':.001,'delta':0},
           {'parameter':target_param,'scale':target_param['value'],'delta':None}]
    links=[{'source':0,'weight_index':0,'share':1,'coefficient':sign},
           {'source':1,'weight_index':1,'share':1,'coefficient':sign}]
    model={'version':1,'nodes':nodes,'groups':[{'weights':[.6,.4],'uncertainty':[uncertainty,uncertainty]}],
           'rows':[{'target':2,'group':0,'links':links}]}
    changes=[descriptor('sei_state',.0007),{**target_param,'value':target_param['value']*(1-sign*.18)}]
    req=SimulationRequest.model_validate({'plant_id':1,'product_id':1,'plant_code':'P','product_code':'C',**routes,
             'uncertainty':{'mode':mode,'seed':42,'iterations':iterations},
             'simulation_case':{'name':'J1','changes':changes,'scientific_model':model}})
    inputs={'product':product,'product_material':mat,'production':prod,'equipment':equipment,'environments':{}}
    return req,inputs

def run(req, inputs):
    with contextlib.redirect_stdout(io.StringIO()):
        return runner.run(req, object(), inputs=inputs)

class MonteCarloTests(unittest.TestCase):
    def test_joint_objective_samples_preserve_iteration_alignment(self):
        req,inputs=fixture(target="cell_capacity_kwh")
        result=run(req,inputs)
        uncertainty=result["uncertainty"]
        draws=uncertainty["kpi_draws"]
        self.assertEqual(set(draws),{"cost_per_kwh","carbon_per_kwh","energy_per_kwh","machines"})
        self.assertTrue(all(len(v)==100 for v in draws.values()))
        for key, values in draws.items():
            summary=uncertainty["metrics"][key]
            self.assertAlmostEqual(min(values),summary["min"])
            self.assertAlmostEqual(max(values),summary["max"])
            self.assertAlmostEqual(metrics(result)[key],summary["deterministic"])
        self.assertEqual(draws,run(req,inputs)["uncertainty"]["kpi_draws"])
        # The deterministic intensity uses manufactured energy, not plant electricity.
        energy=result["capacity"]["required_good_cells_day"]*result["product"]["cell_capacity_kwh"]
        self.assertAlmostEqual(metrics(result)["carbon_per_kwh"],result["overall"]["carbon"]["total"]/energy)
        self.assertAlmostEqual(metrics(result)["energy_per_kwh"],result["overall"]["energy"]["total"]/energy)

    def test_scientific_samples_recalculate_real_engine(self):
        req,inputs=fixture()
        original=copy.deepcopy(inputs)
        result=run(req,inputs)
        samples=result["uncertainty"]
        self.assertEqual(samples['mode'],'scientific')
        self.assertEqual(samples['iterations'],100)
        self.assertEqual(samples['scientific']['variable_groups'],1)
        self.assertIn('sei_state',samples['scientific']['unmapped_fields'])
        self.assertEqual(len(samples['equipment_requirements']),3)
        for key in ('cost_per_kwh','daily_cost','daily_energy','daily_carbon','machines','operators'):
            self.assertIn(key,samples['metrics'])
            m=samples['metrics'][key]
            self.assertLessEqual(m['p5'],m['p50']); self.assertLessEqual(m['p50'],m['p95'])
        for key in ('cost_per_kwh','daily_energy','daily_carbon','machines'):
            self.assertLess(samples['metrics'][key]['min'],samples['metrics'][key]['max'],key)
        self.assertEqual(inputs,original)
        self.assertEqual(samples,run(req,inputs)['uncertainty'])
        self.assertAlmostEqual(samples['metrics']['cost_per_kwh']['deterministic'],metrics(result)['cost_per_kwh'])

    def test_cell_capacity_uses_each_sample_output(self):
        req,inputs=fixture(target='cell_capacity_kwh')
        result=run(req, inputs)
        self.assertAlmostEqual(result['product']['cell_capacity_kwh'],.0118)
        sampler=ScientificCaseSampler(req,inputs['product'],inputs['production'],{int(k):v for k,v in inputs['equipment'].items()})
        rng=random.Random(42 ^ 0xA7C3915D)
        expected={key:[] for key in ('cost_per_kwh','carbon_per_kwh','energy_per_kwh','machines')}
        for _ in range(req.uncertainty.iterations):
            sampled=sampler.draw(rng)
            realization=run(req.model_copy(update={'simulation_case':sampled,'uncertainty':None}),inputs)
            values=metrics(realization)
            for key in expected:
                expected[key].append(values[key])
        self.assertAlmostEqual(result['uncertainty']['metrics']['cost_per_kwh']['min'],min(expected['cost_per_kwh']))
        self.assertAlmostEqual(result['uncertainty']['metrics']['cost_per_kwh']['max'],max(expected['cost_per_kwh']))
        for key, series in expected.items():
            returned=result['uncertainty']['kpi_draws'][key]
            self.assertEqual(len(returned),len(series))
            for actual, wanted in zip(returned,series):
                self.assertAlmostEqual(actual,wanted)

    def test_zero_uncertainty_equals_nominal(self):
        req,inputs=fixture(uncertainty=0)
        data=run(req,inputs)['uncertainty']
        self.assertEqual(data['scientific']['variable_groups'],0)
        for m in data['metrics'].values():
            self.assertAlmostEqual(m['p5'],m['deterministic'],places=6)
            self.assertAlmostEqual(m['p95'],m['deterministic'],places=6)

    def test_combined_and_equipment_modes(self):
        req,inputs=fixture('combined')
        data=run(req,inputs)['uncertainty']
        self.assertEqual(len(data['steps']),1)
        self.assertEqual(data['mode'],'combined')
        equipment_only=run(req.model_copy(update={'uncertainty':req.uncertainty.model_copy(update={'mode':'equipment'})}),inputs)['uncertainty']
        self.assertIsNone(equipment_only['scientific'])
        self.assertEqual(data['steps'][0]['sampled_parameter'],equipment_only['steps'][0]['sampled_parameter'])
        self.assertNotEqual(data['metrics']['cost_per_kwh'],equipment_only['metrics']['cost_per_kwh'])

    def test_overlap_rejected(self):
        req,inputs=fixture('combined')
        req.assembly_route[0].uncertainty_parameter='processing_time'
        with self.assertRaises(HTTPException) as ctx: run(req,inputs)
        self.assertIn('double counting',ctx.exception.detail)

    def test_model_nominal_mismatch_rejected(self):
        req,inputs=fixture()
        req.simulation_case.changes[-1].value=55
        with self.assertRaises(HTTPException) as ctx: run(req,inputs)
        self.assertIn('does not reproduce',ctx.exception.detail)

    def test_missing_model_rejected(self):
        req,inputs=fixture()
        req.simulation_case.scientific_model=None
        with self.assertRaises(HTTPException) as ctx:run(req,inputs)
        self.assertIn('Capture a new',ctx.exception.detail)

    def test_zero_change_replays_captured_nominal(self):
        req,inputs=fixture(uncertainty=0)
        data=req.model_dump()
        model=data['simulation_case']['scientific_model']
        model['nodes'].append({'parameter':descriptor('cell_capacity_kwh',.01),'scale':.01,'delta':0})
        req=SimulationRequest.model_validate(data)
        inputs['product']['cell_capacity_kwh']=.02
        result=run(req,inputs)
        self.assertAlmostEqual(result['product']['cell_capacity_kwh'],.01)
        self.assertEqual(result['uncertainty']['scientific']['replayed_captured_nominals'],1)
        m=result['uncertainty']['metrics']['cost_per_kwh']
        self.assertAlmostEqual(m['p5'],m['deterministic'])
        self.assertAlmostEqual(m['p95'],m['deterministic'])

    def test_stable_feedback_sampled(self):
        req,inputs=fixture()
        data=req.model_dump()
        model=data['simulation_case']['scientific_model']
        other=descriptor('processingtime_min',60,'anode','anode',2)
        model['nodes'].append({'parameter':other,'scale':60,'delta':None})
        model['groups']=[{'weights':[.5,.5],'uncertainty':[20,20]}, {'weights':[1],'uncertainty':[0]}]
        model['rows']=[{'target':2,'group':0,'links':[
            {'source':0,'weight_index':0,'share':1,'coefficient':1},
            {'source':3,'weight_index':1,'share':1,'coefficient':.5}]},
            {'target':3,'group':1,'links':[{'source':2,'weight_index':0,'share':1,'coefficient':.5}]}]
        shift=-.15/(1-.125)
        data['simulation_case']['changes'][1]['value']=60*(1+shift)
        data['simulation_case']['changes'].append({**other,'value':60*(1+shift*.5)})
        req=SimulationRequest.model_validate(data)
        result=run(req,inputs)['uncertainty']
        self.assertLess(result['metrics']['daily_cost']['min'],result['metrics']['daily_cost']['max'])
        sampler=ScientificCaseSampler(req,inputs['product'],inputs['production'],{int(k):v for k,v in inputs['equipment'].items()})
        self.assertTrue(sampler.cyclic)
        values=sampler.values([[.6,.4],[1]])
        a,b=(values[2]-60)/60,(values[3]-60)/60
        self.assertAlmostEqual(a,-.18+.2*b)
        self.assertAlmostEqual(b,.5*a)

    def test_split_shared_contribution_is_not_double_counted(self):
        req,inputs=fixture()
        data=req.model_dump()
        model=data['simulation_case']['scientific_model']
        model['nodes'][1]['delta']=-.0003
        model['rows'][0]['links']=[
            {'source':0,'weight_index':0,'share':.5,'coefficient':1},
            {'source':1,'weight_index':0,'share':.5,'coefficient':1},
            {'source':None,'weight_index':1,'share':1,'coefficient':0}]
        data['simulation_case']['changes'].append(descriptor('cei_state',.0007))
        req=SimulationRequest.model_validate(data)
        sampler=ScientificCaseSampler(req,inputs['product'],inputs['production'],{int(k):v for k,v in inputs['equipment'].items()})
        self.assertAlmostEqual(sampler.values([[.7,.3]])[2],60*(1-.3*.7))

    def test_inherited_group_draw_shared(self):
        req,inputs=fixture()
        model=req.simulation_case.scientific_model
        from models.simulation import ScientificNode,ScientificRow
        model.nodes.append(ScientificNode.model_validate({'parameter':descriptor('processingtime_min',60,'anode','anode',2),'scale':60}))
        model.rows.append(ScientificRow.model_validate({'target':3,'group':0,'links':[l.model_dump() for l in model.rows[0].links]}))
        req.simulation_case.changes.append(model.nodes[-1].parameter.model_copy(update={'value':49.2}))
        sampler=ScientificCaseSampler(req,inputs['product'],inputs['production'],{int(k):v for k,v in inputs['equipment'].items()})
        rng=random.Random(1)
        for _ in range(50):
            changes=sampler.draw(rng).changes
            times=[c.value for c in changes if c.field=='processingtime_min']
            self.assertEqual(len(times),2)
            self.assertAlmostEqual(times[0],times[1])

if __name__=="__main__":
    unittest.main()
