"""Validate DATA-3 ingredient seed without third-party packages."""

import argparse
import csv
import json
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_CSV = ROOT / "supabase/seed-data/ingredients.csv"
DEFAULT_RECIPE_NAMES = ROOT / "supabase/seed-data/recipe-ingredient-names.json"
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


def validate(csv_path: Path, recipe_names_path: Path | None) -> list[str]:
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
    print(f"사전 {len(rows)}개, 기본 양념 {sum(r['is_basic_seasoning'] == 'true' for r in rows)}개")
    return errors


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--csv", type=Path, default=DEFAULT_CSV)
    parser.add_argument("--recipe-names", type=Path, default=DEFAULT_RECIPE_NAMES)
    args = parser.parse_args()
    if not args.recipe_names.is_file():
        parser.error(f"DATA-2 재료 목록이 없습니다: {args.recipe_names} (--recipe-names로 지정)")
    issues = validate(args.csv, args.recipe_names)
    for issue in issues:
        print(f"오류: {issue}")
    raise SystemExit(bool(issues))
