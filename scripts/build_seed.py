"""Build supabase/seed.sql from the reviewed seed-data files."""

import csv
import json
import argparse
from collections import Counter
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "supabase" / "seed-data"
OUTPUT = ROOT / "supabase" / "seed.sql"


def read_csv(filename, columns):
    with (DATA / filename).open(encoding="utf-8-sig", newline="") as source:
        reader = csv.DictReader(source)
        if reader.fieldnames != columns:
            raise ValueError(f"{filename}: expected columns {columns}, got {reader.fieldnames}")
        return list(reader)


def unique(rows, key, filename):
    counts = Counter(key(row) for row in rows)
    duplicates = [value for value, count in counts.items() if count > 1]
    if duplicates:
        raise ValueError(f"{filename}: duplicate keys: {duplicates}")


def literal(value):
    if value is None or value == "":
        return "null"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        return str(value)
    return "'" + str(value).replace("'", "''") + "'"


def number(value):
    if value is None or value == "":
        return "null"
    # Decimal accepts the source's numeric text without losing precision.
    from decimal import Decimal

    result = Decimal(str(value))
    if not result.is_finite():
        raise ValueError(f"non-finite number: {value}")
    return str(result)


def boolean(value):
    if value not in ("true", "false"):
        raise ValueError(f"expected true or false, got {value!r}")
    return literal(value == "true")


def ingredient_ref(name):
    # 사용자가 추가한 같은 이름의 재료(owner_id가 있는 행)는 보지 않는다.
    return f"(select id from public.ingredients where name = {literal(name)} and owner_id is null)"


def upsert(table, columns, values, conflict, where=""):
    assignments = ", ".join(f"{col} = excluded.{col}" for col in columns if col not in conflict)
    return (
        f"insert into public.{table} ({', '.join(columns)})\n"
        f"values ({', '.join(values)})\n"
        f"on conflict ({', '.join(conflict)}){where} do update set {assignments};"
    )


def team_roles(recipe):
    """팀 레시피 재료의 역할(core·support). 아직 검토하지 않은 레시피는 모두 None이다 (설계 문서 5장 ingredient_role)."""
    roles = [item.get("ingredient_role") for item in recipe["ingredients"]]
    if any(role not in (None, "core", "support") for role in roles):
        raise ValueError(f"team-recipes.json ({recipe['source_id']}): invalid ingredient_role")
    # 일부만 적으면 빠뜨린 재료가 필수로 세어진다
    if any(roles) and (None in roles or "core" not in roles):
        raise ValueError(f"team-recipes.json ({recipe['source_id']}): every ingredient needs a role and one must be core")
    return roles


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--decisions", type=Path, default=DATA / "recipe-ingredient-embedding-decisions.csv")
    args = parser.parse_args()
    ingredients = read_csv("ingredients.csv", [
        "name", "category", "default_unit", "storage_type", "shelf_life_fridge_days",
        "shelf_life_freezer_days", "shelf_life_room_days", "shelf_life_source",
        "is_basic_seasoning", "is_always_available",
    ])
    aliases = read_csv("aliases.csv", ["alias", "ingredient_name"])
    conversions = read_csv("unit_conversions.csv", ["ingredient_name", "unit", "amount", "base_unit"])
    recipes = json.loads((DATA / "all-recipes.json").read_text(encoding="utf-8"))
    team_path = DATA / "team-recipes.json"
    team_recipes = json.loads(team_path.read_text(encoding="utf-8")) if team_path.is_file() else []
    exclusions = read_csv("recipe-recommendation-exclusions.csv", ["source_id", "title", "reason"])
    reviewed = json.loads((DATA / "all-recipe-ingredients.json").read_text(encoding="utf-8"))
    role_rows = read_csv("recipe-ingredient-role-proposals.csv", [
        "source_id", "title", "row_number", "raw_text", "ingredient_name", "proposed_role", "alternative_group", "alternative_group_minimum", "reason",
    ])
    recipe_map = read_csv("recipe-ingredient-map.csv", ["recipe_name", "ingredient_name"])
    unmatched_seasonings = read_csv("recipe-ingredient-unmatched-seasonings.csv", ["recipe_name", "is_seasoning"])
    non_ingredients = read_csv("recipe-ingredient-non-ingredients.csv", ["recipe_name", "reason"])
    with args.decisions.open(encoding="utf-8-sig", newline="") as source:
        reader = csv.DictReader(source)
        if reader.fieldnames != ["recipe_name", "decision", "ingredient_name", "decision_source"]:
            raise ValueError("embedding decisions: unexpected columns")
        decisions = list(reader)
    unique(ingredients, lambda row: row["name"], "ingredients.csv")
    unique(aliases, lambda row: row["alias"], "aliases.csv")
    unique(conversions, lambda row: (row["ingredient_name"], row["unit"]), "unit_conversions.csv")
    unique(recipes, lambda row: (row["source"], row["source_id"]), "all-recipes.json")
    unique(exclusions, lambda row: row["source_id"], "recipe-recommendation-exclusions.csv")
    recipes_by_source_id = {str(row["source_id"]): row for row in recipes if row["source"] == "식품안전나라"}
    for excluded in exclusions:
        recipe = recipes_by_source_id.get(excluded["source_id"])
        if recipe is None or recipe["title"] != excluded["title"] or not excluded["reason"].strip():
            raise ValueError(f"invalid recommendation exclusion: {excluded}")
    excluded_source_ids = {row["source_id"] for row in exclusions}
    unique(reviewed, lambda row: str(row["source_id"]), "all-recipe-ingredients.json")
    unique(recipe_map, lambda row: row["recipe_name"], "recipe-ingredient-map.csv")
    unique(unmatched_seasonings, lambda row: row["recipe_name"], "recipe-ingredient-unmatched-seasonings.csv")
    unique(non_ingredients, lambda row: row["recipe_name"], "recipe-ingredient-non-ingredients.csv")
    unique(decisions, lambda row: row["recipe_name"], "embedding decisions")

    names = {row["name"] for row in ingredients}
    mapping = {row["recipe_name"]: row["ingredient_name"] for row in recipe_map}
    unmatched_names = {row["recipe_name"] for row in decisions if row["decision"] == "unmatched"}
    alias_map = {row["alias"]: row["ingredient_name"] for row in aliases}
    for row in recipe_map:
        if row["ingredient_name"] not in names:
            raise ValueError(f"recipe map target missing from dictionary: {row}")
    for row in decisions:
        if row["decision"] == "connect":
            if row["decision_source"] != "human" or row["ingredient_name"] not in names:
                raise ValueError(f"invalid confirmed decision: {row}")
            if row["recipe_name"] in mapping and mapping[row["recipe_name"]] != row["ingredient_name"]:
                raise ValueError(f"conflicting recipe connections: {row}")
            mapping[row["recipe_name"]] = row["ingredient_name"]
        elif row["decision"] not in ("pending", "new", "unmatched"):
            raise ValueError(f"invalid recipe decision: {row}")
    by_recipe_id = {str(row["source_id"]): row["ingredients"] for row in reviewed}
    if set(by_recipe_id) != {str(row["source_id"]) for row in recipes}:
        raise ValueError("recipe metadata and reviewed ingredients have different IDs")
    roles = {}
    for row in role_rows:
        key = (row["source_id"], int(row["row_number"]))
        if key in roles or row["proposed_role"] not in ("", "core", "support") or (row["alternative_group"] and row["proposed_role"] != "core"):
            raise ValueError(f"invalid recipe ingredient role: {row}")
        item = by_recipe_id.get(row["source_id"], [])
        if not 1 <= key[1] <= len(item) or item[key[1] - 1]["raw_text"] != row["raw_text"] or item[key[1] - 1]["ingredient_name"] != row["ingredient_name"]:
            raise ValueError(f"stale recipe ingredient role: {row}")
        minimum = int(row["alternative_group_minimum"]) if row["alternative_group_minimum"] else None
        if minimum is not None and (not row["alternative_group"] or minimum < 1):
            raise ValueError(f"invalid alternative group minimum: {row}")
        roles[key] = (row["proposed_role"] or None, row["alternative_group"] or None, minimum)
    if len(roles) != sum(len(items) for items in by_recipe_id.values()):
        raise ValueError("recipe ingredient roles do not cover every row")
    group_counts = Counter((source_id, group) for (source_id, _), (_, group, _) in roles.items() if group)
    if any(count < 2 for count in group_counts.values()):
        raise ValueError("alternative groups need at least two ingredient rows")
    for key, count in group_counts.items():
        minimums = {minimum or 1 for (source_id, _), (_, group, minimum) in roles.items()
                    if (source_id, group) == key}
        if len(minimums) != 1 or next(iter(minimums)) > count:
            raise ValueError(f"invalid alternative group minimum: {key}")
        group_names = [by_recipe_id[source_id][row_number - 1]["ingredient_name"]
                 for (source_id, row_number), (_, group, _) in roles.items()
                 if (source_id, group) == key]
        if len(group_names) != len(set(group_names)):
            raise ValueError(f"same ingredient cannot be alternatives: {key}")
    recipe_names = {item["ingredient_name"] for items in by_recipe_id.values() for item in items}
    if {row["recipe_name"] for row in unmatched_seasonings} - recipe_names:
        raise ValueError("seasoning classification contains names absent from reviewed ingredients")
    if any(row["is_seasoning"] != "true" for row in unmatched_seasonings):
        raise ValueError("seasoning classification accepts only reviewed true values")
    seasoning_names = {row["recipe_name"] for row in unmatched_seasonings}
    non_ingredient_names = {row["recipe_name"] for row in non_ingredients}
    if non_ingredient_names - recipe_names or any(not row["reason"].strip() for row in non_ingredients):
        raise ValueError("non-ingredient list needs names in reviewed ingredients and a reason")
    if non_ingredient_names & seasoning_names:
        raise ValueError("a name cannot be both a seasoning and a non-ingredient")
    # 제목이나 조리 도구도 추천 계산에서 빠져야 해서 양념과 같은 칸에 표시한다.
    uncounted_names = seasoning_names | non_ingredient_names
    if set(mapping) - recipe_names:
        raise ValueError("recipe map contains names absent from reviewed ingredients")
    if {row["recipe_name"] for row in decisions} - recipe_names:
        raise ValueError("embedding decisions contain names absent from reviewed ingredients")
    for recipe in recipes:
        recipe["ingredients"] = by_recipe_id[str(recipe["source_id"])]
    unique(recipes + team_recipes, lambda row: (row["source"], str(row["source_id"])), "combined recipes")
    if team_recipes:
        import sns_import

        sns_dictionary = sns_import.load_dictionary()
    for recipe in team_recipes:
        if recipe.get("source") != "team" or not str(recipe.get("source_id", "")).strip():
            raise ValueError(f"team-recipes.json: invalid source/source_id: {recipe.get('title')}")
        if not recipe.get("title") or not isinstance(recipe.get("steps"), list) or not recipe["steps"]:
            raise ValueError(f"team-recipes.json: missing title or steps: {recipe}")
        if not recipe.get("ingredients"):
            raise ValueError(f"team-recipes.json: empty ingredients: {recipe['source_id']}")
        for item in recipe["ingredients"]:
            if item.get("ingredient_name") not in names:
                raise ValueError(
                    f"team-recipes.json ({recipe['source_id']}): unknown ingredient_name {item.get('ingredient_name')!r}"
                )
        team_roles(recipe)
        # SNS 레시피는 단위를 비교할 수 없어도 참고로만 알리지만, 팀 레시피는 직접 쓴 것이라 고칠 수 있어서 막는다
        _, issues, notes = sns_import.check_items(recipe["ingredients"], sns_dictionary)
        if issues or notes:
            raise ValueError(
                f"team-recipes.json ({recipe['source_id']}): unit validation failed: {'; '.join(issues + notes)}"
            )
    all_recipes = recipes + team_recipes
    normalized_names = {"".join(name.split()).casefold(): name for name in names}
    for row in aliases:
        alias = row["alias"]
        if not alias or alias != alias.strip() or not row["ingredient_name"].strip():
            raise ValueError(f"aliases.csv: blank or padded alias: {row}")
        if "".join(alias.split()).casefold() in normalized_names:
            raise ValueError(f"aliases.csv: alias conflicts with an ingredient name: {alias}")
    normalized_aliases = Counter("".join(row["alias"].split()).casefold() for row in aliases)
    ambiguous = sorted(alias for alias, count in normalized_aliases.items() if count > 1)
    if ambiguous:
        raise ValueError(f"aliases.csv: ambiguous normalized aliases: {ambiguous}")
    normalized_alias_map = {"".join(alias.split()).casefold(): target for alias, target in alias_map.items()}

    def standard_name(name):
        # A reviewed non-match must not silently reconnect through an alias added later.
        if name in unmatched_names:
            return None
        if name in mapping:
            return mapping[name]
        if name in alias_map or name in names:
            return alias_map.get(name, name)
        # 공식 이름도 별명처럼 띄어쓰기와 영문 대소문자를 무시한다. 추가한 재료를 옮기는 SQL과 기준이 같아야 연결이 남는다
        key = "".join(name.split()).casefold()
        return normalized_alias_map.get(key, normalized_names.get(key, name))

    for filename, rows in (("aliases.csv", aliases), ("unit_conversions.csv", conversions)):
        missing = sorted({row["ingredient_name"] for row in rows} - names)
        if missing:
            raise ValueError(f"{filename}: missing ingredient names: {missing}")
    missing_recipe_names = Counter(
        item["ingredient_name"] for recipe in all_recipes for item in recipe["ingredients"]
        if standard_name(item["ingredient_name"]) not in names
    )

    sql = ["-- Generated by python3 scripts/build_seed.py. Edit supabase/seed-data instead.", "begin;"]
    for row in ingredients:
        columns = list(row)
        values = [
            number(row[col]) if col.startswith("shelf_life_") and col.endswith("_days")
            else boolean(row[col]) if col in ("is_basic_seasoning", "is_always_available")
            else literal(row[col])
            for col in columns
        ]
        sql.append(upsert("ingredients", columns, values, ["name"], " where owner_id is null"))

    for row in aliases:
        sql.append(upsert("ingredient_aliases", ["alias", "ingredient_id"], [
            literal(row["alias"]), ingredient_ref(row["ingredient_name"]),
        ], ["alias"]))

    for row in conversions:
        sql.append(upsert("ingredient_unit_conversions", ["ingredient_id", "unit", "amount", "base_unit"], [
            ingredient_ref(row["ingredient_name"]), literal(row["unit"]),
            number(row["amount"]), literal(row["base_unit"]),
        ], ["ingredient_id", "unit"]))

    recipe_columns = ["title", "description", "steps", "recipe_type", "cook_method", "servings",
                      "cook_time_min", "image_url", "source", "source_id", "is_recommendable"]
    for recipe in all_recipes:
        values = [
            literal(json.dumps(recipe[col], ensure_ascii=False)) + "::jsonb" if col == "steps"
            else number(recipe[col]) if col in ("servings", "cook_time_min")
            else literal(not (recipe["source"] == "식품안전나라" and str(recipe["source_id"]) in excluded_source_ids)) if col == "is_recommendable"
            else literal(recipe[col])
            for col in recipe_columns
        ]
        sql.append(upsert("recipes", recipe_columns, values, ["source", "source_id"]))

    for recipe in all_recipes:
        recipe_ref = f"(select id from public.recipes where source = {literal(recipe['source'])} and source_id = {literal(recipe['source_id'])})"
        sql.append(f"delete from public.recipe_ingredients where recipe_id = {recipe_ref};")
        team_role_list = team_roles(recipe) if recipe["source"] == "team" else None
        for row_number, item in enumerate(recipe["ingredients"], 1):
            role, group, group_minimum = (
                (team_role_list[row_number - 1], None, None) if team_role_list
                else roles[(str(recipe["source_id"]), row_number)]
            )
            item_standard_name = standard_name(item["ingredient_name"])
            item_ref = ingredient_ref(item_standard_name) if item_standard_name in names else "null"
            if item_ref != "null" and item["ingredient_name"] in uncounted_names:
                raise ValueError(f"seasoning or non-ingredient is already linked: {item['ingredient_name']}")
            sql.append(
                "insert into public.recipe_ingredients "
                "(recipe_id, ingredient_id, raw_text, quantity, unit, is_optional, recipe_name, is_unmatched_seasoning, ingredient_role, alternative_group, alternative_group_minimum)\n"
                f"values ({recipe_ref}, {item_ref}, {literal(item['raw_text'])}, "
                f"{number(item['quantity'])}, {literal(item['unit'])}, {literal(item['is_optional'])}, "
                f"{literal(item['ingredient_name'])}, {literal(True if item['ingredient_name'] in uncounted_names else None)}, "
                f"{literal(role)}, {literal(group)}, {literal(group_minimum)});"
            )

    sql.extend([
        "commit;",
        "select 'ingredients' as table_name, count(*) as row_count from public.ingredients where owner_id is null\n"
        "union all select 'ingredient_aliases', count(*) from public.ingredient_aliases\n"
        "union all select 'ingredient_unit_conversions', count(*) from public.ingredient_unit_conversions\n"
        "union all select 'recipes', count(*) from public.recipes\n"
        "union all select 'recipe_ingredients', count(*) from public.recipe_ingredients;",
        "select count(*) as unmatched_recipe_ingredients from public.recipe_ingredients where ingredient_id is null;",
        "select r.title, ri.raw_text from public.recipe_ingredients ri\n"
        "join public.recipes r on r.id = ri.recipe_id where ri.ingredient_id is null order by r.title, ri.raw_text;",
    ])
    OUTPUT.write_text("\n\n".join(sql) + "\n", encoding="utf-8", newline="\n")
    print(f"Wrote {OUTPUT.relative_to(ROOT)}")
    for label, count in (("ingredients", len(ingredients)), ("ingredient_aliases", len(aliases)),
                         ("ingredient_unit_conversions", len(conversions)), ("recipes", len(all_recipes)),
                         ("recipe_ingredients", sum(len(recipe["ingredients"]) for recipe in all_recipes))):
        print(f"{label}: {count}")
    print(f"Unmatched recipe ingredients: {sum(missing_recipe_names.values())}")
    print(f"Unmatched distinct names: {len(missing_recipe_names)}")


if __name__ == "__main__":
    main()
