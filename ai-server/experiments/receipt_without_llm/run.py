"""LLM 없이 영수증 품목 뽑기 시험 (#252). 쓰는 법은 README.md.

가린 영수증 글자(.txt) 폴더를 읽어 6-4 양식 결과(<이름>.json)와 _meta.csv를 저장소 밖에 저장한다.
영수증 글자는 화면에 찍지 않는다. 외부 서비스를 부르지 않으니 비용은 0이다.
"""

import argparse
import csv
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from extract import DEFAULT_FUZZY, extract, matcher  # noqa: E402
from names import FUZZY_MODES  # noqa: E402

from app.privacy import mask_personal_info  # noqa: E402  (extract가 app 경로를 넣어 준다)


def outside_repo(path: Path) -> Path:
    path = path.resolve()
    # 옆에 있는 다른 워크트리나 원래 저장소도 막는다
    if any((folder / ".git").exists() for folder in (path, *path.parents)):
        raise SystemExit(f"저장소 안에는 두지 않는다 (영수증 글자가 들어 있다): {path}")
    return path


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="LLM 없이 영수증 품목 뽑기 (#252)")
    parser.add_argument("--ocr", type=Path, required=True, help="가린 영수증 글자(.txt) 폴더")
    parser.add_argument("--out", type=Path, required=True, help="결과 폴더 (저장소 밖)")
    parser.add_argument("--fuzzy", choices=FUZZY_MODES, default=DEFAULT_FUZZY, help="오타 보정 방식")
    args = parser.parse_args()

    ocr, out = outside_repo(args.ocr), outside_repo(args.out)
    texts = sorted(ocr.glob("*.txt"))
    if not texts:
        raise SystemExit(f"영수증 글자가 없다: {ocr}")
    out.mkdir(parents=True, exist_ok=True)
    matcher(args.fuzzy)  # 사전을 읽는 시간은 장마다 재는 시간에 넣지 않는다

    meta, failed, count = [], 0, 0
    for path in texts:
        target = out / f"{path.stem}.json"
        target.unlink(missing_ok=True)  # 전에 돌린 결과가 이번 결과로 채점되지 않게 한다
        # 이미 가린 글자가 들어오지만, 가리지 않은 폴더를 잘못 줘도 결과에 남지 않게 한 번 더 가린다
        text = mask_personal_info(path.read_text(encoding="utf-8-sig"))
        started = time.perf_counter()
        try:
            parsed = extract(text, args.fuzzy)
        except Exception as error:  # noqa: BLE001  한 장이 실패해도 나머지는 돌린다
            failed += 1
            # 오류 문구에 영수증 글자가 들어갈 수 있어 종류만 찍는다
            print(f"{path.stem}: 실패 - {type(error).__name__}")
            continue
        seconds = time.perf_counter() - started
        target.write_text(parsed.result.model_dump_json(indent=2), encoding="utf-8")
        meta.append({"file": path.stem, "seconds": f"{seconds:.5f}", "cost_usd": 0})
        count += len(parsed.result.items)
    with (out / "_meta.csv").open("w", encoding="utf-8", newline="") as file:
        writer = csv.DictWriter(file, ["file", "seconds", "cost_usd"])
        writer.writeheader()
        writer.writerows(meta)
    total = sum(float(row["seconds"]) for row in meta)
    print(f"{len(meta)}/{len(texts)}장 저장, 품목 {count}개, 장당 {total / max(len(meta), 1) * 1000:.1f}ms: {out}")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
