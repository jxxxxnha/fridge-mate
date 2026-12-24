"""detect.py가 저장한 상자를 겹침 정리하고 개수를 세어 6-4 양식으로 바꾼다 (#254).

문턱값과 겹침 기준은 tune.py가 조정용 사진으로 고른 값(settings.json)을 쓴다.
python to_results.py <상자 폴더> <결과 폴더>
"""

import csv
import json
import sys
from collections import defaultdict
from pathlib import Path

AI_SERVER = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(AI_SERVER))

from app.ingredients import default_units  # noqa: E402
from app.photo_prompt import parse_answer  # noqa: E402

SETTINGS = Path(__file__).parent / "settings.json"
# 사전에 없는 음식. 이름을 비워 "사전에 없음"으로 낸다
NOT_IN_DICTIONARY = {"빵", "케이크", "과자", "주스", "음료수", "잼", "통조림", "복숭아", "수박", "멜론", "라임", "올리브", "피클", "양념병"}


def overlap(a: list[float], b: list[float]) -> tuple[float, float]:
    """(겹친 넓이 / 합친 넓이, 겹친 넓이 / 작은 쪽 넓이)"""
    w, h = min(a[2], b[2]) - max(a[0], b[0]), min(a[3], b[3]) - max(a[1], b[1])
    if w <= 0 or h <= 0:
        return 0.0, 0.0
    size_a, size_b = (a[2] - a[0]) * (a[3] - a[1]), (b[2] - b[0]) * (b[3] - b[1])
    return w * h / (size_a + size_b - w * h), w * h / max(1e-6, min(size_a, size_b))


def clean(boxes: list[dict], threshold: float, iou: float) -> list[dict]:
    """점수가 높은 상자부터 남기고, 이름과 상관없이 많이 겹치는 상자는 버린다."""
    kept: list[dict] = []
    for box in sorted((b for b in boxes if b["score"] >= threshold), key=lambda b: -b["score"]):
        if all(overlap(box["box"], k["box"])[0] < iou for k in kept):
            kept.append(box)
    # 같은 이름의 상자를 둘 넘게 품은 큰 상자는 무더기를 한 번 더 센 것이라 버린다
    return [b for b in kept if sum(o is not b and o["name"] == b["name"] and overlap(b["box"], o["box"])[1] > 0.8 and _size(o) < _size(b) for o in kept) < 2]


def _size(box: dict) -> float:
    x0, y0, x1, y1 = box["box"]
    return (x1 - x0) * (y1 - y0)


def to_answer(boxes: list[dict], units: dict[str, str]) -> dict:
    groups = defaultdict(list)
    for b in boxes:
        groups[b["name"]].append(b["score"])
    items = []
    for label, scores in groups.items():
        known = label not in NOT_IN_DICTIONARY
        # 개로 세는 재료만 상자 수를 개수로 낸다. 잎채소, 고기, 병처럼 묶음이나 용량으로 재는 것은 모르니 비운다
        counted = known and units.get(label) == "개"
        items.append({"raw_name": label, "is_food": True, "name": label if known else None, "quantity": len(scores) if counted else None, "unit": "개" if counted else None,
                      "package_amount": None, "amount_unit": None, "date_text": None, "date_kind": None, "expires_at": None, "needs_review": not counted or max(scores) < 0.4})
    return {"items": items}


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    source, out = Path(sys.argv[1]), Path(sys.argv[2])
    if any((p / ".git").exists() for p in out.resolve().parents):
        raise SystemExit("결과는 저장소 밖에 저장한다")
    settings, units, meta = json.loads(SETTINGS.read_text(encoding="utf-8")), dict(default_units()), []
    out.mkdir(parents=True, exist_ok=True)
    for path in sorted(p for p in source.glob("*.json") if not p.name.startswith("_")):
        page = json.loads(path.read_text(encoding="utf-8"))
        answer = to_answer(clean(page["boxes"], settings["threshold"], settings["iou"]), units)
        (out / path.name).write_text(parse_answer(json.dumps(answer, ensure_ascii=False), units).result.model_dump_json(indent=2), encoding="utf-8")
        meta.append({"file": path.stem, "seconds": page["seconds"], "cost_usd": 0})
    with (out / "_meta.csv").open("w", encoding="utf-8", newline="") as file:
        writer = csv.DictWriter(file, ["file", "seconds", "cost_usd"])
        writer.writeheader()
        writer.writerows(meta)
    print(len(meta), "장 저장", settings)


if __name__ == "__main__":
    main()
