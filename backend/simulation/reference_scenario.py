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
        expected = frozen.model_dump(exclude={"simulation_case"})
        actual = request.model_dump(exclude={"simulation_case"})
        if actual != expected:
            raise HTTPException(422, "The route or simulation settings differ from the Reference Scenario. Change the reference to use this route.")
        return claims["reference_id"], claims["inputs"], frozen.model_copy(update={"simulation_case": request.simulation_case})
    except (JWTError, ValueError, KeyError) as error:
        raise HTTPException(422, "The Reference Scenario could not be verified. Run it again.") from error
