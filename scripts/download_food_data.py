"""Download unchanged JSON pages from Food Safety Korea Open API."""

import argparse
import json
import os
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path


SERVICES = {"recipes": "COOKRCP01", "ingredients": "I1020"}
OUTPUT = Path(__file__).resolve().parent / "output"
PAGE_SIZE = 1000  # The API documents a maximum of 1,000 rows per request.


def load_local_env():
    path = Path(__file__).resolve().parent / ".env"
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        name, value = line.split("=", 1)
        name = name.strip()
        if name in {"FOOD_SAFETY_API_KEY", "FOOD_INGREDIENT_API_KEY"}:
            os.environ.setdefault(name, value.strip().strip('"').strip("'"))


def inspect(payload, service):
    body = payload.get(service)
    if not isinstance(body, dict):
        result = payload.get("RESULT", {})
        raise ValueError(f"API response has no {service} data (code: {result.get('CODE', 'unknown')})")
    result = body.get("RESULT")
    if isinstance(result, dict) and result.get("CODE") != "INFO-000":
        raise ValueError(f"API returned code {result.get('CODE', 'unknown')}")
    total = int(body["total_count"])
    rows = body.get("row", [])
    if not isinstance(rows, list):
        raise ValueError("API rows are not a list")
    if rows:
        required = ({"RCP_NM", "RCP_PARTS_DTLS", "MANUAL01", "ATT_FILE_NO_MAIN", "RCP_PAT2", "RCP_WAY2"}
                    if service == "COOKRCP01" else {"RPRSNT_RAWMTRL_NM", "RAWMTRL_NCKNM"})
        missing = required - rows[0].keys()
        if missing:
            raise ValueError(f"API response is missing fields: {', '.join(sorted(missing))}")
    return total, len(rows)


def fetch(key, service, start, end):
    safe_key = urllib.parse.quote(key, safe="")
    url = f"https://openapi.foodsafetykorea.go.kr/api/{safe_key}/{service}/json/{start}/{end}"
    try:
        with urllib.request.urlopen(url, timeout=60) as response:
            raw = response.read()
    except (urllib.error.URLError, TimeoutError) as exc:
        # urllib exceptions can contain the complete URL and therefore the key.
        raise RuntimeError(f"Network request failed for {service} rows {start}-{end}") from None
    try:
        payload = json.loads(raw)
        inspect(payload, service)
    except (ValueError, KeyError, TypeError) as exc:
        raise RuntimeError(f"Invalid API response for {service} rows {start}-{end}: {exc}") from None
    return raw, payload


def save_atomic(path, raw):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix=".page-", delete=False) as tmp:
        temp_path = Path(tmp.name)
        try:
            tmp.write(raw)
            tmp.flush()
            os.fsync(tmp.fileno())
        except Exception:
            temp_path.unlink(missing_ok=True)
            raise
    temp_path.replace(path)


def run(name, key):
    service = SERVICES[name]
    folder = OUTPUT / name
    total = None
    saved = 0
    start = 1
    while total is None or start <= total:
        end = start + PAGE_SIZE - 1 if total is None else min(start + PAGE_SIZE - 1, total)
        path = folder / f"{start:08d}-{end:08d}.json"
        if path.exists():
            try:
                payload = json.loads(path.read_bytes())
                page_total, count = inspect(payload, service)
            except (ValueError, KeyError, TypeError, json.JSONDecodeError):
                raise RuntimeError(f"Saved page is invalid: {path}") from None
            print(f"Skip saved page {name} {start}-{end}")
        else:
            raw, payload = fetch(key, service, start, end)
            page_total, count = inspect(payload, service)
            if count != min(PAGE_SIZE, page_total - start + 1):
                raise RuntimeError(f"Unexpected row count for {name} {start}-{end}: {count}")
            save_atomic(path, raw)
            print(f"Saved {name} {start}-{end}")
        if total is not None and page_total != total:
            raise RuntimeError(f"API total changed during download: {total} -> {page_total}")
        total = page_total
        expected = min(PAGE_SIZE, total - start + 1)
        if count != expected:
            raise RuntimeError(f"Saved row count mismatch for {name} {start}-{end}: {count} != {expected}")
        saved += count
        start = end + 1
    if saved != total:
        raise RuntimeError(f"Total mismatch for {name}: saved {saved}, API {total}")
    print(f"Complete {name}: {saved}/{total} rows")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("service", choices=[*SERVICES, "all"])
    args = parser.parse_args()
    load_local_env()
    for name in SERVICES if args.service == "all" else [args.service]:
        key = os.getenv("FOOD_INGREDIENT_API_KEY" if name == "ingredients" else "FOOD_SAFETY_API_KEY")
        if name == "ingredients" and not key:
            key = os.getenv("FOOD_SAFETY_API_KEY")
        if not key:
            parser.error(f"Missing API key for {name}; see scripts/.env.example")
        try:
            run(name, key)
        except RuntimeError as exc:
            print(f"Stopped: {exc}", file=sys.stderr)
            return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
