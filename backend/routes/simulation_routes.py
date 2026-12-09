from fastapi import APIRouter, Depends
from auth import User, current_user
from models.simulation import SimulationRequest
from simulation.runner import load_simulation_inputs, run
from simulation.reference_scenario import create_reference
router = APIRouter(tags=['simulation'])

@router.post('/simulation/reference')
def run_reference(request: SimulationRequest, user: User = Depends(current_user)):
    request = request.model_copy(update={"simulation_case": None, "reference_token": None})
    inputs = load_simulation_inputs(request, user)
    result = run(request, user, inputs)
    reference_id, token = create_reference(request, user, inputs)
    result["reference_scenario_id"] = reference_id
    return {"id": reference_id, "token": token, "result": result}

@router.post('/simulation/run')
def run_simulation(request: SimulationRequest, user: User = Depends(current_user)):
    return {'status': 'success', 'result': run(request, user)}
