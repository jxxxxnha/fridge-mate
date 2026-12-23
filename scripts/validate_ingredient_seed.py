"""Validate DATA-3 ingredient seed without third-party packages."""

import argparse
import csv
import json
import sys
from collections import Counter
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_CSV = ROOT / "supabase/seed-data/ingredients.csv"
DEFAULT_RECIPE_NAMES = ROOT / "supabase/seed-data/recipe-ingredient-names.json"
DEFAULT_ALL_RECIPES = ROOT / "supabase/seed-data/all-recipe-ingredients.json"
DEFAULT_RECIPE_MAP = ROOT / "supabase/seed-data/recipe-ingredient-map.csv"
COLUMNS = [
    "name", "category", "default_unit", "storage_type",
    "shelf_life_fridge_days", "shelf_life_freezer_days",
    "shelf_life_room_days", "shelf_life_source", "is_basic_seasoning", "is_always_available",
]
CATEGORIES = {
    "vegetable", "fruit", "meat", "seafood", "egg_dairy", "tofu_bean",
    "grain_noodle", "sauce", "processed", "beverage", "etc",
}
STORAGES = {"fridge", "freezer", "room"}


def validate(csv_path: Path, recipe_names_path: Path | None,
             all_recipes_path: Path | None = None,
             recipe_map_path: Path | None = None,
             missing_report_path: Path | None = None) -> list[str]:
    errors = []
    with csv_path.open(encoding="utf-8-sig", newline="") as file:
        reader = csv.DictReader(file)
        if reader.fieldnames != COLUMNS:
            return [f"CSV 열이 예상과 다릅니다: {reader.fieldnames}"]
        rows = list(reader)

    names = set()
    for line, row in enumerate(rows, start=2):
        name = row["name"]
        if not name or name != name.strip() or name in names:
            errors.append(f"{line}행: 이름이 비었거나 중복되었거나 앞뒤에 공백이 있습니다: {name!r}")
        names.add(name)
        if row["category"] not in CATEGORIES:
            errors.append(f"{line}행: 잘못된 분류: {row['category']!r}")
        if row["default_unit"] not in {"개", "g", "ml"}:
            errors.append(f"{line}행: 잘못된 기본 단위: {row['default_unit']!r}")
        storage = row["storage_type"]
        if storage not in STORAGES:
            errors.append(f"{line}행: 잘못된 보관 위치: {storage!r}")
        for location in STORAGES:
            value = row[f"shelf_life_{location}_days"]
            # 무기한 보관 품목(물, 소금)은 권장 위치 값을 비워 "기한 없음"으로 둔다. 출처에 "무기한"을 적어야 한다.
            if location == storage and not value and "무기한" not in row["shelf_life_source"]:
                errors.append(f"{line}행: 권장 위치의 기본 소비기한이 없습니다 (무기한 품목이면 출처에 '무기한'을 적는다)")
            if value and (not value.isdecimal() or int(value) < 1):
                errors.append(f"{line}행: 소비기한은 양의 정수여야 합니다: {value!r}")
        if not row["shelf_life_source"].strip():
            errors.append(f"{line}행: 소비기한 출처가 없습니다")
        if row["is_basic_seasoning"] not in {"true", "false"}:
            errors.append(f"{line}행: 기본 양념 값이 true/false가 아닙니다")
        if row["is_always_available"] not in {"true", "false"}:
            errors.append(f"{line}행: 항상 있는 재료 값이 true/false가 아닙니다")
        if (row["is_always_available"] == "true") != (name == "물"):
            errors.append(f"{line}행: 물만 항상 있는 재료여야 합니다")

    if recipe_names_path is not None:
        recipe_names = json.loads(recipe_names_path.read_text(encoding="utf-8"))
        if not isinstance(recipe_names, list) or not all(isinstance(n, str) for n in recipe_names):
            errors.append("레시피 이름 파일은 문자열 배열이어야 합니다")
        else:
            missing = sorted(set(recipe_names) - names)
            if missing:
                errors.append(f"레시피 재료 누락: {', '.join(missing)}")
            print(f"레시피 재료 {len(set(recipe_names))}개 대조, 누락 {len(missing)}개")
    recipe_map = {}
    if recipe_map_path is not None:
        with recipe_map_path.open(encoding="utf-8-sig", newline="") as file:
            reader = csv.DictReader(file)
            if reader.fieldnames != ["recipe_name", "ingredient_name"]:
                errors.append("레시피 이름 연결 파일의 열이 예상과 다릅니다")
            else:
                for line, row in enumerate(reader, start=2):
                    source, target = row["recipe_name"], row["ingredient_name"]
                    if not source or source in recipe_map or source in names:
                        errors.append(f"연결 파일 {line}행: 원본 이름이 비었거나 중복되었거나 이미 사전에 있습니다")
                    if target not in names:
                        errors.append(f"연결 파일 {line}행: 대상 재료가 사전에 없습니다: {target}")
                    recipe_map[source] = target
    if all_recipes_path is not None:
        recipes = json.loads(all_recipes_path.read_text(encoding="utf-8"))
        required = [item for recipe in recipes for item in recipe["ingredients"]
                    if not item["is_optional"]]
        exact = sum(item["ingredient_name"] in names for item in required)
        mapped = sum(item["ingredient_name"] in recipe_map for item in required)
        linked = exact + mapped
        missing_counts = Counter(item["ingredient_name"] for item in required
                                 if item["ingredient_name"] not in names
                                 and item["ingredient_name"] not in recipe_map)
        if missing_report_path is not None:
            examples = {}
            for recipe in recipes:
                for item in recipe["ingredients"]:
                    if item["ingredient_name"] in missing_counts and not item["is_optional"]:
                        examples.setdefault(item["ingredient_name"],
                                            (recipe["source_id"], item["raw_text"]))
            with missing_report_path.open("w", encoding="utf-8", newline="") as file:
                writer = csv.writer(file, lineterminator="\n")
                writer.writerow(["recipe_name", "required_count", "example_source_id", "example_raw_text"])
                writer.writerows((name, count, *examples[name])
                                 for name, count in missing_counts.most_common())
        if required:
            print(f"전체 레시피 주재료 {linked}/{len(required)}건 연결 "
                  f"({linked / len(required):.1%}; 이름 일치 {exact}, 표기 연결 {mapped}), "
                  f"미연결 이름 {len(missing_counts)}개")
            print("미연결 상위 20개: " + ", ".join(
                f"{name}({count})" for name, count in missing_counts.most_common(20)))
        else:
            errors.append("전체 레시피 주재료가 없습니다")
    print(f"사전 {len(rows)}개, 기본 양념 {sum(r['is_basic_seasoning'] == 'true' for r in rows)}개")
    return errors


if __name__ == "__main__":
    # Windows redirects stdout using the locale encoding (often cp949).
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--csv", type=Path, default=DEFAULT_CSV)
    parser.add_argument("--recipe-names", type=Path, default=DEFAULT_RECIPE_NAMES)
    parser.add_argument("--all-recipes", type=Path,
                        default=DEFAULT_ALL_RECIPES if DEFAULT_ALL_RECIPES.is_file() else None)
    parser.add_argument("--recipe-map", type=Path, default=DEFAULT_RECIPE_MAP)
    parser.add_argument("--missing-report", type=Path,
                        help="미연결 주재료 이름과 빈도를 CSV로 저장")
    args = parser.parse_args()
    if not args.recipe_names.is_file():
        parser.error(f"DATA-2 재료 목록이 없습니다: {args.recipe_names} (--recipe-names로 지정)")
    if args.all_recipes is not None and not args.all_recipes.is_file():
        parser.error(f"전체 레시피 파일이 없습니다: {args.all_recipes}")
    if args.missing_report is not None and args.all_recipes is None:
        parser.error("--missing-report에는 전체 레시피 파일이 필요합니다")
    issues = validate(args.csv, args.recipe_names, args.all_recipes,
                      args.recipe_map, args.missing_report)
    for issue in issues:
        print(f"오류: {issue}")
    raise SystemExit(bool(issues))
