"""Build the initial recipe ingredient role migration from reviewed proposals."""

import csv
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "supabase/seed-data/recipe-ingredient-role-proposals.csv"
TARGET = ROOT / "supabase/migrations/20261227030000_recipe_ingredient_roles.sql"


def quote(value):
    return "'" + value.replace("'", "''") + "'"


def main():
    with SOURCE.open(encoding="utf-8", newline="") as source:
        rows = list(csv.DictReader(source))
    tagged = {}
    for row in rows:
        role = row["proposed_role"]
        if role not in ("", "core", "support"):
            raise ValueError(f"invalid role: {row}")
        group = row["alternative_group"]
        if group and role != "core":
            raise ValueError(f"alternative group requires core role: {row}")
        if not role:
            continue
        key = (row["source_id"], row["raw_text"])
        minimum = int(row["alternative_group_minimum"]) if row["alternative_group_minimum"] else None
        if minimum is not None and (not group or minimum < 1):
            raise ValueError(f"invalid group minimum: {row}")
        value = (role, group, minimum)
        if key in tagged and tagged[key] != value:
            raise ValueError(f"conflicting roles for {key}")
        tagged[key] = value

    lines = [
        "-- 확실한 판정만 저장한다. 미검토 행은 null로 남긴다.",
        "alter table public.recipe_ingredients",
        "  add column ingredient_role text",
        "  check (ingredient_role in ('core', 'support')),",
        "  add column alternative_group text,",
        "  add column alternative_group_minimum smallint,",
        "  add constraint recipe_ingredients_alternative_group_check",
        "    check ((alternative_group is null and alternative_group_minimum is null)",
        "      or (alternative_group is not null and ingredient_role = 'core'",
        "        and (alternative_group_minimum is null or alternative_group_minimum > 0)));",
        "",
        "comment on column public.recipe_ingredients.ingredient_role is",
        "  '레시피별 필수(core)/보조(support) 재료. null은 미검토.';",
        "comment on column public.recipe_ingredients.alternative_group is",
        "  '같은 레시피 안의 대체 재료 묶음. null은 묶음 없음.';",
        "comment on column public.recipe_ingredients.alternative_group_minimum is",
        "  '대체 그룹에서 필요한 재료 종류 수. null은 1개.';",
        "",
    ]
    items = list(tagged.items())
    for start in range(0, len(items), 500):
        chunk = items[start:start + 500]
        lines.extend(["with tagged(source_id, raw_text, ingredient_role, alternative_group, alternative_group_minimum) as (", "  values"])
        for index, ((source_id, raw_text), (role, group, minimum)) in enumerate(chunk):
            suffix = "," if index < len(chunk) - 1 else ""
            lines.append(f"    ({quote(source_id)}, {quote(raw_text)}, {quote(role)}, {quote(group) if group else 'null'}, {minimum if minimum is not None else 'null'}){suffix}")
        lines.extend([
            ")",
            "update public.recipe_ingredients ri",
            "set ingredient_role = tagged.ingredient_role, alternative_group = tagged.alternative_group,",
            "    alternative_group_minimum = tagged.alternative_group_minimum",
            "from public.recipes r, tagged",
            "where ri.recipe_id = r.id and r.source = '식품안전나라'",
            "  and r.source_id = tagged.source_id and ri.raw_text = tagged.raw_text;",
            "",
        ])
    TARGET.write_text("\n".join(lines), encoding="utf-8")
    print(f"Wrote {TARGET.relative_to(ROOT)}: {len(tagged)} unique tagged rows")


if __name__ == "__main__":
    main()
