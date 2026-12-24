"""품목 줄과 숫자 칸을 맞게 찾았는지 KORIE 라벨로 본다 (#252 개발용). 재료 이름은 보지 않는다.

python check_structure.py <items.jsonl> [--part front|back|all] [--detail]
items.jsonl은 한 줄이 영수증 한 장이다: id, lines(OCR 줄), items(name, v=[단가, 수량, 금액], discounts).
--detail은 틀린 품목의 글자를 화면에 찍는다. 개발 자료에만 쓴다.
"""

import argparse
import json
import sys
from difflib import SequenceMatcher
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import extract  # noqa: E402,F401  (app 경로를 넣어 준다)
from layout import clean_name, read_receipt  # noqa: E402

from app.privacy import mask_personal_info  # noqa: E402


def squeeze(text: str) -> str:
    return "".join(text.split())


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser()
    parser.add_argument("items", type=Path)
    parser.add_argument("--part", choices=("front", "back", "all"), default="all")
    parser.add_argument("--detail", action="store_true")
    args = parser.parse_args()
    rows = sorted((json.loads(line) for line in args.items.open(encoding="utf-8")), key=lambda row: row["id"])
    half = len(rows) // 2
    rows = {"front": rows[:half], "back": rows[half:], "all": rows}[args.part]

    total = found = extra = qty_ok = qty_all = amount_ok = amount_all = sum_ok = 0
    for row in rows:
        receipt = read_receipt(mask_personal_info("\n".join(row["lines"])))
        notes, used = [], set()
        for item in row["items"]:
            name = clean_name(item.get("name") or "")[0]
            if not name:
                continue
            total += 1
            scores = [
                (SequenceMatcher(None, squeeze(name), squeeze(line.name)).ratio(), -j)
                for j, line in enumerate(receipt.items) if j not in used
            ]
            best = max(scores, default=(0, 0))
            if best[0] < 0.6:
                notes.append(f"놓침: {name} {item['v']}")
                continue
            used.add(-best[1])
            found += 1
            line = receipt.items[-best[1]]
            _, qty, amount = item["v"]
            if amount is not None:
                amount_all += 1
                amount_ok += line.numbers.amount == amount
                if line.numbers.amount != amount:
                    notes.append(f"금액: {name} {item['v']} ≠ {line.numbers}")
            if qty is not None:
                qty_all += 1
                qty_ok += line.numbers.qty == qty
                if line.numbers.qty != qty:
                    notes.append(f"수량: {name} {item['v']} ≠ {line.numbers}")
        left = [line for j, line in enumerate(receipt.items) if j not in used]
        extra += len(left)
        notes += [f"더 나옴: {line.name} {line.numbers.amount}" for line in left]
        amounts = sum((line.numbers.amount or 0) - line.discount for line in receipt.items)
        sum_ok += receipt.total is not None and amounts == receipt.total
        if args.detail and notes:
            print(f"[{row['id']}] 총액 {receipt.total} 합 {amounts}")
            print("\n".join(f"  {note}" for note in notes))
    def rate(a: int, b: int) -> str:
        return f"{a / b:.1%} ({a}/{b})" if b else "-"
    print(f"{args.part} {len(rows)}장: 품목 찾음 {rate(found, total)}, 더 나온 것 {extra}, 금액 {rate(amount_ok, amount_all)}, "
          f"수량 {rate(qty_ok, qty_all)}, 품목 합 = 총액 {rate(sum_ok, len(rows))}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
