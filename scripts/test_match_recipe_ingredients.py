"""Regression checks for completed `new` decisions after dictionary updates."""

import csv
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import match_recipe_ingredients as matcher
from build_seed import literal


class CompletedNewDecisionTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.path = Path(self.folder.name) / "decisions.csv"
        self.path.write_text(
            "recipe_name,decision,ingredient_name,decision_source\n"
            "흰앙금,new,흰앙금,human\n"
            "단팥소,new,팥앙금,human\n",
            encoding="utf-8",
        )
        self.patch = patch.object(matcher, "DECISIONS", self.path)
        self.patch.start()
        self.addCleanup(self.patch.stop)

    def test_added_names_are_accepted_and_preserved_on_rewrite(self):
        decisions = matcher.load_decisions(["단팥소"], {"흰앙금", "팥앙금"}, {})
        matcher.write_decisions(["단팥소"], decisions)
        self.assertEqual(
            matcher.load_decisions(["단팥소"], {"흰앙금", "팥앙금"}, {}),
            decisions,
        )
        self.assertIn("흰앙금,new,흰앙금,human", self.path.read_text(encoding="utf-8"))

    def test_completed_mapping_to_new_name_is_accepted(self):
        decisions = matcher.load_decisions([], {"흰앙금", "팥앙금"}, {"단팥소": "팥앙금"})
        self.assertEqual(decisions["단팥소"]["decision"], "new")

    def test_unrelated_mapping_still_fails(self):
        with self.assertRaisesRegex(ValueError, "더 이상 미연결"):
            matcher.load_decisions([], {"흰앙금", "팥앙금"}, {"단팥소": "다른재료"})

    def test_other_resolved_decisions_still_fail(self):
        self.path.write_text(
            "recipe_name,decision,ingredient_name,decision_source\n"
            "흰앙금,connect,흰앙금,human\n",
            encoding="utf-8",
        )
        with self.assertRaisesRegex(ValueError, "더 이상 미연결"):
            matcher.load_decisions([], {"흰앙금"}, {})

    def test_completed_connect_matching_alias_or_map_is_preserved(self):
        self.path.write_text(
            "recipe_name,decision,ingredient_name,decision_source\n"
            "국간장,connect,간장,human\n",
            encoding="utf-8",
        )
        decisions = matcher.load_decisions([], {"간장"}, {"국간장": "간장"})
        self.assertEqual(decisions["국간장"]["decision"], "connect")
        with self.assertRaisesRegex(ValueError, "더 이상 미연결"):
            matcher.load_decisions([], {"간장", "된장"}, {"국간장": "된장"})


class ReviewedUnmatchedSeedTests(unittest.TestCase):
    def test_reviewed_non_substitutes_have_no_ingredient_id(self):
        root = Path(__file__).resolve().parents[1]
        data = root / "supabase" / "seed-data"
        with (data / "recipe-ingredient-embedding-decisions.csv").open(encoding="utf-8-sig", newline="") as source:
            decisions = {row["recipe_name"]: row for row in csv.DictReader(source)}
        for name in ("땅콩기름", "미더덕", "해선장", "라면스프"):
            self.assertEqual(decisions[name]["decision"], "unmatched")
            self.assertEqual(decisions[name]["ingredient_name"], "")

        unmatched = {name for name, row in decisions.items() if row["decision"] == "unmatched"}
        recipes = json.loads((data / "all-recipe-ingredients.json").read_text(encoding="utf-8"))
        seed = (root / "supabase" / "seed.sql").read_text(encoding="utf-8")
        checked = 0
        for recipe in recipes:
            for item in recipe["ingredients"]:
                if item["ingredient_name"] not in unmatched:
                    continue
                recipe_ref = f"(select id from public.recipes where source = '식품안전나라' and source_id = {literal(recipe['source_id'])})"
                expected = f"values ({recipe_ref}, null, {literal(item['raw_text'])},"
                self.assertIn(expected, seed, f"{recipe['source_id']}: {item['ingredient_name']}")
                checked += 1
        self.assertGreater(checked, 0)

    def test_non_ingredient_rows_are_unlinked_and_not_counted(self):
        root = Path(__file__).resolve().parents[1]
        data = root / "supabase" / "seed-data"
        with (data / "recipe-ingredient-non-ingredients.csv").open(encoding="utf-8-sig", newline="") as source:
            names = [row["recipe_name"] for row in csv.DictReader(source)]
        seed = (root / "supabase" / "seed.sql").read_text(encoding="utf-8")
        for name in names:
            rows = [line for line in seed.splitlines() if line.endswith(f", {literal(name)}, true);")]
            self.assertTrue(rows, name)
            for row in rows:
                self.assertIn("), null, ", row)


if __name__ == "__main__":
    unittest.main()
