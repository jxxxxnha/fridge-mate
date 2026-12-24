"""대상 재료 안에서만 여러 방법을 견준다 (#255).

사진 한 장에 재료가 하나 있으면 한 건으로 센다. 대상 밖 재료는 "대상 재료로 잘못 부른 것"만 센다.
python compare.py --truth <정답 폴더> --results <결과 모음 폴더> 방법1 방법2 ...
"""

import argparse
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

NAMES = ["양파", "감자", "당근", "대파", "마늘", "달걀", "두부", "오이", "애호박", "토마토"]


def read(path: Path) -> dict[str, dict]:
    if not path.exists():
        return {}
    items = [i for i in json.loads(path.read_text(encoding="utf-8"))["items"] if i.get("is_food", True)]
    return {i["name"]: i for i in items if i.get("name")}


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser()
    parser.add_argument("methods", nargs="+")
    parser.add_argument("--truth", type=Path, required=True)
    parser.add_argument("--results", type=Path, required=True)
    parser.add_argument("--names", nargs="+", default=NAMES)
    args = parser.parse_args()
    truth = {p.stem: read(p) for p in sorted(args.truth.glob("*.json"))}
    for group, stems in (("전체", list(truth)), ("종류가 둘 이상인 사진", [s for s in truth if len(json.loads((args.truth / f"{s}.json").read_text(encoding="utf-8"))["items"]) > 1])):
        print(f"\n### {group} ({len(stems)}장)\n\n| 방법 | 재현율 | 정밀도 | 개수 맞음 | 대상 재료가 없는 사진에서 잘못 부름 |\n|---|---|---|---|---|")
        for method in args.methods:
            hit = said = there = right = counted = clean = noisy = 0
            wrong, kinds = [], defaultdict(Counter)
            for s in stems:
                t, r = truth[s], read(args.results / method / f"{s}.json")
                want, got = set(t) & set(args.names), set(r) & set(args.names)
                hit, said, there = hit + len(want & got), said + len(got), there + len(want)
                for n in want:
                    kinds[n]["정답"] += 1
                    kinds[n]["찾음"] += n in got
                    if n in got and t[n].get("unit") == "개" and t[n].get("quantity"):
                        counted, right = counted + 1, right + (r[n].get("quantity") == t[n]["quantity"])
                wrong += [f"{s}:{n}" for n in got - want]
                if not want:
                    clean, noisy = clean + 1, noisy + bool(got)
            ratio = lambda a, b: f"{a / b:.0%} ({a}/{b})" if b else "-"  # noqa: E731
            print(f"| {method} | {ratio(hit, there)} | {ratio(hit, said)} | {ratio(right, counted)} | {noisy}/{clean} |")
            if group == "전체":
                kinds_text = ", ".join(f"{n} {kinds[n]['찾음']}/{kinds[n]['정답']}" for n in args.names if n in kinds)
                print(f"<!-- {method} 재료별 {kinds_text}. 틀린 것 {' '.join(wrong)} -->")


if __name__ == "__main__":
    main()
