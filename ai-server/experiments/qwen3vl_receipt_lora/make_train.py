"""KORIE 라벨로 만든 답(dev/<split>/llm.jsonl)과 가린 글자(가리기/tv)를 LoRA 학습용 jsonl로 바꾼다 (#258).

프롬프트는 채점할 때와 똑같이 만든다(qwen3vl_local/make_inputs.py). 답은 사람이 검수하지 않았다.
합계가 품목 금액과 맞는 장만 들어 있다. 채점용 105장 번호가 하나라도 섞이면 멈춘다.

python make_train.py --dev <dev 폴더> --text <가린 글자 폴더> --exclude <채점용 영수증 폴더> --out <저장소 밖 폴더>
"""

import argparse
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "qwen3vl_local"))
from make_inputs import RECEIPT_SHAPE, receipt_prompt  # noqa: E402  (ai-server 경로도 여기서 잡힌다)

from app.ingredients import default_units  # noqa: E402

FIELDS = ["raw_name", "is_food", "name", "quantity", "pieces", "unit", "package_amount", "amount_unit", "line_amount", "discount", "needs_review"]


def main() -> None:
    parser = argparse.ArgumentParser()
    for name in ("--dev", "--text", "--exclude", "--out"):
        parser.add_argument(name, type=Path, required=True)
    args = parser.parse_args()
    if any((p / ".git").exists() for p in args.out.resolve().parents):
        raise SystemExit("영수증 글자는 저장소 밖에 저장한다")
    held_out = {p.stem[2:] for p in args.exclude.glob("RK*.json")}
    if len(held_out) != 105:
        raise SystemExit("채점용 번호를 확인할 수 없다")
    names = list(default_units())
    args.out.mkdir(parents=True, exist_ok=True)
    seen: dict[str, str] = {}
    for split in ("train", "val"):
        rows, dropped, items = [], 0, 0
        for line in (args.dev / split / "llm.jsonl").read_text(encoding="utf-8").splitlines():
            row = json.loads(line)
            number = row["id"][2:]
            path = args.text / f"{split}_IMG{number}.txt"
            if number in held_out:
                raise SystemExit(f"채점용 영수증이 섞였다: {number}")
            if not path.exists():
                continue
            text = path.read_text(encoding="utf-8")
            flat = re.sub(r"\s", "", text)
            answer = row["answer"]
            # 가리면서 상품명이 바뀌었으면 답과 글자가 어긋나니 뺀다
            if any(re.sub(r"\s", "", i["raw_name"]) not in flat for i in answer["items"]):
                dropped += 1
                continue
            # 가게 이름이 가려졌거나 라벨 글자가 본문과 다르면 가게를 비운다
            if answer["store_name"] and re.sub(r"\s", "", answer["store_name"]) not in flat.replace("_", ""):
                answer["store_name"] = None
            answer["items"] = [{k: i[k] for k in FIELDS} for i in answer["items"]]
            if flat in seen:
                raise SystemExit(f"글자가 똑같은 영수증이 있다: {seen[flat]}, {row['id']}")
            seen[flat] = row["id"]
            rows.append({"id": row["id"], "prompt": receipt_prompt(text, names) + RECEIPT_SHAPE, "answer": json.dumps(answer, ensure_ascii=False)})
            items += len(answer["items"])
        (args.out / f"receipt_{split}.jsonl").write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), encoding="utf-8")
        print(split, len(rows), "장, 품목", items, "개, 글자가 어긋나 뺀 장", dropped)


if __name__ == "__main__":
    main()
