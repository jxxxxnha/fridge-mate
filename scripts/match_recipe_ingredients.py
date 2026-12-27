"""Suggest local embedding matches; a person must decide every unresolved name."""

import argparse
import csv
import json
import re
from collections import Counter
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "supabase/seed-data"
MODEL = "dragonkue/multilingual-e5-small-ko"
MODEL_REVISION = "bba4cb8e3299d445c04f62bf62e2b26461d03715"
CANDIDATES = DATA / "recipe-ingredient-embedding-candidates.csv"
DECISIONS = DATA / "recipe-ingredient-embedding-decisions.csv"
DECISION_COLUMNS = ["recipe_name", "decision", "ingredient_name", "decision_source"]
CANDIDATE_COLUMNS = ["recipe_name", "required_count", "example_source_id", "example_raw_text"] + [
    field for rank in range(1, 6) for field in (f"candidate_{rank}", f"score_{rank}")
]


def read_csv(path, columns):
    with path.open(encoding="utf-8-sig", newline="") as file:
        reader = csv.DictReader(file)
        if reader.fieldnames != columns:
            raise ValueError(f"{path}: 예상 열 {columns}, 실제 {reader.fieldnames}")
        return list(reader)


def write_csv(path, columns, rows):
    with path.open("w", encoding="utf-8", newline="") as file:
        writer = csv.DictWriter(file, fieldnames=columns, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


def load_inputs():
    recipes = json.loads((DATA / "all-recipe-ingredients.json").read_text(encoding="utf-8"))
    ingredients = read_csv(DATA / "ingredients.csv", [
        "name", "category", "default_unit", "storage_type", "shelf_life_fridge_days",
        "shelf_life_freezer_days", "shelf_life_room_days", "shelf_life_source",
        "is_basic_seasoning", "is_always_available",
    ])
    names = {row["name"] for row in ingredients}
    mapped = {}
    for path, columns, source in (
        (DATA / "recipe-ingredient-map.csv", ["recipe_name", "ingredient_name"], "recipe_name"),
        (DATA / "aliases.csv", ["alias", "ingredient_name"], "alias"),
    ):
        for row in read_csv(path, columns):
            key, target = row[source], row["ingredient_name"]
            if not key or target not in names:
                raise ValueError(f"{path}: 잘못된 연결 {key!r} → {target!r}")
            if key in mapped and mapped[key] != target:
                raise ValueError(f"{path}: 충돌하는 연결 {key!r}")
            mapped[key] = target
    counts = Counter()
    examples = {}
    for recipe in recipes:
        for item in recipe["ingredients"]:
            if item["is_optional"]:
                continue
            name = item["ingredient_name"]
            if not isinstance(name, str) or not name.strip():
                raise ValueError(f"레시피 {recipe['source_id']}: 재료 이름이 없습니다")
            counts[name] += 1
            examples.setdefault(name, (recipe["source_id"], item["raw_text"]))
    unresolved = sorted(set(counts) - names - mapped.keys(), key=lambda name: (-counts[name], name))
    return sorted(names), mapped, counts, examples, unresolved


def load_decisions(unresolved, names, mapped):
    if not DECISIONS.exists():
        return {}
    with DECISIONS.open(encoding="utf-8-sig", newline="") as file:
        reader = csv.DictReader(file)
        if reader.fieldnames not in (DECISION_COLUMNS, DECISION_COLUMNS[:3]):
            raise ValueError(f"{DECISIONS}: 잘못된 열 {reader.fieldnames}")
        rows = list(reader)
    result = {}
    for row in rows:
        name, action, target = (row[column] for column in DECISION_COLUMNS[:3])
        row.setdefault("decision_source", "human" if action != "pending" else "")
        if name in result:
            raise ValueError(f"확정 파일에 중복된 이름: {name!r}")
        if action not in {"pending", "connect", "new", "unmatched"}:
            raise ValueError(f"잘못된 결정: {name!r} {action!r}")
        # new 대상이 사전에 들어간 뒤에도, connect 대상이 별명·연결표와 정확히 같아진 뒤에도 사람 결정을 보존한다.
        # 레시피 이름 자체가 사전 이름이 되거나, 연결표·별명이 그 대상 이름을 가리킬 수 있다.
        if name not in unresolved and not (
            (action == "new" and target in names
             and (name == target or mapped.get(name) == target))
            or (action == "connect" and target in names and mapped.get(name) == target)
        ):
            raise ValueError(f"더 이상 미연결이 아닌 이름: {name!r}")
        if action == "connect" and target not in names:
            raise ValueError(f"사전에 없는 연결 대상: {name!r} → {target!r}")
        if action == "new" and not target:
            raise ValueError(f"새 재료의 표준 이름을 적어야 합니다: {name!r}")
        if action in {"pending", "unmatched"} and target:
            raise ValueError(f"대상 이름을 비워야 합니다: {name!r}")
        if row["decision_source"] not in {"", "human", "auto_exact_name", "auto_no_safe_match"}:
            raise ValueError(f"잘못된 결정 출처: {name!r}")
        if row["decision_source"] == "auto_exact_name" and (
            action != "connect" or normalized_name(name) != normalized_name(target)
        ):
            raise ValueError(f"자동 표기 연결과 결정이 맞지 않습니다: {name!r}")
        if row["decision_source"] == "auto_no_safe_match" and action != "unmatched":
            raise ValueError(f"자동 미연결과 결정이 맞지 않습니다: {name!r}")
        if action != "pending" and not row["decision_source"]:
            raise ValueError(f"결정 출처가 없습니다: {name!r}")
        result[name] = row
    return result


def normalized_name(name):
    return re.sub(r"[\s\"'“”‘’·•.,()]+", "", name)


def automatic_decision(name, candidates):
    matches = [candidate for candidate in candidates
               if normalized_name(name) == normalized_name(candidate)]
    if len(matches) == 1:
        return {"recipe_name": name, "decision": "connect",
                "ingredient_name": matches[0], "decision_source": "auto_exact_name"}
    return {"recipe_name": name, "decision": "pending",
            "ingredient_name": "", "decision_source": ""}


def require_complete(unresolved, decisions):
    pending = [name for name in unresolved
               if name not in decisions or decisions[name]["decision"] == "pending"]
    if pending:
        raise SystemExit(f"사람의 결정이 필요한 이름 {len(pending)}개가 남았습니다. "
                         f"예: {', '.join(pending[:5])}")


def write_decisions(unresolved, decisions):
    # 사전 추가로 미연결 목록에서 빠진 new 결정도 재실행 때 지우지 않는다.
    ordered_names = list(unresolved) + [name for name in decisions if name not in unresolved]
    write_csv(DECISIONS, DECISION_COLUMNS, (decisions[name] for name in ordered_names))


def report(counts, names, mapped, unresolved, decisions):
    total = sum(counts.values())
    before = sum(count for name, count in counts.items() if name in names or name in mapped)
    connected = sum(counts[name] for name in unresolved
                    if name in decisions and decisions[name]["decision"] == "connect")
    new = sum(counts[name] for name in unresolved
              if name in decisions and decisions[name]["decision"] == "new")
    print(f"주재료 연결률: 전 {before}/{total} ({before / total:.1%}), "
          f"결정 반영 예상 {before + connected + new}/{total} "
          f"({(before + connected + new) / total:.1%})")
    print(f"미연결 이름 {len(unresolved)}개; 결정 대기 "
          f"{sum(row['decision'] == 'pending' for row in decisions.values())}개")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="모델 없이 입력과 확정 결과만 검사")
    parser.add_argument("--require-complete", action="store_true",
                        help="pending 또는 누락된 결정이 있으면 실패")
    args = parser.parse_args()
    names, mapped, counts, examples, unresolved = load_inputs()
    decisions = load_decisions(unresolved, set(names), mapped)
    if args.require_complete:
        require_complete(unresolved, decisions)
    if args.check:
        report(counts, set(names), mapped, unresolved, decisions)
        return

    try:
        from sentence_transformers import SentenceTransformer
    except ImportError as exc:
        parser.error("sentence-transformers가 필요합니다. scripts/README.md를 확인하세요")
        raise exc
    model = SentenceTransformer(MODEL, revision=MODEL_REVISION)
    # E5's model card requires the query prefix for similarity comparisons.
    vectors = model.encode(["query: " + name for name in unresolved + names],
                           normalize_embeddings=True, show_progress_bar=True)
    query_vectors, name_vectors = vectors[:len(unresolved)], vectors[len(unresolved):]
    scores = model.similarity(query_vectors, name_vectors)
    candidate_rows = []
    for index, name in enumerate(unresolved):
        ranked = sorted(range(len(names)), key=lambda j: (-float(scores[index][j]), names[j]))[:5]
        source_id, raw_text = examples[name]
        row = dict(zip(CANDIDATE_COLUMNS[:4], (name, counts[name], source_id, raw_text)))
        for rank, j in enumerate(ranked, 1):
            row[f"candidate_{rank}"] = names[j]
            row[f"score_{rank}"] = f"{float(scores[index][j]):.6f}"
        candidate_rows.append(row)
    write_csv(CANDIDATES, CANDIDATE_COLUMNS, candidate_rows)
    for row in candidate_rows:
        name = row["recipe_name"]
        if (name not in decisions or decisions[name]["decision"] == "pending"
                or decisions[name]["decision_source"] == "auto_no_safe_match"):
            decisions[name] = automatic_decision(
                name, [row[f"candidate_{rank}"] for rank in range(1, 6)])
    write_decisions(unresolved, decisions)
    report(counts, set(names), mapped, unresolved, decisions)
    print(f"후보: {CANDIDATES}\n결정: {DECISIONS}")


if __name__ == "__main__":
    main()
