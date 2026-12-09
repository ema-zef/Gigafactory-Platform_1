"""Offline scenario relationship tests using an in-memory JSONB boundary."""
import json
import os
import unittest
from contextlib import contextmanager
from types import SimpleNamespace
from unittest.mock import patch

from pydantic import ValidationError

# The route imports the database module. Its fallback engine is local and the
# route engine and simulation are both replaced before calling either handler.
with patch.dict(os.environ, {"DATABASE_URL": "sqlite://"}):
    from routes import scenario_routes


RELATIONSHIPS = [
    {"source": '["equipment","Mixing_Speed"]', "target": "Temperature", "direction": "increase"},
    {"source": "Temperature", "target": '["equipment","Mixing_Speed"]', "direction": "decrease"},
]
SIMULATION_RESULT = {
    "overall": {
        "costs": {"total": 1},
        "energy": {"total": 2},
        "carbon": {"total": 3},
    },
    "capacity": {"required_good_cells_day": 4},
}


class ScenarioStore:
    def __init__(self, test):
        self.test = test
        self.scenarios = {}

    @contextmanager
    def begin(self):
        yield self

    @contextmanager
    def connect(self):
        yield self

    def execute(self, statement, params):
        sql = " ".join(str(statement).split())
        if sql.startswith("INSERT INTO public.scenario("):
            self.test.assertIn("interdependency_relationships", sql)
            self.test.assertIn("CAST(:relationships AS jsonb)", sql)
            scenario_id = len(self.scenarios) + 1
            self.scenarios[scenario_id] = {
                "scenario_id": scenario_id,
                "scenario_name": params["name"],
                "owner_id": params["owner"],
                "is_soa": False,
                "route_json": json.loads(params["route"]),
                "interdependency_relationships": json.loads(params["relationships"]),
            }
            return SimpleNamespace(scalar_one=lambda: scenario_id)
        if sql.startswith("INSERT INTO public.scenario_equipment("):
            self.test.assertIn(params["scenario"], self.scenarios)
            return None
        if sql.startswith("INSERT INTO public.scenario_result("):
            self.test.assertIn(params["id"], self.scenarios)
            self.scenarios[params["id"]]["result_json"] = json.loads(params["result"])
            return None
        if sql.startswith("SELECT s.scenario_id,"):
            self.test.assertIn("s.interdependency_relationships", sql)
            self.test.assertIn("s.scenario_id=:id", sql)
            self.test.assertIn("s.owner_id=:owner", sql)
            stored = self.scenarios.get(params["id"])
            row = None
            if stored and stored["owner_id"] == params["owner"]:
                row = SimpleNamespace(_mapping=stored, **stored)
            return SimpleNamespace(first=lambda: row)
        self.test.fail(f"Unexpected database statement: {sql}")


class ScenarioInterdependencyTests(unittest.TestCase):
    def test_saving_an_edited_route_creates_a_separate_snapshot(self):
        user = scenario_routes.User(id="owner", username="offline", role="user")
        store = ScenarioStore(self)
        new_result = {**SIMULATION_RESULT, "capacity": {"required_good_cells_day": 8}}
        with (
            patch.object(scenario_routes, "engine", store),
            patch.object(scenario_routes, "run", side_effect=[SIMULATION_RESULT, new_result]) as run,
        ):
            original = self.payload()
            original_id = scenario_routes.save_scenario(original, user)["scenario_id"]
            edited = original.configuration.model_copy(update={"plant_code": "Updated plant"})
            fork = original.model_copy(update={"scenario_name": "Updated route", "configuration": edited})
            new_id = scenario_routes.save_scenario(fork, user)["scenario_id"]
            self.assertNotEqual(original_id, new_id)
            self.assertEqual(run.call_args.args[0].plant_code, "Updated plant")
            original_snapshot = scenario_routes.get_scenario(original_id, user)
            edited_snapshot = scenario_routes.get_scenario(new_id, user)
            self.assertEqual(original_snapshot["route_json"]["plant_code"], "P")
            self.assertEqual(original_snapshot["result_json"], SIMULATION_RESULT)
            self.assertEqual(edited_snapshot["scenario_name"], "Updated route")
            self.assertEqual(edited_snapshot["result_json"], new_result)

    def payload(self, **fields):
        return scenario_routes.SaveScenario(
            scenario_name="Offline scenario",
            line_type="Gigafactory",
            configuration={
                "plant_code": "P", "product_code": "C", "plant_id": 1, "product_id": 2,
            },
            **fields,
        )

    def test_save_reload_preserves_relationships_and_default_empty_list(self):
        user = scenario_routes.User(id="owner", username="offline", role="user")
        store = ScenarioStore(self)
        with (
            patch.object(scenario_routes, "engine", store),
            patch.object(scenario_routes, "run", return_value=SIMULATION_RESULT),
        ):
            for fields, expected in [
                ({"interdependency_relationships": RELATIONSHIPS}, RELATIONSHIPS),
                ({}, []),
            ]:
                with self.subTest(fields=fields):
                    saved = scenario_routes.save_scenario(self.payload(**fields), user)
                    loaded = scenario_routes.get_scenario(saved["scenario_id"], user)
                    self.assertEqual(loaded["interdependency_relationships"], expected)
            reloaded = scenario_routes.get_scenario(1, user)
            self.assertEqual(reloaded["interdependency_relationships"], RELATIONSHIPS)

    def test_identifiers_are_trimmed(self):
        relationship = self.payload(interdependency_relationships=[
            {"source": " A ", "target": " B ", "direction": "increase"},
        ]).interdependency_relationships[0]
        self.assertEqual((relationship.source, relationship.target), ("A", "B"))

    def test_rejects_invalid_relationships(self):
        cases = [
            ([{"source": "A", "target": "B", "direction": "both"}], "direction"),
            ([{"source": " ", "target": "B", "direction": "increase"}], "source"),
            ([{"source": "A", "target": "", "direction": "increase"}], "target"),
            ([{"source": "A", "target": " A ", "direction": "increase"}], "reference itself"),
            ([
                {"source": "A", "target": "B", "direction": "increase"},
                {"source": " A ", "target": "B", "direction": "decrease"},
            ], "Duplicate interdependency"),
        ]
        for relationships, message in cases:
            with self.subTest(relationships=relationships):
                with self.assertRaisesRegex(ValidationError, message):
                    self.payload(interdependency_relationships=relationships)

    def test_weighted_occurrence_groups_validate_and_round_trip(self):
        user = scenario_routes.User(id="owner", username="offline", role="user")
        store = ScenarioStore(self)
        target1 = '["equipment_occurrence","cathode","step-a","Mixing_Speed"]'
        target2 = '["equipment_occurrence","cathode","step-b","Mixing_Speed"]'
        weighted = [
            {"source": "A", "target": target1, "direction": "increase", "weight": .8, "weight_uncertainty": 20, "sensitivity_category": "weak"},
            {"source": "B", "target": target1, "direction": "decrease", "weight": .2},
            {"source": "A", "target": target2, "direction": "decrease", "weight": .3, "sensitivity_category": "strong"},
            {"source": "B", "target": target2, "direction": "increase", "weight": .7},
        ]
        payload = scenario_routes.SaveScenario(
            scenario_name="Weighted", line_type="Gigafactory",
            configuration={"plant_code": "P", "product_code": "C", "plant_id": 1, "product_id": 2,
                           "cathode_route": [{"id": "ui-a", "matrix_occurrence_id": "step-a", "technology_id": 1}]},
            interdependency_relationships=weighted,
        )
        with patch.object(scenario_routes, "engine", store), patch.object(scenario_routes, "run", return_value=SIMULATION_RESULT):
            saved = scenario_routes.save_scenario(payload, user)
            loaded = scenario_routes.get_scenario(saved["scenario_id"], user)
        self.assertEqual(loaded["interdependency_relationships"], weighted)
        self.assertEqual(loaded["route_json"]["cathode_route"][0]["matrix_occurrence_id"], "step-a")
        self.assertTrue(scenario_routes.scenario_capabilities(user)["occurrence_contribution_weights"])
        self.assertTrue(scenario_routes.scenario_capabilities(user)["contribution_weight_uncertainty"])
        self.assertTrue(scenario_routes.scenario_capabilities(user)["relationship_sensitivity_categories"])

    def test_sensitivity_category_validation(self):
        for value in ["weak", "moderate", "strong"]:
            payload = self.payload(interdependency_relationships=[{"source": "A", "target": "B", "direction": "increase", "weight": 1, "sensitivity_category": value}])
            self.assertEqual(payload.interdependency_relationships[0].sensitivity_category, value)
        for value in ["unknown", "Weak", 0.5, True]:
            with self.subTest(value=value), self.assertRaises(ValidationError):
                self.payload(interdependency_relationships=[{"source": "A", "target": "B", "direction": "increase", "weight": 1, "sensitivity_category": value}])
        with self.assertRaisesRegex(ValidationError, "requires a nominal"):
            self.payload(interdependency_relationships=[{"source": "A", "target": "B", "direction": "increase", "sensitivity_category": "strong"}])

    def test_invalid_weight_uncertainty(self):
        for value in [-1, 100, 1.5, True]:
            with self.subTest(value=value), self.assertRaises(ValidationError):
                self.payload(interdependency_relationships=[{"source": "A", "target": "B", "direction": "increase", "weight": 1, "weight_uncertainty": value}])
        with self.assertRaisesRegex(ValidationError, "requires a nominal"):
            self.payload(interdependency_relationships=[{"source": "A", "target": "B", "direction": "increase", "weight_uncertainty": 10}])

    def test_rejects_incomplete_or_invalid_weight_groups(self):
        def edge(source, weight=None):
            return {"source": source, "target": "T", "direction": "increase", **({"weight": weight} if weight is not None else {})}
        cases = [([edge("A", .9)], "total 1.00"), ([edge("A", .5), edge("B")], "total 1.00"),
                 ([edge("A", .15)], "multiple of"), ([edge("A", 0)], "greater than or equal"),
                 ([edge(str(i), .1 if i else .5) for i in range(6)], "at most five"),
                 ([edge('["equipment_occurrence", "anode", "a", "Mixing_Speed"]')], "total 1.00"),
                 ([edge("A", True)], "valid number")]
        for relationships, message in cases:
            with self.subTest(relationships=relationships), self.assertRaisesRegex(ValidationError, message):
                self.payload(interdependency_relationships=relationships)

    def test_unweighted_legacy_groups_coexist_with_current_weighted_occurrences(self):
        legacy_target = '["equipment","Coating_Drying_Deposition_Rate"]'
        modern_target = '["equipment_occurrence","cathode","step-a","Coating_Drying_Deposition_Rate"]'
        old = [{"source": f"old-{i}", "target": legacy_target, "direction": "increase"} for i in range(8)]
        modern = {"source": "current", "target": modern_target, "direction": "increase", "weight": 1, "sensitivity_category": "strong"}
        payload = self.payload(interdependency_relationships=[*old, modern])
        self.assertEqual(len(payload.interdependency_relationships), 9)
        self.assertTrue(all(edge.weight is None for edge in payload.interdependency_relationships[:8]))
        self.assertEqual(payload.interdependency_relationships[-1].weight, 1)

    def test_weight_groups_use_canonical_tuple_identity(self):
        first = {"source": "A", "target": '["equipment_occurrence", "cathode", "step-a", "Mixing_Speed"]', "direction": "increase", "weight": .8}
        second = {"source": "B", "target": '["equipment_occurrence","cathode","step-a","Mixing_Speed"]', "direction": "decrease", "weight": .2}
        payload = self.payload(interdependency_relationships=[first, second])
        self.assertEqual(payload.interdependency_relationships[0].target, payload.interdependency_relationships[1].target)
        with self.assertRaisesRegex(ValidationError, "total 1.00"):
            self.payload(interdependency_relationships=[first, {**second, "weight": .9}])


if __name__ == "__main__":
    unittest.main()
