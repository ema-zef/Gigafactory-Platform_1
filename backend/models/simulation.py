from typing import Literal
from pydantic import BaseModel, Field, FiniteFloat, ConfigDict

class RouteStep(BaseModel):
    id: str | None = Field(default=None, max_length=100)
    matrix_occurrence_id: str | None = Field(default=None, max_length=100)
    uncertainty_parameter: Literal["processing_time", "speed"] | None = None
    execution_mode: Literal["in_house", "outsourced", "purchased_intermediate"] = "in_house"
    technology_id: int | None = None
    technology_name: str = ""
    process: str = ""
    process_category: str = ""
    quality_rate: float = Field(default=100, gt=0, le=100)
    fee_eur_per_unit: float = Field(default=0, ge=0)
    transport_eur_per_unit: float = Field(default=0, ge=0)
    emissions_kgco2e_per_unit: float = Field(default=0, ge=0)
    input_material: str | None = None
    # Purchased intermediates use a boundary unit: kg, m, or cells.
    # Outsourced steps use the category-derived processing unit.
    environment: Literal[
        "none",
        "dry_room",
        "glove_box",
        "mini_environment",
    ] = "none"

class UncertaintyOptions(BaseModel):
    mode: Literal["equipment", "scientific", "combined"] = "equipment"
    iterations: int = Field(default=1000, ge=1, le=10000)
    seed: int = Field(default=42, ge=0, le=4294967295)


class SimulationParameterChange(BaseModel):
    scope: Literal["equipment", "product", "production"]
    record_id: int = Field(gt=0)
    field: str = Field(min_length=1, max_length=128)
    branch: Literal["cathode", "anode", "assembly"] | None = None
    occurrence_id: str | None = Field(default=None, max_length=100)
    value: FiniteFloat


class ScientificNode(BaseModel):
    model_config = ConfigDict(extra="forbid")
    parameter: SimulationParameterChange  # value is the original local nominal
    scale: FiniteFloat = Field(gt=0)
    delta: FiniteFloat | None = None  # controlled input; None = propagated


class ScientificWeightGroup(BaseModel):
    model_config = ConfigDict(extra="forbid")
    weights: list[FiniteFloat] = Field(min_length=1, max_length=20)
    uncertainty: list[int] = Field(min_length=1, max_length=20)


class ScientificLink(BaseModel):
    model_config = ConfigDict(extra="forbid")
    source: int | None = Field(default=None, ge=0)
    weight_index: int = Field(ge=0)
    share: FiniteFloat = Field(gt=0, le=1)
    coefficient: FiniteFloat = Field(ge=-1, le=1)


class ScientificRow(BaseModel):
    model_config = ConfigDict(extra="forbid")
    target: int = Field(ge=0)
    group: int = Field(ge=0)
    links: list[ScientificLink] = Field(min_length=1, max_length=40)


class ScientificMonteCarloModel(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version: Literal[1]
    nodes: list[ScientificNode] = Field(min_length=1, max_length=500)
    groups: list[ScientificWeightGroup] = Field(max_length=500)
    rows: list[ScientificRow] = Field(max_length=500)


class SimulationCase(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    changes: list[SimulationParameterChange] = Field(max_length=1000)
    scientific_model: ScientificMonteCarloModel | None = None


class SimulationRequest(BaseModel):
    plant_code: str
    product_code: str
    plant_id: int = Field(gt=0)
    product_id: int = Field(gt=0)
    product_material_id: int | None = Field(default=None, gt=0)
    cathode_route: list[RouteStep] = Field(default_factory=list)
    anode_route: list[RouteStep] = Field(default_factory=list)
    assembly_route: list[RouteStep] = Field(default_factory=list)
    uncertainty: UncertaintyOptions | None = None
    simulation_case: SimulationCase | None = None
    reference_token: str | None = Field(default=None, exclude=True, max_length=2_000_000)
