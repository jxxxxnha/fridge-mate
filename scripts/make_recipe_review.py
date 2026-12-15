"""Create a short, readable comparison sheet for the DATA-2 peer review."""

import glob
import json
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SEED = ROOT / "supabase/seed-data"
REVIEW_IDS = [2960, 2987, 2952, 137, 2975, 2973, 2964, 2967, 743, 715]


def main():
    original = {
        str(row["RCP_SEQ"]): row
        for path in glob.glob(str(ROOT / "scripts/output/recipes/*.json"))
        for row in json.loads(Path(path).read_text(encoding="utf-8"))["COOKRCP01"]["row"]
    }
    prepared = {recipe["source_id"]: recipe for recipe in json.loads((SEED / "recipes.json").read_text(encoding="utf-8"))}
    lines = ["# DATA-2 원문 대조표", "", "원본 `RCP_PARTS_DTLS`와 정리 결과를 비교하세요. 각 재료가 빠짐없이 나뉘었는지, 원문·이름·수량·단위·선택 여부를 확인한 뒤 PR에 결과를 기록합니다.", ""]
    for source_id in REVIEW_IDS:
        row, recipe = original[str(source_id)], prepared[str(source_id)]
        lines += [f"## {source_id} {recipe['title']}", "", "**원본 재료 문장**", "", "```text", row["RCP_PARTS_DTLS"], "```", "", "**정리 결과**", "", "| 원문 (`raw_text`) | 표준 이름 | 수량 | 단위 | 선택 |", "|---|---|---:|---|---|"]
        for item in recipe["ingredients"]:
            amount = "비어 있음" if item["quantity"] is None else str(item["quantity"])
            unit = item["unit"] or "비어 있음"
            optional = "예" if item["is_optional"] else "아니요"
            lines.append(f"| {item['raw_text']} | {item['ingredient_name']} | {amount} | {unit} | {optional} |")
        lines += ["", "검토: [ ] 맞음  [ ] 수정 필요 (내용: __________)", ""]
    review_path = SEED / "review-10.md"
    if review_path.exists():
        raise FileExistsError(f"검토 표시를 보호하기 위해 덮어쓰지 않습니다: {review_path}")
    review_path.write_text("\n".join(lines), encoding="utf-8")


if __name__ == "__main__":
    main()
