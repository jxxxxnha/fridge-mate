"""Propose core/support roles for recipe ingredients without guessing unclear rows.

Run from the repository root: python3 scripts/propose_recipe_ingredient_roles.py
"""

import csv
import json
import re
from collections import Counter
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "supabase" / "seed-data"
OUTPUT = DATA / "recipe-ingredient-role-proposals.csv"
REVIEWED = DATA / "recipe-ingredient-reviewed-roles.csv"


def compact(value):
    return re.sub(r"\s+", "", value)


def classify(title, item, basic_seasonings, sauce_names, non_ingredients=frozenset()):
    raw = item["raw_text"]
    name = item["ingredient_name"]

    if name in non_ingredients:
        return "", "재료가 아닌 행"
    if item["is_optional"]:
        return "support", "원문 선택 표시"
    if re.search(r"필수\s*재료|주재료", raw):
        return "core", "원문 필수/주재료 표시"
    if re.search(r"곁들임|고명|선택", raw):
        return "support", "원문 선택/곁들임 표시"
    if len(compact(name)) >= 2 and compact(name) in compact(title):
        return "core", "레시피 제목에 재료 이름 포함"
    if name in basic_seasonings:
        return "support", "기본 양념"
    if name in sauce_names or re.search(r"양념|소스", raw):
        return "support", "양념/소스 표시"
    return "", "검토 필요"


def main():
    recipes = json.loads((DATA / "all-recipes.json").read_text(encoding="utf-8"))
    reviewed = json.loads((DATA / "all-recipe-ingredients.json").read_text(encoding="utf-8"))
    titles = {str(recipe["source_id"]): recipe["title"] for recipe in recipes}
    with (DATA / "ingredients.csv").open(encoding="utf-8-sig", newline="") as source:
        ingredients = list(csv.DictReader(source))
    basic_seasonings = {row["name"] for row in ingredients if row["is_basic_seasoning"] == "true"}
    sauce_names = {row["name"] for row in ingredients if row["category"] == "sauce"}
    with (DATA / "recipe-ingredient-non-ingredients.csv").open(encoding="utf-8-sig", newline="") as source:
        non_ingredients = {row["recipe_name"] for row in csv.DictReader(source)}
    with REVIEWED.open(encoding="utf-8-sig", newline="") as source:
        checked_rows = list(csv.DictReader(source))
    reviewed_roles = {(row["source_id"], int(row["row_number"])): row for row in checked_rows}
    if len(reviewed_roles) != len(checked_rows):
        raise ValueError("duplicate reviewed recipe ingredient row")
    if any(row["draft_role"] not in ("", "core", "support") or
           (row["alternative_group"] and row["draft_role"] != "core") or
           (row["alternative_group_minimum"] and
            (not row["alternative_group"] or not row["alternative_group_minimum"].isdigit()))
           for row in checked_rows):
        raise ValueError("invalid reviewed role or alternative group")

    counts = Counter()
    with OUTPUT.open("w", encoding="utf-8", newline="") as target:
        writer = csv.writer(target, lineterminator="\n")
        writer.writerow(["source_id", "title", "row_number", "raw_text", "ingredient_name", "proposed_role", "alternative_group", "alternative_group_minimum", "reason"])
        for recipe in reviewed:
            source_id = str(recipe["source_id"])
            title = titles[source_id]
            for number, item in enumerate(recipe["ingredients"], 1):
                role, reason = classify(title, item, basic_seasonings, sauce_names, non_ingredients)
                checked = reviewed_roles.get((source_id, number))
                group = minimum = ""
                if checked:
                    if checked["raw_text"] != item["raw_text"] or checked["ingredient_name"] != item["ingredient_name"]:
                        raise ValueError(f"stale reviewed row: {source_id} {number}")
                    role, group, minimum, reason = checked["draft_role"], checked["alternative_group"], checked["alternative_group_minimum"], checked["reason"]
                writer.writerow([source_id, title, number, item["raw_text"], item["ingredient_name"], role, group, minimum, reason])
                counts[role or "review"] += 1
    print(f"Wrote {OUTPUT.relative_to(ROOT)}: {dict(counts)}")


if __name__ == "__main__":
    main()
