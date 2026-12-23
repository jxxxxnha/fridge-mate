"""Prepare, validate, and review full recipe ingredient parsing."""

import argparse
import glob
import json
import math
import random
import re
import tempfile
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "scripts/output/recipes"
WORK = ROOT / "scripts/output/recipe-ingredients"
RESULT = ROOT / "supabase/seed-data/all-recipe-ingredients.json"
MASS_AMOUNT = re.compile(r"(?<![\d.])\d+(?:\.\d+)?\s*(?:kg|ml|mL|g|L)\b")
MASS_VALUE = re.compile(r"(?<![\d.])(\d+(?:\.\d+)?)\s*(kg|ml|mL|g|L)\b")


def top_level_amounts(raw):
    """Count weight/volume mentions outside parentheses (which often give equivalents)."""
    depth = 0
    positions = set()
    for index, char in enumerate(raw):
        if char == "(":
            depth += 1
        elif char == ")":
            depth = max(0, depth - 1)
        if depth == 0:
            positions.add(index)
    return [match for match in MASS_AMOUNT.finditer(raw) if match.start() in positions]


def source_rows():
    paths = sorted(glob.glob(str(SOURCE / "*.json")))
    if not paths:
        raise ValueError(f"원본 레시피가 없습니다: {SOURCE}")
    rows = {}
    totals = set()
    for path in paths:
        body = json.loads(Path(path).read_text(encoding="utf-8"))["COOKRCP01"]
        totals.add(int(body["total_count"]))
        for row in body["row"]:
            source_id = str(row["RCP_SEQ"])
            if source_id in rows:
                raise ValueError(f"중복 원본 번호: {source_id}")
            rows[source_id] = row
    if len(totals) != 1 or len(rows) != totals.pop():
        raise ValueError("원본 페이지의 전체 건수와 고유 레시피 건수가 다릅니다")
    return rows


def saved_path(source_id):
    return WORK / "results" / f"{source_id}.json"


def validate(source_id, source_text, items):
    meaningful_source = source_text.strip(" \t\r\n.•·")
    if not isinstance(items, list) or (meaningful_source and not items) or (not meaningful_source and items):
        raise ValueError(f"{source_id}: 원본 재료 문장과 ingredients 배열이 맞지 않습니다")
    spans = []
    for number, item in enumerate(items, 1):
        if not isinstance(item, dict) or set(item) != {"raw_text", "ingredient_name", "quantity", "unit", "is_optional"}:
            raise ValueError(f"{source_id} 재료 {number}: 칸이 잘못되었습니다")
        raw, name, quantity, unit = (item[key] for key in ("raw_text", "ingredient_name", "quantity", "unit"))
        if not isinstance(raw, str) or not raw.strip() or raw not in source_text:
            raise ValueError(f"{source_id} 재료 {number}: raw_text가 원본에 없습니다")
        spans.extend((match.start(), match.end()) for match in re.finditer(re.escape(raw), source_text))
        if not isinstance(name, str) or not name.strip():
            raise ValueError(f"{source_id} 재료 {number}: ingredient_name이 비었습니다")
        if name != "확인 필요" and re.sub(r"\s+", "", name) not in re.sub(r"\s+", "", raw):
            raise ValueError(f"{source_id} 재료 {number}: 이름이 raw_text의 원문 표기와 다릅니다")
        if name.strip() in {"•", "."} or name.endswith(",") or name.count("(") != name.count(")"):
            raise ValueError(f"{source_id} 재료 {number}: 재료 이름에 목록 기호 또는 잘린 괄호가 있습니다")
        if len(top_level_amounts(raw)) > 1:
            raise ValueError(f"{source_id} 재료 {number}: raw_text에 재료 수량이 두 번 나옵니다")
        masses = list(MASS_AMOUNT.finditer(raw))
        if len(masses) > 1 and re.search(r"\)\s+[^(),\n]+\(?$", raw[masses[0].end():masses[1].start()]):
            raise ValueError(f"{source_id} 재료 {number}: 괄호 뒤의 재료를 따로 나눠야 합니다")
        if quantity is not None and (isinstance(quantity, bool) or not isinstance(quantity, (int, float)) or not math.isfinite(quantity) or quantity <= 0):
            raise ValueError(f"{source_id} 재료 {number}: quantity는 양수 또는 null이어야 합니다")
        if unit is not None and (not isinstance(unit, str) or not unit.strip()):
            raise ValueError(f"{source_id} 재료 {number}: unit이 잘못되었습니다")
        if not isinstance(item["is_optional"], bool):
            raise ValueError(f"{source_id} 재료 {number}: is_optional은 불리언이어야 합니다")
        if quantity is None and unit is not None:
            raise ValueError(f"{source_id} 재료 {number}: 수량 없이 단위만 있습니다")
        if quantity is not None and unit is None:
            raise ValueError(f"{source_id} 재료 {number}: 수량에 단위가 없습니다")
        if unit in {"kg", "L"}:
            raise ValueError(f"{source_id} 재료 {number}: kg·L는 g·ml로 바꿔야 합니다")
        if MASS_AMOUNT.search(raw) and unit not in {"g", "ml"}:
            raise ValueError(f"{source_id} 재료 {number}: g·ml 수량을 우선해야 합니다")
        masses_in_raw = [
            (float(match.group(1)) * (1000 if match.group(2) in {"kg", "L"} else 1),
             "ml" if match.group(2) in {"ml", "mL", "L"} else "g")
            for match in MASS_VALUE.finditer(raw)
        ]
        if masses_in_raw and (quantity, unit) not in masses_in_raw:
            raise ValueError(f"{source_id} 재료 {number}: 수량·단위가 raw_text에 없습니다")
        if ("약간" in raw or "적당량" in raw) and quantity is not None:
            raise ValueError(f"{source_id} 재료 {number}: 약간·적당량은 수량을 비워야 합니다")
    for match in MASS_AMOUNT.finditer(source_text):
        if not any(start <= match.start() and match.end() <= end for start, end in spans):
            if (source_id == "3771" and match.group() == "60g"
                    and "전분 30g" in source_text and "물 30ml" in source_text
                    and {"전분 30g", "물 30ml"}.issubset({item["raw_text"] for item in items})):
                continue  # 전분물 60g은 두 재료의 합계 표기다.
            raise ValueError(f"{source_id}: 원문 수량 {match.group()!r}이 어떤 raw_text에도 없습니다")
    if "선택" in source_text and not any(item["is_optional"] for item in items):
        raise ValueError(f"{source_id}: 원문의 선택 재료가 표시되지 않았습니다")
    # A comma-delimited ingredient without a quantity must also be represented.
    # Standalone line headings (for example "주재료") are not ingredients.
    offset = 0
    for line in source_text.splitlines(keepends=True):
        if any(start < offset + len(line) and end > offset for start, end in spans):
            for match in re.finditer(r"[^,\n]+", line):
                start, end = offset + match.start(), offset + match.end()
                fragment = match.group().strip()
                if (re.search(r"[가-힣A-Za-z]", fragment)
                        and not any(a < end and b > start for a, b in spans)
                        and not fragment.endswith(":")
                        and not fragment.endswith("갈아줌")
                        and not re.fullmatch(r"\s*\[?[^\]]*재료\]?\s*", fragment)):
                    raise ValueError(f"{source_id}: 원문 조각 {fragment!r}이 어떤 raw_text에도 없습니다")
        offset += len(line)


def completed(rows, allow_local_updates=False):
    results = {}
    if RESULT.exists():
        exported = json.loads(RESULT.read_text(encoding="utf-8"))
        if not isinstance(exported, list):
            raise ValueError("전체 결과 파일이 배열이 아닙니다")
        for data in exported:
            source_id = data.get("source_id")
            if source_id not in rows or source_id in results:
                raise ValueError(f"전체 결과에 없는 번호 또는 중복 번호: {source_id}")
            if data.get("source_text") != rows[source_id]["RCP_PARTS_DTLS"]:
                raise ValueError(f"전체 결과의 원문이 다릅니다: {source_id}")
            validate(source_id, data["source_text"], data.get("ingredients"))
            results[source_id] = data
    for path in sorted((WORK / "results").glob("*.json")):
        source_id = path.stem
        if source_id not in rows:
            raise ValueError(f"원본에 없는 결과: {source_id}")
        data = json.loads(path.read_text(encoding="utf-8"))
        if data.get("source_id") != source_id or data.get("source_text") != rows[source_id]["RCP_PARTS_DTLS"]:
            raise ValueError(f"원본과 다른 결과: {source_id}")
        validate(source_id, data["source_text"], data.get("ingredients"))
        if source_id in results and data != results[source_id] and not allow_local_updates:
            raise ValueError(f"개별 결과와 전체 결과가 다릅니다: {source_id}; 전체 파일을 갱신하세요")
        results[source_id] = data
    return results


def write_json(path, value, refresh=False):
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists() and not refresh:
        raise FileExistsError(f"기존 파일을 덮어쓰지 않습니다: {path}")
    content = json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, prefix=".pending-", delete=False) as handle:
        temp_path = Path(handle.name)
        handle.write(content)
        handle.flush()
    try:
        if path.exists() and not refresh:
            raise FileExistsError(f"기존 파일을 덮어쓰지 않습니다: {path}")
        temp_path.replace(path)
    finally:
        temp_path.unlink(missing_ok=True)


def prepare(rows, results):
    pending = [
        {"source_id": source_id, "title": row["RCP_NM"], "source_text": row["RCP_PARTS_DTLS"]}
        for source_id, row in sorted(rows.items(), key=lambda pair: int(pair[0]))
        if source_id not in results
    ]
    path = WORK / "pending.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(pending, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"완료 {len(results)}건 / 전체 {len(rows)}건; 남은 입력: {path} ({len(pending)}건)")


def import_result(rows, path):
    data = json.loads(path.read_text(encoding="utf-8"))
    source_id = str(data["source_id"])
    if source_id not in rows:
        raise ValueError(f"원본에 없는 번호: {source_id}")
    source_text = rows[source_id]["RCP_PARTS_DTLS"]
    if data.get("source_text") != source_text:
        raise ValueError(f"{source_id}: 원본 문장이 다릅니다")
    validate(source_id, source_text, data.get("ingredients"))
    write_json(saved_path(source_id), data)
    print(f"저장: {source_id}")


def export(rows, results, refresh=False):
    if len(results) != len(rows):
        raise ValueError(f"아직 {len(rows) - len(results)}건이 남았습니다")
    write_json(RESULT, [results[source_id] for source_id in sorted(rows, key=int)], refresh=refresh)
    print(f"전체 결과: {RESULT}")


def review(rows, results, seed):
    if len(results) != len(rows):
        raise ValueError("무작위 검토는 전체 결과가 완성된 뒤 생성합니다")
    rng = random.Random(seed)
    chosen = rng.sample(sorted(rows, key=int), 20)
    lines = ["# 전체 레시피 재료 검토", "", f"추출 시드: {seed}", "", "원문과 모든 재료의 분리 결과를 대조하고 PR에 확인 결과를 적습니다.", ""]
    for source_id in chosen:
        data = results[source_id]
        lines.extend([f"## {source_id} {rows[source_id]['RCP_NM']}", "", "```text", data["source_text"], "```", "", "| 원문 | 재료 이름 | 수량 | 단위 | 선택 |", "|---|---|---:|---|---|"])
        for item in data["ingredients"]:
            cells = [str(item[key] if item[key] is not None else "") for key in ("raw_text", "ingredient_name", "quantity", "unit")]
            cells = [cell.replace("|", "\\|").replace("\n", " ") for cell in cells]
            lines.append(f"| {' | '.join(cells)} | {'예' if item['is_optional'] else '아니요'} |")
        lines.extend(["", "검토: [ ] 맞음  [ ] 수정 필요 (내용: __________)", ""])
    path = ROOT / "supabase/seed-data" / f"recipe-ingredient-review-20-seed-{seed}.md"
    if path.exists():
        raise FileExistsError(f"기존 검토 기록을 덮어쓰지 않습니다: {path}")
    path.write_text("\n".join(lines), encoding="utf-8")
    print(f"검토표: {path}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("prepare")
    importer = commands.add_parser("import-result")
    importer.add_argument("file", type=Path)
    exporter = commands.add_parser("export")
    exporter.add_argument("--refresh", action="store_true")
    reviewer = commands.add_parser("review")
    reviewer.add_argument("--seed", type=int, required=True)
    args = parser.parse_args()
    rows = source_rows()
    results = completed(rows, allow_local_updates=args.command == "export" and args.refresh)
    if args.command == "prepare":
        prepare(rows, results)
    elif args.command == "import-result":
        import_result(rows, args.file)
    elif args.command == "export":
        export(rows, results, refresh=args.refresh)
    else:
        review(rows, results, args.seed)


if __name__ == "__main__":
    main()
