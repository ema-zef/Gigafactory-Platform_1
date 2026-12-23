from uuid import uuid4

from fastapi import HTTPException
from fastapi.encoders import jsonable_encoder
from jose import JWTError, jwt

from auth import ALGORITHM, secret_key
from models.simulation import SimulationRequest


def create_reference(request, user, inputs):
    reference_id = str(uuid4())
    # Keep the replay proof separate from login tokens and bind it to its owner.
    claims = {"kind": "simulation-reference", "owner": user.id, "reference_id": reference_id,
              "route": request.model_dump(mode="json"), "inputs": jsonable_encoder(inputs)}
    return reference_id, jwt.encode(claims, secret_key(), algorithm=ALGORITHM)


def verify_reference(request, user):
    try:
        claims = jwt.decode(request.reference_token, secret_key(), algorithms=[ALGORITHM])
        if claims.get("kind") != "simulation-reference" or claims.get("owner") != user.id:
            raise ValueError("Wrong reference owner or token type")
        frozen = SimulationRequest.model_validate(claims["route"])
        scientific_mode = request.uncertainty is not None and request.uncertainty.mode in ("scientific", "combined")
        expected = frozen.model_dump(exclude={"simulation_case"})
        actual = request.model_dump(exclude={"simulation_case"})
        updates = {"simulation_case": request.simulation_case}
        if scientific_mode:
            # Experiment settings may change, but never the frozen physical
            # route, configuration identifiers, or signed input records.
            expected.pop("uncertainty", None)
            actual.pop("uncertainty", None)
            updates["uncertainty"] = request.uncertainty
            for branch in ("cathode_route", "anode_route", "assembly_route"):
                for step in expected[branch] + actual[branch]:
                    step.pop("uncertainty_parameter", None)
                updates[branch] = [old.model_copy(update={"uncertainty_parameter": new.uncertainty_parameter})
                                   for old,new in zip(getattr(frozen,branch),getattr(request,branch))]
        if actual != expected:
            raise HTTPException(422, "The route or simulation settings differ from the Reference Scenario. Change the reference to use this route.")
        return claims["reference_id"], claims["inputs"], frozen.model_copy(update=updates)
    except (JWTError, ValueError, KeyError) as error:
        raise HTTPException(422, "The Reference Scenario could not be verified. Run it again.") from error
