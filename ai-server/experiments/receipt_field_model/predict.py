"""필드 모델이 붙인 상품명·단가·수량·금액·할인을 품목으로 묶어 6-4 양식으로 낸다 (#253).

재료 이름, 용량, 완제품 구분은 #252의 규칙(receipt_without_llm)을 그대로 쓴다. 그래서 #252와의 차이는 줄과 숫자를 찾는 방법뿐이다.
글자 상자는 이 컴퓨터 안에서만 읽는다. 결과에는 상품명, 숫자, 가게 이름, 날짜만 남는다.

python predict.py --model <모델 폴더>/model.pt --boxes <글자 상자 폴더> --out <저장소 밖 결과 폴더> [--labels <KORIE labels 폴더>]
"""

import argparse
import csv
import json
import re
import sys
import threading
import time
from collections import defaultdict
from pathlib import Path

import psutil
import torch

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / "receipt_without_llm")]

from data import load_split, read_page, spans  # noqa: E402
from extract import _check_size, _judge, _to_answer, dictionary, matcher  # noqa: E402
from layout import Line, Numbers, Receipt, clean_name, find_date  # noqa: E402
from model import FieldTagger  # noqa: E402
from train import encode, predict_tags, score  # noqa: E402

from app.privacy import mask_personal_info  # noqa: E402
from app.receipt_prompt import parse_answer  # noqa: E402


def load_model(path: Path):
    saved = torch.load(path, weights_only=True)
    model = FieldTagger(**saved["config"])
    model.load_state_dict(saved["state"])
    return model.eval(), saved["vocab"]


def number(text: str) -> int | None:
    digits = re.sub(r"\D", "", text.translate(str.maketrans("OoIl|", "00111")))
    return int(digits) if digits and len(digits) < 9 else None


def _numbers(price: int | None, qty: int | None, amount: int | None) -> Numbers:
    """단가 x 수량 = 금액으로 검산하고, 하나가 비면 채운다. 둘 다 있는데 어긋나면 단가와 금액을 믿는다."""
    if price and amount and amount % price == 0 and amount // price <= 50:
        return Numbers(price, amount // price, amount, True)
    if price and qty and amount is None:
        return Numbers(price, qty, price * qty, True)
    if amount and qty and price is None:
        return Numbers(None, qty, amount, True)
    return Numbers(price, qty, amount, False)


def assemble(chars: list[dict], tags: list[int]) -> dict:
    """읽는 차례대로 품목을 만든다. 숫자는 같은 줄의 상품명, 없으면 바로 위 상품명에 붙인다."""
    fields = [(chars[a]["line"], kind, "".join(ch["c"] + (" " if i + 1 < b and chars[i + 1]["box"] != ch["box"] else "") for i, ch in enumerate(chars[a:b], a)).strip()) for a, b, kind in sorted(spans(tags))]
    items: list[dict] = []
    by_line: dict[int, dict] = {}
    head = defaultdict(list)
    for line, kind, text in fields:
        if kind == "NAME":
            # 상품명이 다음 줄로 이어진 것은 라벨에서 한 덩어리다. 따로 나온 상품명은 새 품목이다
            items.append({"line": line, "NAME": text, "DISCOUNT": 0})
            by_line.setdefault(line, items[-1])
        elif kind in ("STORE", "TOTAL", "DATE"):
            head[kind].append(text)
    for line, kind, text in fields:
        if kind not in ("UNIT_PRICE", "QTY", "AMOUNT", "DISCOUNT"):
            continue
        above = [it for it in items if it["line"] <= line]
        target = by_line.get(line) or (above[-1] if above else None)
        value = number(text)
        if target is None or value is None:
            continue
        if kind == "DISCOUNT":
            target["DISCOUNT"] += value
        else:
            target.setdefault(kind, value)
    # 다이소처럼 이름 다음 줄에 상품 번호가 있는 가게. #252의 규칙이 번호 자릿수로 음식인지 가려서 함께 넘긴다
    text = defaultdict(str)
    for ch in chars:
        text[ch["line"]] += ch["c"]
    for it in items:
        code = next((m[1] for n in (it["line"], it["line"] + 1) if (n == it["line"] or n not in by_line) and (m := re.search(r"(?:^|\[)\W{0,3}(\d{4,14})(?=\]|\D|$)", text[n]))), "")
        it["CODE"] = code
    return {"items": items, **{k: v for k, v in head.items()}}


def to_answer(found: dict, fuzzy: str = "jamo") -> dict:
    store = mask_personal_info(found["STORE"][0]) if found.get("STORE") else None
    store = re.sub(r"^\s*(?:\(?주\)|㈜|유\))\s*", "", store).replace("_", " ").strip(" .:-") if store else None
    receipt = Receipt(store=store or None, date=find_date(found.get("DATE", [])), total=next((n for n in map(number, reversed(found.get("TOTAL", []))) if n), None), items=[])
    names, items = matcher(fuzzy), []
    for it in found["items"]:
        name, tax_free = clean_name(mask_personal_info(it["NAME"]))
        if not name:
            continue
        line = Line(name=name, numbers=_numbers(it.get("UNIT_PRICE"), it.get("QTY"), it.get("AMOUNT")), discount=it["DISCOUNT"], tax_free=tax_free, code=it["CODE"])
        items.append(_to_answer(line, _check_size(_judge(line, receipt, names), line)))
    return {"store_name": receipt.store, "purchased_at": receipt.date, "total_price": receipt.total, "items": items}


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--boxes", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--labels", type=Path, help="있으면 필드별 점수도 낸다")
    parser.add_argument("--threads", type=int, default=4)
    args = parser.parse_args()
    if any((p / ".git").exists() for p in args.out.resolve().parents):
        raise SystemExit("결과는 저장소 밖에 저장한다")
    torch.set_num_threads(args.threads)
    peak = [0]

    def watch():
        while True:
            peak[0] = max(peak[0], psutil.Process().memory_info().rss)
            time.sleep(0.05)

    threading.Thread(target=watch, daemon=True).start()
    model, vocab = load_model(args.model)
    matcher("jamo")
    args.out.mkdir(parents=True, exist_ok=True)
    meta, tagging = [], 0.0
    for path in sorted(args.boxes.glob("*.json")):
        page = json.loads(path.read_text(encoding="utf-8"))
        started = time.perf_counter()
        chars = read_page(page)
        tags = predict_tags(model, encode(chars, vocab)) if chars else []
        tagging += time.perf_counter() - started
        parsed = parse_answer(json.dumps(to_answer(assemble(chars, tags)), ensure_ascii=False), dictionary())
        meta.append({"file": path.stem, "seconds": round(time.perf_counter() - started, 4), "cost_usd": 0})
        (args.out / path.name).write_text(parsed.result.model_dump_json(indent=2), encoding="utf-8")
    with (args.out / "_meta.csv").open("w", encoding="utf-8", newline="") as file:
        writer = csv.DictWriter(file, ["file", "seconds", "cost_usd"])
        writer.writeheader()
        writer.writerows(meta)
    print(f"{len(meta)}장, 장당 {sum(m['seconds'] for m in meta) / len(meta) * 1000:.0f}ms (필드 분류 {tagging / len(meta) * 1000:.0f}ms), 최대 메모리 {peak[0] / 1e6:.0f}MB")
    if args.labels:
        rows = [(chars, tags) for _, chars, tags in load_split(args.boxes, args.labels) if chars]
        result = score([spans(t) for _, t in rows], [spans(predict_tags(model, encode(c, vocab))) for c, _ in rows])
        (args.out / "_필드점수.json").write_text(json.dumps(result, ensure_ascii=False, indent=1), encoding="utf-8")
        for kind, value in result.items():
            print(kind, value)


if __name__ == "__main__":
    main()
