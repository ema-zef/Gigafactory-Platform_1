import requests
from fastapi import APIRouter

from utils import fuseki_test_connection

router = APIRouter()

# ----------------------------------
# Fuseki test
# ----------------------------------

@router.get("/fuseki-test")
def fuseki_test():

    return fuseki_test_connection()

# ----------------------------------
# Deployment verification
# ----------------------------------

@router.get("/version")
def version():
    return {
        "version": "render-test-2026-06-03"
    }

@router.get("/render-debug")
def render_debug():
    return {
        "deployment": "fuseki-version-loaded"
    }
@router.get("/deployment-id")
def deployment_id():
    return {
        "deployment": "2026-06-10-debug-01"
    }
  
# ----------------------------------
# Fuseki debug
# ----------------------------------  

@router.get("/fuseki-debug")
def fuseki_debug():

    try:

        response = requests.get(
            "https://gigafactory-fuseki.onrender.com/gigafactory/query",
            timeout=10
        )

        return {
            "status_code": response.status_code,
            "text": response.text[:1000]
        }

    except Exception as e:

        return {
            "error": str(e)
        }
        


