"""Apply the complete seed to the linked Supabase project, or to --remote REF, in one command."""

import argparse
import csv
import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "supabase/seed-data"
# seed.sql에는 식약처·팀 큐레이션 레시피가 있다. sns_import.py로 넣은 SNS 레시피는 세지 않는다 (#290).
COUNTS_SQL = (
    # 사용자가 추가한 재료(owner_id가 있는 행)는 세지 않는다.
    "select (select count(*) from public.ingredients where owner_id is null) ingredients, "
    "(select count(*) from public.ingredient_aliases) ingredient_aliases, "
    "(select count(*) from public.ingredient_unit_conversions) ingredient_unit_conversions, "
    "(select count(*) from public.recipes where source in ('식품안전나라', 'team')) recipes, "
    "(select count(*) from public.recipe_ingredients ri join public.recipes r on r.id = ri.recipe_id "
    "where r.source in ('식품안전나라', 'team')) recipe_ingredients, "
    "(select md5(coalesce(string_agg(id::text || ':' || ingredient_id::text, ',' order by id), '')) "
    "from public.inventory) inventory_fingerprint"
)


def target_matches(stderr, label):
    """True when the Supabase CLI says it targets exactly this project name or ref.

    The CLI prints "Target: project <name>", "Target: project <ref> (not the linked project)"
    or "Target: project <name> (<ref>) · production" depending on context.
    """
    for match in re.finditer(r"^Target: project (\S+)(?: \(([^)]*)\))?", stderr, re.MULTILINE):
        if label in (match.group(1), match.group(2)):
            return True
    return False


def run(command):
    result = subprocess.run(command, cwd=ROOT, text=True, capture_output=True, check=False)
    if result.returncode:
        raise RuntimeError(f"command failed ({result.returncode}): {' '.join(command)}\n"
                           f"{result.stderr[-2000:]}\n{result.stdout[-2000:]}")
    return result


def counts(remote, label, npx):
    result = run([npx, "supabase", "db", "query", remote, "--read-only", COUNTS_SQL])
    if not target_matches(result.stderr, label):
        raise RuntimeError(f"unexpected Supabase target; expected {label}: {result.stderr[:300]}")
    rows = json.loads(result.stdout)["rows"]
    if len(rows) != 1:
        raise RuntimeError("could not read seed table counts")
    return rows[0]


def expected_counts():
    def csv_count(filename):
        with (DATA / filename).open(encoding="utf-8-sig", newline="") as source:
            return sum(1 for _ in csv.DictReader(source))

    recipes = json.loads((DATA / "all-recipe-ingredients.json").read_text(encoding="utf-8"))
    team_path = DATA / "team-recipes.json"
    team_recipes = json.loads(team_path.read_text(encoding="utf-8")) if team_path.is_file() else []
    all_recipes = recipes + team_recipes
    return {
        "ingredients": csv_count("ingredients.csv"),
        "ingredient_aliases": csv_count("aliases.csv"),
        "ingredient_unit_conversions": csv_count("unit_conversions.csv"),
        "recipes": len(all_recipes),
        "recipe_ingredients": sum(len(recipe["ingredients"]) for recipe in all_recipes),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument("--expected-project", help="Linked project name shown by Supabase CLI")
    target.add_argument("--remote", metavar="REF",
                        help="Project ref to target without changing the linked project (beta DB)")
    args = parser.parse_args()
    if args.remote:
        remote, label = f"--remote={args.remote}", args.remote
    else:
        remote, label = "--remote", args.expected_project
    npx = shutil.which("npx")
    if npx is None:
        raise RuntimeError("npx was not found; install Node.js and npm first")
    before = counts(remote, label, npx)
    print(f"Target confirmed: {label}", flush=True)

    with tempfile.TemporaryDirectory(prefix="fridge-mate-seed-") as folder:
        result = run([sys.executable, str(ROOT / "scripts/split_seed_sql.py"), folder])
        print(result.stdout.strip(), flush=True)
        files = sorted(Path(folder).glob("*.sql"))
        if not files:
            raise RuntimeError("no seed SQL chunks were generated")
        for index, path in enumerate(files, 1):
            result = run([npx, "supabase", "db", "query", remote, "--file", str(path), "--yes"])
            if not target_matches(result.stderr, label):
                raise RuntimeError("Supabase target changed during seed application")
            print(f"Applied {index}/{len(files)}", flush=True)

    after = counts(remote, label, npx)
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
