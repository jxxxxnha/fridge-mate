"""Export recipe metadata from the saved Food Safety Korea pages."""

import json
import re
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "scripts/output/recipes"
DEST = ROOT / "supabase/seed-data/all-recipes.json"
INGREDIENTS = ROOT / "supabase/seed-data/all-recipe-ingredients.json"


def main():
    reviewed = json.loads(INGREDIENTS.read_text(encoding="utf-8"))
    reviewed_ids = [str(row["source_id"]) for row in reviewed]
    if len(reviewed_ids) != len(set(reviewed_ids)):
        raise ValueError("duplicate reviewed recipe IDs")

    rows = []
    for path in sorted(SOURCE.glob("*.json")):
        rows.extend(json.loads(path.read_text(encoding="utf-8"))["COOKRCP01"]["row"])
    by_id = {str(row["RCP_SEQ"]): row for row in rows}
    if len(by_id) != len(rows) or set(by_id) != set(reviewed_ids):
        raise ValueError("saved recipe pages and reviewed ingredients have different IDs")

    recipes = []
    for source_id in reviewed_ids:
        row = by_id[source_id]
        steps = [re.sub(r"\s*\n\s*", " ", re.sub(r"^\d+\.\s*", "", row[f"MANUAL{i:02d}"].strip()))
                 for i in range(1, 21) if row.get(f"MANUAL{i:02d}", "").strip()]
        recipes.append({
            "title": row["RCP_NM"], "description": None, "steps": steps,
            "recipe_type": row["RCP_PAT2"] or None,
            "cook_method": row["RCP_WAY2"] or None,
            "servings": None, "cook_time_min": None,
            "image_url": row["ATT_FILE_NO_MAIN"].replace("http://", "https://", 1) or None,
            "source": "식품안전나라", "source_id": source_id,
        })
    DEST.write_text(json.dumps(recipes, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"Wrote {DEST.relative_to(ROOT)}: {len(recipes)} recipes")


if __name__ == "__main__":
    main()
