"""조정용 공개 사진(LVIS)으로 점수 문턱값과 겹침 기준을 고른다 (#254). 평가용 사진 51장은 쓰지 않는다.

정밀도는 두 가지로 센다.
- 느슨한 정밀도: LVIS가 "없다"고 확인한 종류를 찾았을 때만 틀림으로 센다. 확인한 종류가 적어서 실제보다 높게 나온다.
- 엄격한 정밀도: 라벨에 없는 재료 이름은 모두 틀림으로 센다. 라벨이 빠진 재료도 틀림이 되어 실제보다 낮게 나온다.
없는 재료를 냉장고에 넣는 것이 더 나빠서 엄격한 정밀도로 낸 F1이 가장 높은 값을 고른다. 사진의 60%로 고르고 나머지 40%로 값이 비슷한지 본다.
python tune.py --boxes <상자 폴더> --truth <truth.json> [--save]
"""

import argparse
import itertools
import json
from collections import Counter
from pathlib import Path

from to_results import NOT_IN_DICTIONARY, SETTINGS, clean
from tuning_photos import TO_NAMES


def measure(pages: dict, truth: dict, ids: list[str], threshold: float, iou: float) -> dict:
    hit = missed = wrong = strict = counted = close = 0
    for i in ids:
        found = Counter(b["name"] for b in clean(pages[i], threshold, iou))
        there = Counter(b[0] for b in truth[i]["boxes"])
        for kind in there:
            n = sum(found[x] for x in TO_NAMES[kind])
            hit, missed = hit + (n > 0), missed + (n == 0)
            if n and kind not in truth[i]["not_exhaustive"] and there[kind] <= 6:
                counted, close = counted + 1, close + (n == there[kind])
        # 방울토마토를 찾았는데 토마토가 없다고 확인된 사진이면 틀린 것으로 센다
        wrong += sum(any(found[x] for x in TO_NAMES[kind]) for kind in truth[i]["neg"] if kind not in there)
        right = {x for kind in there for x in TO_NAMES[kind]}
        strict += sum(n not in right and n not in NOT_IN_DICTIONARY for n in found)
    loose, precision, recall = hit / max(1, hit + wrong), hit / max(1, hit + strict), hit / max(1, hit + missed)
    return {"threshold": threshold, "iou": iou, "느슨한 정밀도": round(loose, 3), "엄격한 정밀도": round(precision, 3), "재현율": round(recall, 3), "F1": round(2 * precision * recall / max(1e-9, precision + recall), 3), "개수 맞음(6개 이하)": f"{close}/{counted}"}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--boxes", type=Path, required=True)
    parser.add_argument("--truth", type=Path, required=True)
    parser.add_argument("--save", action="store_true")
    args = parser.parse_args()
    truth = json.loads(args.truth.read_text(encoding="utf-8"))
    pages = {p.stem: json.loads(p.read_text(encoding="utf-8"))["boxes"] for p in args.boxes.glob("*.json") if p.stem in truth}
    ids = sorted(pages)
    pick, check = [i for i in ids if int(i) % 5 < 3], [i for i in ids if int(i) % 5 >= 3]
    print("고르는 사진", len(pick), "확인하는 사진", len(check))
    rows = [measure(pages, truth, pick, t, 0.5) for t in (0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5)]
    for r in rows:
        print(r)
    best = max(rows, key=lambda r: r["F1"])["threshold"]
    print("겹침 기준")
    rows = [measure(pages, truth, pick, best, iou) for iou in (0.3, 0.4, 0.5, 0.6, 0.7)]
    for r in rows:
        print(r)
    top = max(r["F1"] for r in rows)
    iou = max((r for r in rows if r["F1"] >= top - 0.005), key=lambda r: int(r["개수 맞음(6개 이하)"].split("/")[0]))["iou"]
    print("고른 값", best, iou, "확인", measure(pages, truth, check, best, iou))
    if args.save:
        SETTINGS.write_text(json.dumps({"threshold": best, "iou": iou, "골라낸 자료": f"LVIS train 공개 사진 {len(pick)}장", "확인": measure(pages, truth, check, best, iou)}, ensure_ascii=False, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
