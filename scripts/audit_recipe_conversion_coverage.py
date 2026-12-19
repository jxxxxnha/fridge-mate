"""Count main-ingredient rows that need but lack a g/ml conversion in DATA-7 recipes."""

import argparse
import csv
import json
from collections import Counter
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "supabase/seed-data"
RECIPES = DATA / "all-recipe-ingredients.json"
FIXED_UNITS = {"kg", "L", "큰술", "작은술", "컵"}


def read_csv(path):
    with path.open(encoding="utf-8-sig", newline="") as handle:
        return list(csv.DictReader(handle))


def audit(recipes_path):
    ingredients = {row["name"]: row for row in read_csv(DATA / "ingredients.csv")}
    names = {row["recipe_name"]: row["ingredient_name"] for row in read_csv(DATA / "recipe-ingredient-map.csv")}
    conversions = {(row["ingredient_name"], row["unit"]) for row in read_csv(DATA / "unit_conversions.csv")}
    recipes = json.loads(recipes_path.read_text(encoding="utf-8"))

    total = 0
    needs_conversion = 0
    unconvertible = 0
    unknown_names = Counter()
    failed_units = Counter()
    for recipe in recipes:
        for item in recipe["ingredients"]:
            if item["quantity"] is None or item["unit"] is None:
                continue
            name = names.get(item["ingredient_name"], item["ingredient_name"])
            unit = item["unit"]
            if name not in ingredients:
                if unit not in {"g", "ml"}:
                    unknown_names[name] += 1
                continue  # Category is unknown, so do not guess whether it is a main ingredient.
            if ingredients[name]["category"] == "sauce":
                continue
            total += 1
            if unit in {"g", "ml"}:
                continue
            needs_conversion += 1
            if unit not in FIXED_UNITS and (name, unit) not in conversions:
                unconvertible += 1
                failed_units[unit] += 1

    print(f"전체 레시피: {len(recipes)}건")
    print(f"사전에 연결된 수량·단위 있는 주재료: {total}행")
    print(f"환산이 필요한 주재료: {needs_conversion}행")
    rate = unconvertible / needs_conversion if needs_conversion else 0
    print(f"환산 불가 주재료: {unconvertible}행 ({rate:.2%})")
    print(f"사전에 연결되지 않아 분류할 수 없는 비중량 재료: {sum(unknown_names.values())}행")
    print(f"환산 불가 단위별 행 수: {dict(sorted(failed_units.items()))}")
    return unconvertible, needs_conversion


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--recipes", type=Path, default=RECIPES)
    args = parser.parse_args()
    if not args.recipes.is_file():
        parser.error(f"DATA-7 전체 결과가 없습니다: {args.recipes} (--recipes로 지정)")
    audit(args.recipes)
