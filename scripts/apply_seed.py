"""Apply the complete seed to a linked Supabase project in one command."""

import argparse
import csv
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "supabase/seed-data"
COUNTS_SQL = (
    "select (select count(*) from public.ingredients) ingredients, "
    "(select count(*) from public.ingredient_aliases) ingredient_aliases, "
    "(select count(*) from public.ingredient_unit_conversions) ingredient_unit_conversions, "
    "(select count(*) from public.recipes) recipes, "
    "(select count(*) from public.recipe_ingredients) recipe_ingredients, "
    "(select md5(coalesce(string_agg(id::text || ':' || ingredient_id::text, ',' order by id), '')) "
    "from public.inventory) inventory_fingerprint"
)


def run(command):
    result = subprocess.run(command, cwd=ROOT, text=True, capture_output=True, check=False)
    if result.returncode:
        raise RuntimeError(f"command failed ({result.returncode}): {' '.join(command)}\n"
                           f"{result.stderr[-2000:]}\n{result.stdout[-2000:]}")
    return result


def counts(expected_project, npx):
    result = run([npx, "supabase", "db", "query", "--remote", "--read-only", COUNTS_SQL])
    if f"Target: project {expected_project} (" not in result.stderr:
        raise RuntimeError(f"unexpected Supabase target; expected {expected_project}: {result.stderr[:300]}")
    rows = json.loads(result.stdout)["rows"]
    if len(rows) != 1:
        raise RuntimeError("could not read seed table counts")
    return rows[0]


def expected_counts():
    def csv_count(filename):
        with (DATA / filename).open(encoding="utf-8-sig", newline="") as source:
            return sum(1 for _ in csv.DictReader(source))

    recipes = json.loads((DATA / "all-recipe-ingredients.json").read_text(encoding="utf-8"))
    return {
        "ingredients": csv_count("ingredients.csv"),
        "ingredient_aliases": csv_count("aliases.csv"),
        "ingredient_unit_conversions": csv_count("unit_conversions.csv"),
        "recipes": len(recipes),
        "recipe_ingredients": sum(len(recipe["ingredients"]) for recipe in recipes),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--expected-project", required=True, help="Linked project name shown by Supabase CLI")
    args = parser.parse_args()
    npx = shutil.which("npx")
    if npx is None:
        raise RuntimeError("npx was not found; install Node.js and npm first")
    before = counts(args.expected_project, npx)
    print(f"Target confirmed: {args.expected_project}", flush=True)

    with tempfile.TemporaryDirectory(prefix="fridge-mate-seed-") as folder:
        result = run([sys.executable, str(ROOT / "scripts/split_seed_sql.py"), folder])
        print(result.stdout.strip(), flush=True)
        files = sorted(Path(folder).glob("*.sql"))
        if not files:
            raise RuntimeError("no seed SQL chunks were generated")
        for index, path in enumerate(files, 1):
            result = run([npx, "supabase", "db", "query", "--remote", "--file", str(path), "--yes"])
            if f"Target: project {args.expected_project} (" not in result.stderr:
                raise RuntimeError("Supabase target changed during seed application")
            print(f"Applied {index}/{len(files)}", flush=True)

    after = counts(args.expected_project, npx)
    expected = expected_counts()
    actual = {key: after[key] for key in expected}
    if actual != expected:
        raise RuntimeError(f"seed counts do not match: expected {expected}, got {actual}")
    if before["inventory_fingerprint"] != after["inventory_fingerprint"]:
        raise RuntimeError("inventory ingredient references changed")
    print(f"Verified counts: {actual}")
    print("Inventory ingredient references unchanged")


if __name__ == "__main__":
    main()
