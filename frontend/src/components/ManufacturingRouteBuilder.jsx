import { useEffect, useMemo, useState } from "react";
import axios from "axios";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip } from "recharts";


import "./ManufacturingRouteBuilder.css";

import SimulationResultsPanel from "./SimulationResultsPanel";
import ReferenceKpiComparison from "./ReferenceKpiComparison.jsx";
import KpiInfluenceStudy from "./KpiInfluenceStudy.jsx";
import { kpiReferenceKey } from "./kpiInfluenceStudy.js";
import { buildInterdependencySteps, buildOccurrenceEquipmentParameters } from "./interdependencyMatrix";
import InterdependencyMatrix from "./InterdependencyMatrix.jsx";
import ScenarioInfluenceStudy from "./ScenarioInfluenceStudy.jsx";
import { useScenarioInfluenceStudy } from "./useScenarioInfluenceStudy.js";
import { RouteUncertainty, UncertaintyResults } from "./RouteUncertainty.jsx";
import { usesScientificUncertainty, usesEquipmentUncertainty, physicalReferenceKey, scientificReferencePayload } from "./scientificMonteCarlo.js";
import RouteSectionDisclosure from "./RouteSectionDisclosure.jsx";
import { matrixWeightIssues, matrixWeightIssueMessage } from "./matrixWeightValidation.js";
import { DEFAULT_UNCERTAINTY, eligibleParameter } from "./routeUncertainty";
import { resolveDraftSimulation, scenarioNameIssue } from "./scenarioDraft.js";
import { isSavedScenarioReference, savedScenarioReference, simulationReferenceFor, cellCapacityCaseCheck, canCompareReference } from "./scenarioReference.js";


function isRecord(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

async function fetchScenarios(api, signal) {
    try {
        const { data } = await axios.get(`${api}/scenarios`, { signal });
        return Array.isArray(data) ? data.filter(isRecord) : [];
    } catch (error) {
        if (!signal?.aborted) console.error("Loading scenarios failed", error);
        return null;
    }
}

function readDraftJson(storage, key, isValid, fallback) {
    try {
        const value = JSON.parse(storage.getItem(key));
        if (isValid(value)) return value;
    } catch (error) {
        console.warn("Could not restore route draft:", key, error);
    }
    return fallback();
}

function usePersistDraft(storage, key, value, json = false) {
    useEffect(() => {
        try {
            storage.setItem(key, json ? JSON.stringify(value) : value);
        } catch (error) {
            console.warn("Could not persist route draft:", key, error);
        }
    }, [storage, key, value, json]);
}

export default function ManufacturingRouteBuilder({ user }) {
    return <AccountRouteBuilder key={user.id} user={user} />;
}

function AccountRouteBuilder({ user }) {
    // Keep each account's draft and matrix storage isolated.
    const accountId = user.id;
    const storage = useMemo(() => ({
        getItem: key => {
            try {
                return sessionStorage.getItem(`sota:${accountId}:${key}`);
            } catch (error) {
                console.warn("Could not read route draft:", key, error);
                return null;
            }
        },
        setItem: (key, value) => sessionStorage.setItem(`sota:${accountId}:${key}`, value),
        removeItem: key => sessionStorage.removeItem(`sota:${accountId}:${key}`),
    }), [accountId]);

    /* =====================================================
       API
    ===================================================== */

    const API =
        import.meta.env.VITE_API_URL ||
        "http://localhost:8000";

/* ===========================================
   Plant & Product
=========================================== */

const [plantOptions, setPlantOptions] = useState([]);
const [productOptions, setProductOptions] = useState([]);
const [productionRecords, setProductionRecords] = useState([]);
const [productRecords, setProductRecords] = useState([]);
const [selectedPlant, setSelectedPlant] = useState(() => storage.getItem("selectedPlant") ?? "");
const [selectedProduct, setSelectedProduct] = useState(() => storage.getItem("selectedProduct") ?? "");

const selectedProductionRecord =
    productionRecords.find(
        record => String(record.id) === selectedPlant
    ) ?? null;

const selectedProductRecord =
    productRecords.find(
        record => String(record.row_id ?? record.id) === selectedProduct
    ) ?? null;

const [activeRouteId, setActiveRouteId] = useState(
    () => storage.getItem("activeRouteId") || crypto.randomUUID()
);

const [matrixRelationships, setMatrixRelationships] = useState([]);

const [matrixRefreshKey, setMatrixRefreshKey] = useState(0);
const [scientificSnapshot, setScientificSnapshot] = useState(null);
const [loadedMatrixSnapshot, setLoadedMatrixSnapshot] = useState(null);

    /* =====================================================
       Equipment
    ===================================================== */

    const [equipmentOptions, setEquipmentOptions] = useState([]);

useEffect(() => {
    let active = true;

    async function loadOptions(endpoint, setOptions) {
        try {
            const { data } = await axios.get(`${API}/${endpoint}`);
            if (active) setOptions(Array.isArray(data) ? data.filter(isRecord) : []);
        } catch (error) {
            if (active) {
                console.error("Route options load failed:", endpoint, error);
                setOptions([]);
            }
        }
    }

    loadOptions("equipment", setEquipmentOptions);
    loadOptions("production_configuration/selectable", setPlantOptions);
    loadOptions("product_configuration/selectable", setProductOptions);
    return () => { active = false; };
}, [API]);

useEffect(() => {
    async function loadProductionRecords() {
        try {
            const res = await axios.get(
                `${API}/production_configuration`
            );

            setProductionRecords(
                Array.isArray(res.data) ? res.data : []
            );
        } catch (err) {
            console.error("Production records load failed:", err);
            setProductionRecords([]);
        }
    }

    async function loadProductRecords() {
        try {
            const res = await axios.get(
                `${API}/product_configuration`
            );

            setProductRecords(
                Array.isArray(res.data) ? res.data : []
            );
        } catch (err) {
            console.error("Product records load failed:", err);
            setProductRecords([]);
        }
    }

    loadProductionRecords();
    loadProductRecords();
}, [API]);

    /* =====================================================
       Simulation
    ===================================================== */


    const [simulationResults, setSimulationResults] = useState(() =>
        readDraftJson(storage, "simulationResults", value => isRecord(value) || Array.isArray(value), () => [])
    );
    const [lastRun, setLastRun] = useState(null);
    const [simulationCase, setSimulationCase] = useState(() => readDraftJson(storage, "simulationCase", isRecord, () => null));
    const [kpiRunPending,setKpiRunPending]=useState(()=>readDraftJson(storage,"kpiRunPending",value=>typeof value==="boolean",()=>false));
    const [referenceScenario, setReferenceScenario] = useState(() => readDraftJson(storage, "referenceScenario", value => isRecord(value) && !!value.id, () => null));
    const [uncertaintyOptions, setUncertaintyOptions] = useState(() =>
        readDraftJson(storage, "uncertaintyOptions", value => isRecord(value) && typeof value.enabled === "boolean", () => ({...DEFAULT_UNCERTAINTY})));
    const [simulationRunning, setSimulationRunning] = useState(false);
    const [savedScenarios, setSavedScenarios] = useState([]);
    const [scenarioName, setScenarioName] = useState("");
    const [sourceScenarioName, setSourceScenarioName] = useState(() => storage.getItem("sourceScenarioName") ?? "");
    const [lineType, setLineType] = useState("Gigafactory");
    const [scenarioBusy, setScenarioBusy] = useState(false);
    const [scenarioLoading, setScenarioLoading] = useState(false);
    const [compareA, setCompareA] = useState("");
    const [compareB, setCompareB] = useState("");
    const [comparison, setComparison] = useState(null);


    async function refreshScenarios() {
        const scenarios = await fetchScenarios(API);
        if (scenarios) setSavedScenarios(scenarios);
    }

    useEffect(() => {
        const controller = new AbortController();
        fetchScenarios(API, controller.signal).then(scenarios => {
            if (scenarios && !controller.signal.aborted) setSavedScenarios(scenarios);
        });
        return () => controller.abort();
    }, [API]);

    async function loadScenario(id) {
        if (!id || scenarioBusy || scenarioLoading || simulationRunning) return;
        setScenarioLoading(true);
        try {
            const { data } = await axios.get(`${API}/scenarios/${id}`);
            const config = data.route_json;
	if (!config || !data.result_json) throw new Error("Incomplete scenario snapshot");

const scenarioRouteId = `scenario:${id}`;
// Hydrate from the response directly; browser storage is only a draft cache.
setLoadedMatrixSnapshot({
    routeId: scenarioRouteId,
    relationships: data.interdependency_relationships ?? [],
});
setMatrixRelationships(null);
setActiveRouteId(scenarioRouteId);
setMatrixRefreshKey((previous) => previous + 1);

	setSelectedPlant(String(config.plant_id));
	setSelectedProduct(String(config.product_id));

            const restore = steps => steps?.length ? steps.map(step => ({
                ...step, id: crypto.randomUUID(),
                matrix_occurrence_id: step.matrix_occurrence_id || step.id || crypto.randomUUID(),
                equipment_id: step.equipment_id ?? step.technology_id,
                environment: step.environment ?? "none",
                execution_mode: step.execution_mode ?? "in_house",
            })) : [createStep()];
            setCathodeSteps(restore(config.cathode_route));
            setAnodeSteps(restore(config.anode_route));
            setAssemblySteps(restore(config.assembly_route));
            setUncertaintyOptions(config.uncertainty ? {enabled:true, ...config.uncertainty} : {...DEFAULT_UNCERTAINTY});
            setSimulationResults(data.result_json);
            setSimulationCase(config.simulation_case ?? null);
            setKpiRunPending(false);
            setSourceScenarioName(data.scenario_name ?? "");
            setScenarioName("");
            setLineType(data.line_type ?? "Gigafactory");
            setLastRun(null);
            setComparison(null);
        } catch (error) {
            alert(error.response?.data?.detail || error.message || "Unable to load scenario");
        } finally {
            setScenarioLoading(false);
        }
    }

    async function loadSavedReference(id) {
        if (!id || scenarioBusy || scenarioLoading || simulationRunning) return;
        setScenarioLoading(true);
        try {
            // Do not call loadScenario: R0 is a second, read-only snapshot.
            const { data } = await axios.get(`${API}/scenarios/${id}`);
            setReferenceScenario(savedScenarioReference(data, id));
        } catch (error) {
            alert(error.response?.data?.detail || error.message || "Unable to load reference scenario.");
        } finally {
            setScenarioLoading(false);
        }
    }

    async function deleteScenario(id) {
        if (!window.confirm("Delete this saved scenario and its results?")) return;
        try {
            await axios.delete(`${API}/scenarios/${id}`);
            setReferenceScenario(previous => isSavedScenarioReference(previous) && previous.scenarioId === String(id) ? null : previous);
            setComparison(null);
            await refreshScenarios();
        } catch (error) {
            alert(error.response?.data?.detail || "Unable to delete scenario");
        }
    }

    async function toggleSoa(scenario) {
        try {
            if (scenario.is_soa) {
                await axios.delete(`${API}/scenarios/${scenario.scenario_id}/soa`);
            } else {
                await axios.put(`${API}/scenarios/${scenario.scenario_id}/soa`, {
                    line_type: scenario.line_type,
                });
            }
            await refreshScenarios();
        } catch (error) {
            alert(error.response?.data?.detail || "Unable to update SoA");
        }
    }

    async function compareScenarios() {
        if (!compareA || !compareB || compareA === compareB) {
            alert("Select two different saved scenarios.");
            return;
        }
        try {
            const [a, b] = await Promise.all([
                axios.get(`${API}/scenarios/${compareA}`),
                axios.get(`${API}/scenarios/${compareB}`),
            ]);
            setComparison([a.data, b.data]);
        } catch (error) {
            alert(error.response?.data?.detail || "Unable to compare scenarios");
        }
    }

     const totalComparisonMetrics = comparison ? [
         { title: "Total Cost", key: "total_cost", nested: "costs", unit: "cost units" },
         { title: "Total Energy", key: "total_energy", nested: "energy", unit: "energy units" },
         { title: "Total Carbon", key: "total_carbon", nested: "carbon", unit: "carbon units" },
     ].map(metric => ({
         ...metric,
         data: comparison.map(scenario => ({
             name: scenario.scenario_name,
             value: Number(scenario[metric.key] ?? scenario.result_json?.overall?.[metric.nested]?.total ?? 0),
         })),
     })) : [];

    /* =====================================================
       Route Template
    ===================================================== */

    const createStep = () => ({

        id: crypto.randomUUID(),
		equipment_id: null,

        technology_id: null,

        technology_name: "",

        process: "",

        process_category: "",
        execution_mode: "in_house",

        quality_rate: "",

        environment: "none"

    });

    /* =====================================================
       Manufacturing Routes
    ===================================================== */

    const restoreSteps = (key, defaultCount) =>
        readDraftJson(storage, key, value => Array.isArray(value) && value.every(isRecord),
            () => Array.from({ length: defaultCount }, createStep));

    const [cathodeSteps, setCathodeSteps] = useState(() => restoreSteps("cathodeRoute", 5));
    const [anodeSteps, setAnodeSteps] = useState(() => restoreSteps("anodeRoute", 5));
    const [assemblySteps, setAssemblySteps] = useState(() => restoreSteps("assemblyRoute", 4));

    // Independent matrix view of configured in-house manufacturing steps.
    // Preserve each step UUID, branch, and original route position.
    const interdependencySteps = buildInterdependencySteps(
    {
        cathode: cathodeSteps,
        anode: anodeSteps,
        assembly: assemblySteps,
    },
    equipmentOptions
);

    const purchaseElectrode = (side) => {
        const setSteps = side === "cathode" ? setCathodeSteps : setAnodeSteps;
        setSteps([{
            ...createStep(),
            execution_mode: "purchased_intermediate",
            process: `Purchased finished ${side} electrode`,
            technology_name: `Purchased finished ${side} electrode`,
            process_category: "ROLL",
            input_material: `finished_${side}_electrode`,
            quality_rate: 100,
            fee_eur_per_unit: "",
            transport_eur_per_unit: 0,
            emissions_kgco2e_per_unit: 0,
        }]);
        setLastRun(null);
    };

    const payloadSteps = steps => steps.map(step => {
        const {uncertainty_parameter, ...rest} = step;
        return {...rest, matrix_occurrence_id: step.matrix_occurrence_id || step.id, process_category: String(step.process_category ?? "").trim().toUpperCase(),
            ...(uncertaintyOptions.enabled && usesEquipmentUncertainty(uncertaintyOptions) && uncertainty_parameter ? {uncertainty_parameter} : {})};
    }).filter(step => (step.execution_mode && step.execution_mode !== "in_house") || step.equipment_id != null);
    const routeDraft = {
        plant_id: Number(selectedPlant),
        product_id: Number(selectedProduct),
        cathode_route: payloadSteps(cathodeSteps),
        anode_route: payloadSteps(anodeSteps),
        assembly_route: payloadSteps(assemblySteps),
        ...(simulationCase ? { simulation_case: simulationCase } : {}),
        ...(uncertaintyOptions.enabled ? {uncertainty:{...(usesScientificUncertainty(uncertaintyOptions) ? {mode:uncertaintyOptions.mode} : {}),iterations:uncertaintyOptions.iterations,seed:uncertaintyOptions.seed === "" ? 42 : uncertaintyOptions.seed}} : {}),
    };

    const { simulation_case: selectedCase, ...referenceDraft } = routeDraft;
    const referenceRouteKey = JSON.stringify([activeRouteId, referenceDraft]);
    const simulationReference = simulationReferenceFor(referenceScenario);
    const studySnapshotKey = `${activeRouteId}:${matrixRefreshKey}`;
    const jointContextKey = JSON.stringify([studySnapshotKey, simulationCase, simulationReference?.id ?? null]);
    const scenarioStudy = useScenarioInfluenceStudy({
        referenceScenario, storage, snapshot: scientificSnapshot, snapshotKey: studySnapshotKey, jointContextKey,
        simulationCase, scenarioName: sourceScenarioName,
        master: { equipment: equipmentOptions, production: productionRecords, products: productRecords },
        busy: simulationRunning || scenarioBusy || scenarioLoading,
    });
    // Selecting a saved comparison does not change the simulation inputs or
    // invalidate an otherwise current run. Captured references still do.
    const currentRouteKey = JSON.stringify([referenceRouteKey, selectedCase, simulationReference?.id]);
	
    const pendingKpiResult=kpiRunPending||!!(selectedCase&&simulationResults?.simulation_case?.name!==selectedCase.name);
    const capacityCheck=cellCapacityCaseCheck(selectedCase,simulationResults,pendingKpiResult);
    const visibleSimulationResults=pendingKpiResult?null:simulationResults;
    const canSaveScenario = Boolean(!pendingKpiResult && lastRun?.key === currentRouteKey &&
        simulationResults?.technologies?.length);
    const nameIssue = scenarioNameIssue(scenarioName, sourceScenarioName, savedScenarios);
	
    usePersistDraft(storage, "activeRouteId", activeRouteId);
    usePersistDraft(storage, "sourceScenarioName", sourceScenarioName);
    usePersistDraft(storage, "selectedPlant", selectedPlant);
    usePersistDraft(storage, "selectedProduct", selectedProduct);
    usePersistDraft(storage, "cathodeRoute", cathodeSteps, true);
    usePersistDraft(storage, "anodeRoute", anodeSteps, true);
    usePersistDraft(storage, "assemblyRoute", assemblySteps, true);
    usePersistDraft(storage, "simulationResults", simulationResults, true);
    usePersistDraft(storage, "simulationCase", simulationCase, true);
    usePersistDraft(storage,"kpiRunPending",kpiRunPending,true);
    usePersistDraft(storage, "referenceScenario", referenceScenario, true);
    usePersistDraft(storage, "uncertaintyOptions", uncertaintyOptions, true);

    /* =====================================================
       Helpers
    ===================================================== */


    function addStep(steps, setSteps) {

        setSteps([

            ...steps,

            createStep()

        ]);

    }

    function deleteStep(index, steps, setSteps) {

    // Always keep at least one empty row
    if (steps.length === 1) {

        setSteps([createStep()]);

        return;

    }

    const copy = [...steps];

    copy.splice(index, 1);

    setSteps(copy);

}

    function moveStepUp(index, steps, setSteps) {

        if (index === 0) return;

        const copy = [...steps];

        [copy[index - 1], copy[index]] =
            [copy[index], copy[index - 1]];

        setSteps(copy);

    }

    function moveStepDown(index, steps, setSteps) {

        if (index >= steps.length - 1) return;

        const copy = [...steps];

        [copy[index], copy[index + 1]] =
            [copy[index + 1], copy[index]];

        setSteps(copy);

    }

    function updateField(index, field, value, steps, setSteps) {
        setSteps(steps.map((step, i) => i === index ? { ...step, [field]: value,
            ...(field === "execution_mode" && value !== "in_house" ? { equipment_id: null, technology_id: null, environment: "none", uncertainty_parameter: null } : {})
        } : step));
    }

    function updateEquipment(index, equipmentId, steps, setSteps) {

    const equipment = equipmentOptions.find(

        eq => Number(eq.id) === Number(equipmentId)

    );

    if (!equipment) {
        setSteps(steps.map((step,i) => i === index ? {...step,equipment_id:null,technology_id:null,uncertainty_parameter:null} : step));
        return;
    }

    const copy = [...steps];

    copy[index] = {

        ...copy[index],

        equipment_id: equipment.id,
        uncertainty_parameter: null,

        technology_id: equipment.id,

        technology_name: equipment.technology_name,

        process: equipment.process,

        process_category: String(equipment.process_category ?? "").trim().toUpperCase(),

        quality_rate: equipment.quality_rate,
        execution_mode: "in_house"

    };

    setSteps(copy);

}

    function updateEnvironment(index, environment, steps, setSteps) {
        const copy = [...steps];

        copy[index] = {
            ...copy[index],
            environment
        };

        setSteps(copy);
    }

    /* =====================================================
   Save Manufacturing Route
===================================================== */

async function saveScenario() {
    if (scenarioBusy || scenarioLoading || simulationRunning) return;
    if (!canSaveScenario) {
        alert("Run Simulation for the current route before saving a scenario.");
        return;
    }

    if (
        matrixRelationships?.routeId !== activeRouteId ||
        !Array.isArray(matrixRelationships.relationships)
    ) {
        alert("Matrix relationships are not synchronized with the active route. Please wait and try again.");
        return;
    }

    const weightIssues = matrixWeightIssues(matrixRelationships.relationships);
    if (weightIssues.length) {
        const parameters = new Map(buildOccurrenceEquipmentParameters(interdependencySteps).map(option => [option.value, option]));
        alert(matrixWeightIssueMessage(weightIssues, parameters));
        return;
    }

    if (nameIssue) {
        alert(nameIssue);
        return;
    }
    setScenarioBusy(true);
    try {
        // Older deployed backends would silently discard weight and occurrence
        // fields. Do not send a weighted save until the server advertises support.
        if (matrixRelationships.relationships.length) {
            try {
                const { data } = await axios.get(`${API}/scenarios/capabilities`);
                if (!data?.occurrence_contribution_weights) throw new Error("Unsupported");
                if (matrixRelationships.relationships.some(edge => edge.weight_uncertainty > 0) && !data?.contribution_weight_uncertainty) {
                    alert("The staging backend does not yet support saved weight uncertainty. Your matrix remains in the current browser draft; update the backend before saving this scenario.");
                    return;
                }
                if (matrixRelationships.relationships.some(edge => edge.sensitivity_category) && !data?.relationship_sensitivity_categories) {
                    alert("The staging backend does not yet support saved sensitivity categories. Your matrix remains in the current browser draft; update the backend before saving this scenario.");
                    return;
                }
            } catch {
                alert("The staging backend does not yet support saved contribution weights. Your matrix remains in the current browser draft; the backend must be updated before saving this weighted scenario.");
                return;
            }
        }
const response = await axios.post(`${API}/scenarios`, {
    scenario_name: scenarioName.trim(),
    line_type: lineType,
    configuration: lastRun.payload,
    interdependency_relationships:
        matrixRelationships?.routeId === activeRouteId
            ? matrixRelationships.relationships
            : [],
});
        setSimulationResults(response.data.result);
        setSourceScenarioName(scenarioName.trim());
        setScenarioName("");
        await refreshScenarios();
        alert("Scenario saved successfully.");
    } catch (error) {
        alert(error.response?.data?.detail || "Unable to save scenario.");
    } finally {
        setScenarioBusy(false);
    }
}

function resetRoute() {

    setCathodeSteps([
        createStep(),
        createStep(),
        createStep(),
        createStep(),
        createStep()
    ]);

    setAnodeSteps([
        createStep(),
        createStep(),
        createStep(),
        createStep(),
        createStep()
    ]);

    setAssemblySteps([
        createStep(),
        createStep(),
        createStep(),
        createStep()
    ]);

    setSimulationResults([]);
    setSimulationCase(null);
    setKpiRunPending(false);
    setLastRun(null);
    setSourceScenarioName("");
    setScenarioName("");
    setComparison(null);
    setUncertaintyOptions({...DEFAULT_UNCERTAINTY});
	
	storage.removeItem("selectedPlant");
    storage.removeItem("selectedProduct");
    storage.removeItem("cathodeRoute");
    storage.removeItem("anodeRoute");
    storage.removeItem("assemblyRoute");
	storage.removeItem("simulationResults");

}

function chooseKpiCase(nextCase) {
    if (simulationRunning || scenarioBusy || scenarioLoading) return;
    setSimulationCase(nextCase);
    setKpiRunPending(true);
    setLastRun(null);
}

async function handleRunSimulation(asReference = false) {
    if (simulationRunning || scenarioBusy || scenarioLoading) return;
    const runKey = currentRouteKey;
    setLastRun(null);

    if (!selectedPlant || !selectedProduct) {

        alert(
            "Please select Plant and Product before running the simulation."
        );

        return;

    }

    setSimulationRunning(true);
    try {
    const scientificMode=usesScientificUncertainty(routeDraft.uncertainty);
    if(scientificMode) {
        if(asReference) throw new Error("Capture R0 with Monte Carlo off or equipment-only. Scientific uncertainty belongs to a selected analysed case.");
        if(!selectedCase?.scientific_model) throw new Error(selectedCase?.scientificUncertaintyIssue || "Capture a new simple or simultaneous scientific result, then select Use in KPI simulation.");
        const {data:capabilities} = await axios.get(`${API}/scenarios/capabilities`);
        if(!capabilities?.scientific_monte_carlo) throw new Error("The staging backend needs the scientific Monte Carlo update before this mode can run.");
    } else if(!asReference && selectedCase && !selectedCase.changes?.length) {
        throw new Error("This case has no nominal KPI changes. Select scientific uncertainty to evaluate its possible variations.");
    }
    const checkScientificResponse=result=>{
        if(scientificMode && (result?.uncertainty?.mode!==routeDraft.uncertainty.mode || !result.uncertainty.scientific || result.uncertainty.iterations!==routeDraft.uncertainty.iterations))
            throw new Error("The backend did not confirm the requested scientific Monte Carlo experiment.");
    };
    if (!asReference && simulationReference) {
        const oldPhysical=physicalReferenceKey(simulationReference.routeKey);
        const samePhysical=oldPhysical!==null && oldPhysical===physicalReferenceKey(referenceRouteKey);
        if (simulationReference.routeKey !== referenceRouteKey && !(scientificMode&&samePhysical)) throw new Error("The route or settings changed. Change the Reference Scenario before running this draft.");
        const basePayload=scientificMode?scientificReferencePayload(simulationReference,routeDraft):simulationReference.payload;
        const payload = { ...basePayload, ...(selectedCase ? { simulation_case: selectedCase } : {}), reference_token: simulationReference.token };
        const { data } = await axios.post(`${API}/simulation/run`, payload);
        if (data.result?.reference_scenario_id !== simulationReference.id) throw new Error("The simulation could not verify the current Reference Scenario.");
        if (selectedCase&&data.result?.simulation_case?.name!==selectedCase.name) throw new Error("The simulation did not confirm the selected KPI case. Run it again.");
        checkScientificResponse(data.result);
        setSimulationResults(data.result);
        setKpiRunPending(false);
        setLastRun({ key: runKey, payload });
        if (selectedCase) storage.setItem("latestKpiCase", JSON.stringify({ scenario_name: selectedCase.name, result_json: data.result }));
        return;
    }
    if (!asReference && selectedCase) {
        const { data } = await axios.get(`${API}/scenarios/capabilities`);
        if (!data?.kpi_parameter_cases) throw new Error("This backend does not yet support parameter cases in KPI simulations.");
    }
    const [equipment, plants, products] = await Promise.all([
        axios.get(`${API}/equipment`).then(response => response.data),
        axios.get(`${API}/production_configuration/selectable`).then(response => response.data),
        axios.get(`${API}/product_configuration/selectable`).then(response => response.data),
    ]);
    const payload = resolveDraftSimulation(asReference ? referenceDraft : routeDraft, { equipment, plants, products });
    setEquipmentOptions(equipment);
    setPlantOptions(plants);
    setProductOptions(products);
    if (payload.uncertainty) {
        const selected = [payload.cathode_route,payload.anode_route,payload.assembly_route].flat().filter(step=>step.uncertainty_parameter);
        if (usesEquipmentUncertainty(payload.uncertainty) && !selected.length) { alert("Select at least one eligible process step for equipment uncertainty analysis."); return; }
        if (!Number.isInteger(payload.uncertainty.seed) || payload.uncertainty.seed < 0 || payload.uncertainty.seed > 4294967295) {
            alert("Random seed must be a whole number between 0 and 4294967295."); return;
        }
        for (const step of selected) {
            const parameter = eligibleParameter(equipment.find(e=>String(e.id)===String(step.equipment_id ?? step.technology_id)));
            if (!parameter?.valid || parameter.kind !== step.uncertainty_parameter || step.execution_mode !== "in_house") {
                alert(`${step.technology_name}: invalid or unavailable uncertainty range. Update the equipment bounds or deselect this step.`); return;
            }
        }
    }
    for (const side of ["cathode", "anode"]) {
        const route = payload[`${side}_route`];
        if (route.length === 0) {
            alert(`${side}: no route selected. Add in-house steps or choose Buy finished electrode.`);
            return;
        }
        const purchases = route.filter(step => step.execution_mode === "purchased_intermediate");
        if (purchases.length && (purchases.length > 1 || route[0] !== purchases[0])) {
            alert(`${side}: a purchased intermediate must be the first step and appear only once.`);
            return;
        }
        for (const purchase of purchases) {
            if (!purchase.input_material?.trim() || purchase.fee_eur_per_unit === "" ||
                purchase.fee_eur_per_unit == null || !Number.isFinite(Number(purchase.fee_eur_per_unit)) ||
                Number(purchase.fee_eur_per_unit) < 0) {
                alert(`${side}: enter an intermediate material name and a valid purchase price.`);
                return;
            }
        }
    }

    console.log(JSON.stringify(payload, null, 2));

        const response = await axios.post(

            `${API}/simulation/${asReference ? "reference" : "run"}`,

            payload

        );

        console.log("Simulation Results:", response.data);
		console.log(response.data.result);
        console.log(JSON.stringify(response.data.result, null, 2));
        const result = response.data.result;
        checkScientificResponse(result);
        if (asReference) {
            const { id, token } = response.data;
            if (!id || !token) throw new Error("The backend did not return a Reference Scenario.");
            setReferenceScenario({ id, token, result, routeKey: referenceRouteKey, payload });
            setSimulationResults(result);
            setSimulationCase(null);
            setKpiRunPending(false);
            setLastRun({ key: JSON.stringify([referenceRouteKey, undefined, id]), payload: { ...payload, reference_token: token } });
            return;
        }
        if (payload.simulation_case && result?.simulation_case?.name!==payload.simulation_case.name) throw new Error("The simulation did not confirm the selected KPI case.");
        console.log("OVERALL:", JSON.stringify(result.overall, null, 2));

        console.log(
            "OUTSOURCED COATING:",
            JSON.stringify(
                result.technologies?.find(
                    t =>
                        t.branch === "cathode" &&
                        t.execution_mode === "outsourced" &&
                        t.process === "Coating & Drying"
                ) ?? null,
                null,
                2
            )
        );

        setSimulationResults(response.data.result);
        setKpiRunPending(false);
        setLastRun({ key: runKey, payload });
        if (result.simulation_case) {
            try {
                storage.setItem("latestKpiCase", JSON.stringify({ scenario_name: result.simulation_case.name, result_json: result }));
            } catch (error) {
                console.warn("Could not share the parameter case with Analytics:", error);
            }
        }

        storage.setItem(
             "simulationResults",
             JSON.stringify(response.data.result)
        );
    }

    catch (err) {

        console.error("Simulation failed:", err);

        setSimulationResults([]);

        alert(

            err.response?.data?.detail || err.message ||

            "Simulation failed."

        );

    } finally { setSimulationRunning(false); }

}

/* =====================================================
   Route Table Renderer
===================================================== */

function renderRouteTable({

    title,

    steps,

    setSteps

}) {

    return (

        <div className="route-card">

            <h2 className="route-title">

                {title}

            </h2>

            <div className="table-wrapper">

                <table className="route-table">

    <colgroup>

        <col style={{ width: "45px" }} />
        <col style={{ width: "180px" }} />
        <col style={{ width: "130px" }} />
        <col style={{ width: "110px" }} />
        <col style={{ width: "145px" }} />
        <col style={{ width: "70px" }} />
        <col style={{ width: "75px" }} />

    </colgroup>

                    <thead>

                        <tr>

                            <th className="step-col">

                                #

                            </th>

                            <th className="equipment-col">

                                Equipment

                            </th>

                            <th className="process-col">

                                Process

                            </th>

                            <th className="category-col">

                                Category

                            </th>

                            <th className="environment-col">

                                Environment

                            </th>

                            <th className="quality-col">

                                Quality %

                            </th>

                            <th className="actions-col">

                                Actions

                            </th>

                        </tr>

                    </thead>

                    <tbody>

                        {steps.map((step, index) => (

                            <tr key={step.id}>

                                <td>

                                    {index + 1}

                                </td>

                                <td>

                                    <select value={step.execution_mode ?? "in_house"}
                                        aria-label="Execution mode"
                                        onChange={e => updateField(index, "execution_mode", e.target.value, steps, setSteps)}>
                                        <option value="in_house">In-house</option>
                                        <option value="outsourced">Outsourced processing</option>
                                        <option value="purchased_intermediate">Purchased intermediate</option>
                                    </select>
                                    {(step.execution_mode ?? "in_house") === "in_house" ? (
                                    <select

                                        value={step.equipment_id ?? ""}

                                        onChange={(e) =>

                                            updateEquipment(

                                                index,

                                                e.target.value,

                                                steps,

                                                setSteps

                                            )

                                        }

                                    >

                                        <option value="">

                                            Select Equipment

                                        </option>

                                        {equipmentOptions
										
										    .filter(eq => eq.technology_name)
											
											.slice()
										
										    .sort((a,b)=>
											
										        a.technology_name.localeCompare(
												
												    b.technology_name
										
										        )
												
										    )
										
										.map(eq => (

                                            <option

                                                key={eq.id}

                                                value={eq.id}

                                            >

                                                {eq.technology_name} 

                                            </option>

                                        ))}

                                    </select>
                                    ) : (
                                      <div style={{display:"grid",gap:4,minWidth:200,marginTop:6}}>
                                        <input placeholder="Process / intermediate name" value={step.process ?? ""}
                                            onChange={e => updateField(index,"process",e.target.value,steps,setSteps)} />
                                        <select value={step.process_category ?? ""}
                                            onChange={e => updateField(index,"process_category",e.target.value,steps,setSteps)}>
                                            <option value="">Select unit category</option>
                                            <option value="MASS">MASS · kg</option>
                                            <option value="ROLL">ROLL · metres</option>
                                            <option value="CELL">CELL · cells</option>
                                        </select>
                                        {step.execution_mode === "purchased_intermediate" &&
                                          <input placeholder="Intermediate material name" value={step.input_material ?? ""}
                                            onChange={e => updateField(index,"input_material",e.target.value,steps,setSteps)} />}
                                        <label>Fee / purchase price (€ per {step.process_category === "MASS" ? "kg" : step.process_category === "ROLL" ? "parent-web m" : "cell"})</label>
                                        <input type="number" min="0" step="any" value={step.fee_eur_per_unit ?? ""}
                                            onChange={e => updateField(index,"fee_eur_per_unit",e.target.value === "" ? "" : Number(e.target.value),steps,setSteps)} />
                                        <label>Transport (€ / unit)</label>
                                        <input type="number" min="0" step="any" value={step.transport_eur_per_unit ?? 0}
                                            onChange={e => updateField(index,"transport_eur_per_unit",Number(e.target.value),steps,setSteps)} />
                                        <label>Supplier emissions (kg CO₂e / unit)</label>
                                        <input type="number" min="0" step="any" value={step.emissions_kgco2e_per_unit ?? 0}
                                            onChange={e => updateField(index,"emissions_kgco2e_per_unit",Number(e.target.value),steps,setSteps)} />
                                        <label>Yield (%)</label>
                                        <input type="number" min="0.01" max="100" step="any" value={step.quality_rate || 100}
                                            onChange={e => updateField(index,"quality_rate",Number(e.target.value),steps,setSteps)} />
                                      </div>
                                    )}
									

                                </td>

                                <td>

                                    <input

                                        readOnly
										
										placeholder="Auto"

                                        value={step.process ?? ""}

                                    />

                                </td>

                                <td>

                                    <input

                                        readOnly
										
										placeholder="Auto"

                                        value={step.process_category ?? ""}

                                    />

                                </td>

                                <td className="environment-cell">
                                    <select
                                        aria-label={`Environment for ${step.technology_name || `step ${index + 1}`}`}
                                        value={step.environment ?? "none"}
                                        onChange={(e) =>
                                            updateEnvironment(
                                                index,
                                                e.target.value,
                                                steps,
                                                setSteps
                                            )
                                        }
                                    >
                                        <option value="none">None</option>
                                        <option value="dry_room">Dry Room — DR-01</option>
                                    </select>
                                </td>

                                <td className="quality-cell">

                                    <input

                                        readOnly
										
										placeholder="Auto"

                                        value={

                                            step.quality_rate != null

                                                ? `${Number(step.quality_rate).toFixed(2)}%`

                                                : ""

                                        }

                                    />

                                </td>

                                <td>

                                    <div className="route-actions-cell">

                                        <button
                                            
											disabled={index === 0}
											
                                            type="button"

                                            title="Move Up"

                                            onClick={() =>

                                                moveStepUp(

                                                    index,

                                                    steps,

                                                    setSteps

                                                )

                                            }

                                        >

                                            ▲

                                        </button>

                                        <button

                                            type="button"

                                            title="Move Down"

                                            onClick={() =>

                                                moveStepDown(

                                                    index,

                                                    steps,

                                                    setSteps

                                                )

                                            }

                                        >

                                            ▼

                                        </button>

                                        <button

                                            disabled={steps.length === 1}
   
                                            type="button"

                                            title="Delete"

                                            onClick={() =>

                                                deleteStep(

                                                    index,

                                                    steps,

                                                    setSteps

                                                )

                                            }

                                        >

                                            ✕

                                        </button>

                                    </div>

                                </td>

                            </tr>

                        ))}

                    </tbody>

                </table>

            </div>

            <button

                className="add-step-btn"

                onClick={() =>

                    addStep(

                        steps,

                        setSteps

                    )

                }

            >

                + Add Step

            </button>

        </div>

    );

}



return (

<div className="route-builder">

    {/* Floating buttons */}
    <div className="builder-header-actions">

        <button
            className="reset-route-btn"
            onClick={resetRoute}
            disabled={simulationRunning || scenarioBusy || scenarioLoading}
        >
            Reset
        </button>

        <button
            className="save-route-btn"
            onClick={saveScenario}
            disabled={!canSaveScenario || Boolean(nameIssue) || scenarioBusy || scenarioLoading || simulationRunning}
        >
            💾 Save as New Scenario
        </button>

        <button
            className="run-simulation-btn"
            onClick={() => handleRunSimulation()}
            disabled={simulationRunning || scenarioBusy || scenarioLoading}
        >
            {simulationRunning ? "Running simulation…" : "▶ Run Simulation"}
        </button>

        <button type="button" disabled={simulationRunning || scenarioBusy || scenarioLoading} onClick={() => handleRunSimulation(true)}>
            {referenceScenario ? "Run current route as Reference" : "Run as Reference Scenario"}
        </button>
        {referenceScenario && <button type="button" disabled={simulationRunning || scenarioBusy || scenarioLoading} onClick={() => setReferenceScenario(null)}>Remove Reference Scenario</button>}

    </div>



    {/* Page title */}
	<div className="builder-page-title">
		<div className="builder-title-text">
			<h1>Route Builder</h1>
			<p className="builder-subtitle">
				Design, simulate and optimize your battery cell production.
			</p>
		</div>

		<div className="scenario-save-controls">
			{sourceScenarioName && <span>Working from <strong>{sourceScenarioName}</strong></span>}
			<input
				aria-label="Scenario name"
				placeholder="New scenario name"
				maxLength={100}
				value={scenarioName}
				onChange={event => setScenarioName(event.target.value)}
			/>

			<select
				aria-label="Line type"
				value={lineType}
				onChange={event => setLineType(event.target.value)}
			>
				<option value="Gigafactory">Gigafactory</option>
				<option value="Pilot Line">Pilot Line</option>
			</select>

			{(!canSaveScenario || nameIssue) && <span>{canSaveScenario ? nameIssue : "Run the current draft before saving it as a new scenario."}</span>}
		</div>
	</div>


    <RouteUncertainty options={uncertaintyOptions} onOptions={options=>{setUncertaintyOptions(options);setKpiRunPending(true);setLastRun(null);}} running={simulationRunning} simulationCase={simulationCase}
        routes={{cathode:cathodeSteps,anode:anodeSteps,assembly:assemblySteps}} equipment={equipmentOptions}
        onSelect={(branch,index,parameter)=>{setKpiRunPending(true);setLastRun(null);({cathode:setCathodeSteps,anode:setAnodeSteps,assembly:setAssemblySteps}[branch])(
            previous=>previous.map((step,i)=>i===index?{...step,uncertainty_parameter:parameter}:step));}} />
    {simulationCase && <p role="status">KPI simulation case: <strong>{simulationCase.name}</strong>{" "}
        <button type="button" disabled={simulationRunning||scenarioBusy||scenarioLoading} onClick={() => chooseKpiCase(null)}>Use current configurator values</button>
    </p>}
    {pendingKpiResult&&<p role="status"><strong>{simulationCase?simulationCase.name:"Current configurator values"}:</strong> selected for the next run. Click Run Simulation to calculate new KPI results.</p>}
    {capacityCheck&&<p role={capacityCheck.state==="mismatch"||capacityCheck.state==="skipped"||capacityCheck.state==="missing"||capacityCheck.state==="invalid"?"alert":"status"}>
        Cell capacity requested: <strong>{capacityCheck.expected??"Invalid"} kWh/cell</strong>.{capacityCheck.state!=="pending"&&<> Returned in simulation: <strong>{capacityCheck.actual??"Unavailable"} kWh/cell</strong>.</>}{" "}
        {({pending:"Waiting for a new run.",matched:"Confirmed: the cost per kWh calculation uses the returned new cell capacity.",skipped:"The backend reported this override as skipped. Check the KPI calculation mapping before relying on this case.",mismatch:"The returned cell capacity differs from the requested value. The KPI table shows the backend result, not the requested override; rerun or correct the backend mapping.",missing:"The simulation result does not contain a valid cell capacity.",invalid:"This case contains an invalid or ambiguous product cell capacity override."})[capacityCheck.state]}
    </p>}
    {isSavedScenarioReference(referenceScenario) ? <p role="status">Reference Scenario (R0): <strong>{referenceScenario.name}</strong> · Saved KPI snapshot. Freeze the scientific R0 separately in the scenario comparison below.</p> : referenceScenario && <p role="status">Reference Scenario (R0) · zero parameter variation{referenceScenario.routeKey !== referenceRouteKey && !(usesScientificUncertainty(uncertaintyOptions) && physicalReferenceKey(referenceScenario.routeKey)!==null && physicalReferenceKey(referenceScenario.routeKey)===physicalReferenceKey(referenceRouteKey)) && " · route changed since capture"}</p>}

    {/* ==========================================
        MAIN PAGE LAYOUT
    ========================================== */}

<div className="route-layout">

    {/* LEFT COLUMN */}
    <div className="route-left">

        <div className="selection-panel">

            {/* ---------- Plant ---------- */}

            <div className="route-card selection-card">

                <h2 className="route-title">Plant</h2>

                <select
                    value={selectedPlant}
                    onChange={(e) => setSelectedPlant(e.target.value)}
                >
                    <option value="">Select Plant</option>

                    {plantOptions.map((plant) => (
                        <option key={plant.id} value={plant.id}>
                            {plant.code}{plant.is_sota ? ` · SOTA ${plant.sota_line_type}` : ''}
                        </option>
                    ))}

                </select>

            </div>

            {/* ---------- Product ---------- */}

            <div className="route-card selection-card">

                <h2 className="route-title">Product</h2>

                <select
                    value={selectedProduct}
                    onChange={(e) => setSelectedProduct(e.target.value)}
                >
                    <option value="">Select Product</option>

                    {productOptions.map((product) => (
                        <option key={product.id} value={product.id}>
                            {product.code}{product.is_sota ? ` · SOTA ${product.sota_line_type}` : ''}
                        </option>
                    ))}

                </select>

            </div>

        </div>
        <button type="button" className="add-step-btn" onClick={() => purchaseElectrode("cathode")}>Buy finished cathode electrode</button>
        {renderRouteTable({
            title: "Cathode Route",
            steps: cathodeSteps,
            setSteps: setCathodeSteps
        })}

        <button type="button" className="add-step-btn" onClick={() => purchaseElectrode("anode")}>Buy finished anode electrode</button>
        {renderRouteTable({
            title: "Anode Route",
            steps: anodeSteps,
            setSteps: setAnodeSteps
        })}

        {renderRouteTable({
            title: "Assembly Route",
            steps: assemblySteps,
            setSteps: setAssemblySteps
        })}

    </div>

    {/* RIGHT COLUMN */}

    <div className="route-right">

        <SimulationResultsPanel
            simulationResults={visibleSimulationResults}
        />
        <ReferenceKpiComparison reference={referenceScenario} result={visibleSimulationResults} pendingCase={pendingKpiResult} />
        <UncertaintyResults result={visibleSimulationResults?.uncertainty} referenceResult={canCompareReference(referenceScenario,visibleSimulationResults)?referenceScenario.result:null} />
        {visibleSimulationResults?.simulation_case && <details>
            <summary>{simulationResults.simulation_case.name} · {simulationResults.simulation_case.applied.length} KPI parameter changes applied</summary>
            <ul>{simulationResults.simulation_case.applied.map(change => <li key={JSON.stringify(change)}>{change.branch ? `${change.branch} · ` : ""}{change.field} = {change.value}</li>)}</ul>
            {simulationResults.simulation_case.skipped.length > 0 && <p>Fields without a KPI calculation mapping: {simulationResults.simulation_case.skipped.map(change => change.field).join(", ")}</p>}
        </details>}
        <section className="chart-card" style={{ marginTop: 16 }}>
            <RouteSectionDisclosure title="Saved Scenarios">
            {savedScenarios.length === 0 && <p>No saved scenarios yet.</p>}
            {savedScenarios.map(scenario => (
                <div key={scenario.scenario_id} style={{ padding: "10px 0", borderBottom: "1px solid #ddd" }}>
                    <strong>{scenario.scenario_name}</strong> · {scenario.line_type}
                    {scenario.is_soa && <strong> · SOTA</strong>}
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
                        <button type="button" disabled={simulationRunning || scenarioBusy || scenarioLoading} onClick={() => loadScenario(scenario.scenario_id)}>Load</button>
                        <button type="button" disabled={simulationRunning || scenarioBusy || scenarioLoading || (isSavedScenarioReference(referenceScenario) && referenceScenario.scenarioId === String(scenario.scenario_id) && !!referenceScenario.routeSnapshot)} onClick={() => loadSavedReference(scenario.scenario_id)}>{isSavedScenarioReference(referenceScenario) && referenceScenario.scenarioId === String(scenario.scenario_id) ? (referenceScenario.routeSnapshot ? "Reference (R0) selected" : "Reload Reference (R0)") : "Load as Reference (R0)"}</button>
                        {user.role === 'admin' && <button type="button" onClick={() => toggleSoa(scenario)}>
                            {scenario.is_soa ? "Remove SOTA" : "Publish as SOTA"}
                        </button>}
                        {scenario.can_delete && <button type="button" onClick={() => deleteScenario(scenario.scenario_id)}>Delete</button>}
                    </div>
                </div>
            ))}
            <h3>Compare two saved scenarios</h3>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <select aria-label="First scenario" value={compareA} onChange={e => setCompareA(e.target.value)}>
                    <option value="">First scenario</option>
                    {savedScenarios.map(s => <option key={s.scenario_id} value={s.scenario_id}>{s.scenario_name}</option>)}
                </select>
                <select aria-label="Second scenario" value={compareB} onChange={e => setCompareB(e.target.value)}>
                    <option value="">Second scenario</option>
                    {savedScenarios.map(s => <option key={s.scenario_id} value={s.scenario_id}>{s.scenario_name}</option>)}
                </select>
                <button type="button" onClick={compareScenarios}>Compare</button>
            </div>
             {comparison && (
                 <div className="scenario-total-charts" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 16, marginTop: 18 }}>
                     {totalComparisonMetrics.map(metric => (
                         <div key={metric.key} className="chart-card" style={{ minWidth: 0 }}>
                             <h4>{metric.title}</h4>
                             <ResponsiveContainer width="100%" height={260}>
                                 <BarChart data={metric.data} margin={{ top: 12, right: 12, left: 8, bottom: 42 }}>
                                     <CartesianGrid strokeDasharray="3 3" />
                                     <XAxis dataKey="name" interval={0} angle={-25} textAnchor="end" height={60} />
                                     <YAxis width={75} tickFormatter={value => Number(value).toLocaleString(undefined, { notation: "compact", maximumFractionDigits: 1 })} />
                                     <Tooltip formatter={value => [Number(value).toLocaleString(undefined, { maximumFractionDigits: 2 }), metric.title]} />
                                     <Bar dataKey="value" name={metric.title} fill="#1f4b8f" maxBarSize={85} />
                                 </BarChart>
                             </ResponsiveContainer>
                         </div>
                     ))}
                 </div>
             )}
            {comparison && <div className="results-table-wrapper" style={{ marginTop: 12 }}>
                <table className="results-table">
                    <thead><tr><th>Metric</th>{comparison.map(s => <th key={s.scenario_id}>{s.scenario_name}</th>)}</tr></thead>
                    <tbody>
                        {[
                            ["Throughput (cells/day)", "throughput"],
                            ["Total cost", "total_cost"],
                            ["Total energy", "total_energy"],
                            ["Total carbon", "total_carbon"],
                        ].map(([label, key]) => <tr key={key}><td>{label}</td>
                            {comparison.map(s => <td key={s.scenario_id}>{Number(s[key] ?? 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}</td>)}
                        </tr>)}
                        <tr><td>Machines</td>{comparison.map(s => <td key={s.scenario_id}>{s.result_json?.overall?.machines ?? "—"}</td>)}</tr>
                        <tr><td>Operators</td>{comparison.map(s => <td key={s.scenario_id}>{s.result_json?.overall?.operators ?? "—"}</td>)}</tr>
                    </tbody>
                </table>
            </div>}

            </RouteSectionDisclosure>
        </section>

    </div>

</div>

{/* Full-width matrix, below the two-column route layout */}
<InterdependencyMatrix
    key={`${activeRouteId}:${matrixRefreshKey}`}
    steps={interdependencySteps}
    productionRecord={selectedProductionRecord}
    productRecord={selectedProductRecord}
    storage={storage}
    routeId={activeRouteId}
    initialRelationships={loadedMatrixSnapshot?.routeId === activeRouteId
        ? loadedMatrixSnapshot.relationships : undefined}
    isLoaded
    onRelationshipsChange={setMatrixRelationships}
    onUseSimulationCase={chooseKpiCase}
    referenceId={simulationReference?.id}
    savedKpiReferenceName={isSavedScenarioReference(referenceScenario) ? referenceScenario.name : null}
    analysedScenarioName={sourceScenarioName}
    studySnapshotKey={studySnapshotKey}
    onScientificSnapshotChange={setScientificSnapshot}
    onScenarioStudyCapture={scenarioStudy.active ? scenarioStudy.capture : null}
    jointContextKey={jointContextKey}
    onLatestJointResult={scenarioStudy.setLatestJointResult}
/>
<ScenarioInfluenceStudy controller={scenarioStudy} reference={referenceScenario} />
<KpiInfluenceStudy key={kpiReferenceKey(referenceScenario)} reference={referenceScenario} result={visibleSimulationResults} scenarioName={sourceScenarioName} busy={pendingKpiResult || simulationRunning || scenarioBusy || scenarioLoading} />

</div>

);

}
