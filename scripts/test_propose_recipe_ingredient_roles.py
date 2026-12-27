import csv
import unittest
from collections import defaultdict
from pathlib import Path

from build_seed import team_roles
from propose_recipe_ingredient_roles import classify


class RecipeIngredientRoleTests(unittest.TestCase):
    def test_alternative_groups_never_repeat_the_same_ingredient(self):
        path = Path(__file__).resolve().parents[1] / "supabase/seed-data/recipe-ingredient-role-proposals.csv"
        with path.open(encoding="utf-8", newline="") as source:
            rows = list(csv.DictReader(source))
        groups = defaultdict(list)
        for row in rows:
            if row["alternative_group"]:
                groups[row["source_id"], row["alternative_group"]].append(row["ingredient_name"])
        for key, names in groups.items():
            self.assertEqual(len(names), len(set(names)), key)
        milk = [row for row in rows if row["source_id"] == "320" and row["ingredient_name"] == "우유"]
        self.assertEqual(len(milk), 2)
        self.assertTrue(all(not row["alternative_group"] for row in milk))

    def test_reviewed_alternatives_survive_in_proposals(self):
        path = Path(__file__).resolve().parents[1] / "supabase/seed-data/recipe-ingredient-role-proposals.csv"
        with path.open(encoding="utf-8", newline="") as source:
            rows = {(row["source_id"], row["ingredient_name"]): row for row in csv.DictReader(source)}
        for name in ("새송이버섯", "표고버섯"):
            self.assertEqual(rows["21", name]["alternative_group"], "mushroom")
        for name in ("생이스트", "드라이이스트"):
            self.assertEqual(rows["3187", name]["alternative_group"], "yeast")
        self.assertEqual(rows["3187", "카카오 닙스"]["proposed_role"], "support")
        self.assertEqual(rows["3187", "물"]["proposed_role"], "support")

    def test_title_ingredient_is_core_even_when_it_is_a_sauce(self):
        item = {"raw_text": "된장 2큰술", "ingredient_name": "된장", "is_optional": False}
        self.assertEqual(classify("된장찌개", item, {"된장"}, {"된장"})[0], "core")

    def test_explicit_garnish_is_support(self):
        item = {"raw_text": "고명: 버섯", "ingredient_name": "버섯", "is_optional": False}
        self.assertEqual(classify("버섯볶음", item, set(), set())[0], "support")

    def test_unclear_ingredient_is_left_for_review(self):
        item = {"raw_text": "양파 1개", "ingredient_name": "양파", "is_optional": False}
        self.assertEqual(classify("채소볶음", item, set(), set())[0], "")

    def test_non_ingredient_is_never_tagged(self):
        item = {"raw_text": "꼬치", "ingredient_name": "꼬치", "is_optional": False}
        self.assertEqual(classify("꼬치구이", item, set(), set(), {"꼬치"})[0], "")

    def test_team_recipe_roles_are_complete_or_absent(self):
        def recipe(*roles):
            return {"source_id": "x", "ingredients": [{"ingredient_role": role} if role else {} for role in roles]}
        self.assertEqual(team_roles(recipe("core", "support")), ["core", "support"])
        self.assertEqual(team_roles(recipe(None, None)), [None, None])
        for roles in (("core", None), ("support", "support"), ("core", "main")):
            with self.assertRaises(ValueError):
                team_roles(recipe(*roles))


if __name__ == "__main__":
    unittest.main()
