"""Run supabase/tests/*_check.sql against a remote DB without leaving test data.

Each check file runs inside one transaction that first creates the two test users
(test-a@example.com, test-b@example.com) when they are missing, then rolls back.
Use --remote REF for the beta DB so the linked project (dev) stays as it is.
"""

import argparse
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from apply_seed import target_matches


ROOT = Path(__file__).resolve().parents[1]
TESTS = ROOT / "supabase/tests"
CHECKS = ["rls_check", "storage_check", "onboarding_check", "ingredient_prefs_check"]
TEST_EMAILS = ["test-a@example.com", "test-b@example.com"]

SETUP_SQL = """begin;
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated', e, '', now(),
       '{"provider":"email","providers":["email"],"beta_invited":true}'::jsonb,
       '{"email_verified":true}'::jsonb, now(), now()
from unnest(array['test-a@example.com', 'test-b@example.com']) e
where not exists (select 1 from auth.users u where u.email = e);
"""

COUNT_USERS_SQL = (
    "select count(*) as n from auth.users where email in ("
    + ", ".join(f"'{email}'" for email in TEST_EMAILS)
    + ")"
)


def query(npx, remote, label, args):
    result = subprocess.run([npx, "supabase", "db", "query", remote, *args],
                            cwd=ROOT, text=True, encoding="utf-8", capture_output=True, check=False)
    if not target_matches(result.stderr, label):
        raise RuntimeError(f"unexpected Supabase target; expected {label}: {result.stderr[:300]}")
    start = result.stdout.find("{")
    data = json.loads(result.stdout[start:]) if start >= 0 else {}
    if result.returncode or "rows" not in data:
        raise RuntimeError(f"query failed: {result.stderr[-1000:]}\n{result.stdout[-1000:]}")
    return data["rows"]


def test_user_count(npx, remote, label):
    return query(npx, remote, label, ["--read-only", COUNT_USERS_SQL])[0]["n"]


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

    before = test_user_count(npx, remote, label)
    print(f"Target confirmed: {label}", flush=True)
    failed = 0
    with tempfile.TemporaryDirectory(prefix="fridge-mate-checks-") as folder:
        for name in CHECKS:
            body = (TESTS / f"{name}.sql").read_text(encoding="utf-8")
            path = Path(folder) / f"{name}.sql"
            path.write_text(f"{SETUP_SQL}\n{body}\nrollback;\n", encoding="utf-8")
            rows = query(npx, remote, label, ["--file", str(path), "--yes"])
            bad = [row for row in rows if row.get("pass") is not True]
            failed += len(bad)
            print(f"{name}: {len(rows) - len(bad)}/{len(rows)} pass", flush=True)
            for row in bad:
                print(f"  FAIL {row.get('no')}: {row.get('test')} "
                      f"(expected {row.get('expected')}, got {row.get('actual')})")

    after = test_user_count(npx, remote, label)
    if after != before:
        raise RuntimeError(f"test users changed: {before} before, {after} after")
    print(f"Test users unchanged: {after}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
