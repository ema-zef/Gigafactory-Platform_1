"""Private scenarios and two administrator-published, immutable SOTA snapshots."""
import json
from decimal import Decimal
from datetime import date, datetime, time
from typing import Annotated, Literal
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, StringConstraints, field_validator, model_validator
from sqlalchemy import text
from auth import User, admin_only, current_user
from database import engine
from models.simulation import SimulationRequest
from simulation.runner import run
from simulation_access import inputs

router = APIRouter(prefix='/scenarios', tags=['scenarios'])

InterdependencyIdentifier = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1)
]


class InterdependencyRelationship(BaseModel):
    source: InterdependencyIdentifier
    target: InterdependencyIdentifier
    direction: Literal['increase', 'decrease']
    weight: float | None = Field(default=None, strict=True, ge=0.1, le=1, multiple_of=0.1)
    weight_uncertainty: int | None = Field(default=None, strict=True, ge=0, le=99)
    sensitivity_category: Literal['weak', 'moderate', 'strong'] | None = None

    @field_validator('source', 'target')
    @classmethod
    def canonical_identifier(cls, value):
        # Match the frontend: JSON tuple whitespace is not an identity change.
        try:
            parts = json.loads(value)
        except (ValueError, TypeError):
            return value
        if isinstance(parts, list) and all(isinstance(part, str) for part in parts):
            return json.dumps(parts, separators=(',', ':'), ensure_ascii=False)
        return value

    @model_validator(mode='after')
    def validate_distinct_parameters(self):
        if self.weight_uncertainty is not None and self.weight is None:
            raise ValueError('Weight uncertainty requires a nominal contribution weight')
        if self.sensitivity_category is not None and self.weight is None:
            raise ValueError('Sensitivity category requires a nominal contribution weight')
        if self.source == self.target:
            raise ValueError(
                'An interdependency relationship cannot reference itself'
            )
        return self

class SaveScenario(BaseModel):
    scenario_name: str = Field(min_length=1, max_length=100)
    line_type: Literal['Gigafactory', 'Pilot Line']
    configuration: SimulationRequest

    interdependency_relationships: list[InterdependencyRelationship] = Field(default_factory=list)

    @model_validator(mode='after')
    def validate_unique_relationships(self):
        seen = set()
        incoming = {}

        for relationship in self.interdependency_relationships:
            pair = (relationship.source, relationship.target)

            if pair in seen:
                raise ValueError(
                    'Duplicate interdependency source-target relationship'
                )

            seen.add(pair)
            incoming.setdefault(relationship.target, []).append(relationship)

        for group in incoming.values():
            # Unweighted legacy clients/snapshots remain compatible. The new
            # weighted editor sends complete target groups, never mixed ones.
            if not any(edge.weight is not None or edge.source.startswith('["equipment_occurrence",') or edge.target.startswith('["equipment_occurrence",') for edge in group):
                continue
            if len(group) > 5:
                raise ValueError('A target can have at most five influencing parameters')
            if any(edge.weight is None for edge in group) or sum(round(edge.weight * 10) for edge in group) != 10:
                raise ValueError('Incoming contribution weights must total 1.00 for each target')
        return self

class BaselineSelection(BaseModel):
    line_type: Literal['Gigafactory', 'Pilot Line']


def json_value(value):
    return json.dumps(value, default=lambda obj: float(obj) if isinstance(obj, Decimal) else obj.isoformat() if isinstance(obj, (date, datetime, time)) else str(obj), allow_nan=False)


def as_dict(row):
    return dict(row._mapping) if row else None


def access_clause(user):
    if user.is_admin:
        return 'TRUE'
    return "(s.owner_id=:owner OR EXISTS (SELECT 1 FROM public.scenario_baseline b JOIN public.sota_publication p ON p.scenario_id=b.scenario_id WHERE b.scenario_id=s.scenario_id))"

@router.post('', status_code=201)
def save_scenario(payload: SaveScenario, user: User = Depends(current_user)):
    configuration = payload.configuration.model_dump(mode='json')
    result = run(payload.configuration, user)
    overall, capacity = result['overall'], result['capacity']
    throughput = capacity.get('required_good_cells_day')
    if throughput is None:
        raise HTTPException(500, 'Simulation result has no daily throughput')
    with engine.begin() as conn:
        scenario_id = conn.execute(
            text('''INSERT INTO public.scenario(
                scenario_name,
                line_type,
                route_json,
                owner_id,
                interdependency_relationships
            )
            VALUES (
                :name,
                :line_type,
                CAST(:route AS jsonb),
                :owner,
                CAST(:relationships AS jsonb)
            )
            RETURNING scenario_id'''),
            {
                'name': payload.scenario_name.strip(),
                'line_type': payload.line_type,
                'route': json_value({**configuration, 'snapshot_version': 2}),
                'owner': user.id,
                'relationships': json_value([
                    relationship.model_dump(mode='json', exclude_none=True)
                    for relationship in payload.interdependency_relationships
                ]),
            }
        ).scalar_one()

        ordinal = 0
        for branch in ('cathode_route','anode_route','assembly_route'):
            for step in configuration[branch]:
                ordinal += 1
                conn.execute(text('INSERT INTO public.scenario_equipment(scenario_id,node_id,equipment_id) VALUES (:scenario,:node,:equipment)'), {'scenario':scenario_id,'node':ordinal,'equipment':step['technology_id']})
        conn.execute(text('''INSERT INTO public.scenario_result(scenario_id,total_cost,total_energy,total_carbon,throughput,result_json)
          VALUES (:id,:cost,:energy,:carbon,:throughput,CAST(:result AS jsonb))'''),
          {'id':scenario_id,'cost':overall['costs']['total'],'energy':overall['energy']['total'], 'carbon':overall['carbon']['total'],'throughput':throughput,'result':json_value(result)})
    return {'scenario_id':scenario_id,'result':result}

@router.get('')
def list_scenarios(user: User = Depends(current_user)):
    with engine.connect() as conn:
        rows = conn.execute(text(f'''SELECT s.scenario_id,s.scenario_name,s.line_type,s.created_at,s.owner_id,
          r.total_cost,r.total_energy,r.total_carbon,r.throughput,
          (b.scenario_id IS NOT NULL) AS is_soa
          FROM public.scenario s LEFT JOIN public.scenario_result r ON r.scenario_id=s.scenario_id
          LEFT JOIN public.scenario_baseline b ON b.scenario_id=s.scenario_id
          LEFT JOIN public.sota_publication p ON p.scenario_id=s.scenario_id
          WHERE {access_clause(user)} ORDER BY s.created_at DESC,s.scenario_id DESC'''), {'owner':user.id}).all()
    return [dict(as_dict(row), can_delete=(user.is_admin or str(row.owner_id)==user.id) and not row.is_soa) for row in rows]

@router.get('/capabilities')
def scenario_capabilities(user: User = Depends(current_user)):
    return {'occurrence_contribution_weights': True, 'contribution_weight_uncertainty': True, 'relationship_sensitivity_categories': True, 'kpi_parameter_cases': True, 'scientific_monte_carlo': True}

@router.get('/{scenario_id}')
def get_scenario(scenario_id: int, user: User = Depends(current_user)):
    with engine.connect() as conn:
        row = conn.execute(text(f'''SELECT s.scenario_id,s.scenario_name,s.line_type,s.created_at,s.owner_id,s.route_json,s.interdependency_relationships,
        r.result_json,r.total_cost,r.total_energy,r.total_carbon,r.throughput,
          (b.scenario_id IS NOT NULL) AS is_soa
          FROM public.scenario s LEFT JOIN public.scenario_result r ON r.scenario_id=s.scenario_id
          LEFT JOIN public.scenario_baseline b ON b.scenario_id=s.scenario_id
          LEFT JOIN public.sota_publication p ON p.scenario_id=s.scenario_id
          WHERE s.scenario_id=:id AND {access_clause(user)}'''), {'id':scenario_id,'owner':user.id}).first()
    if not row:
        raise HTTPException(404,'Scenario not found')
    return dict(as_dict(row), can_delete=(user.is_admin or str(row.owner_id)==user.id) and not row.is_soa)

@router.delete('/{scenario_id}')
def delete_scenario(scenario_id: int, user: User = Depends(current_user)):
    with engine.begin() as conn:
        row = conn.execute(text('SELECT owner_id FROM public.scenario WHERE scenario_id=:id FOR UPDATE'),{'id':scenario_id}).first()
        if not row or (not user.is_admin and str(row.owner_id)!=user.id):
            raise HTTPException(404,'Scenario not found')
        if conn.execute(text('SELECT 1 FROM public.scenario_baseline WHERE scenario_id=:id'),{'id':scenario_id}).first():
            raise HTTPException(409,'Remove the SOTA designation before deleting the scenario')
        conn.execute(text('DELETE FROM public.scenario WHERE scenario_id=:id'),{'id':scenario_id})
    return {'status':'deleted','scenario_id':scenario_id}

@router.put('/{scenario_id}/soa')
def publish_sota(scenario_id: int, payload: BaselineSelection, user: User = Depends(admin_only)):
    # Build immutable snapshots from the exact inputs used by the saved simulation.
    with engine.begin() as conn:
        row = conn.execute(text('SELECT line_type,owner_id,route_json FROM public.scenario WHERE scenario_id=:id FOR UPDATE'),{'id':scenario_id}).mappings().first()
        if not row:
            raise HTTPException(404,'Scenario not found')
        if row['line_type'] != payload.line_type:
            raise HTTPException(422,'SOTA line type must match scenario line type')
        if row['owner_id'] is not None and str(row['owner_id']) != user.id:
            raise HTTPException(403,'Only your own scenarios can be published as SOTA')
        config = row['route_json']
        if not config or not config.get('product_id') or not config.get('plant_id'):
            raise HTTPException(422,'Legacy scenario has no unique source IDs. Rerun and save it before publishing.')
        request = SimulationRequest(**{k:v for k,v in config.items() if k != 'snapshot_version'})
        product, material, plant, equipment = inputs(request,user)
        source_rows = [product,material,plant,*equipment.values()]
        if any(r.get('owner_id') is not None and str(r['owner_id']) != user.id for r in source_rows):
            raise HTTPException(403,'A SOTA cannot publish another user\'s private data')
        snapshot = {'product_configuration':[product],'product_material':[material],
                    'production_configuration':[plant],'equipment':list(equipment.values())}
        if conn.execute(text('SELECT 1 FROM public.sota_publication WHERE scenario_id=:id'), {'id':scenario_id}).first():
            raise HTTPException(409, 'This scenario was already published. Save a new scenario to publish a new version.')
        conn.execute(text('''INSERT INTO public.sota_publication(scenario_id,line_type,source_snapshot)
          VALUES (:id,:line_type,CAST(:snapshot AS jsonb))'''),
          {'id':scenario_id,'line_type':payload.line_type,'snapshot':json_value(snapshot)})
        conn.execute(text('DELETE FROM public.scenario_baseline WHERE scenario_id=:id'),{'id':scenario_id})
        conn.execute(text('''INSERT INTO public.scenario_baseline(line_type,scenario_id) VALUES (:line_type,:id)
          ON CONFLICT(line_type) DO UPDATE SET scenario_id=EXCLUDED.scenario_id,assigned_at=now()'''),
          {'line_type':payload.line_type,'id':scenario_id})
    return {'scenario_id':scenario_id,'line_type':payload.line_type,'is_soa':True}

@router.delete('/{scenario_id}/soa')
def unpublish_sota(scenario_id: int, user: User = Depends(admin_only)):
    with engine.begin() as conn:
        deleted = conn.execute(text('DELETE FROM public.scenario_baseline WHERE scenario_id=:id RETURNING scenario_id'),{'id':scenario_id}).scalar_one_or_none()
    if deleted is None:
        raise HTTPException(404,'SOTA designation not found')
    return {'scenario_id':scenario_id,'is_soa':False}
