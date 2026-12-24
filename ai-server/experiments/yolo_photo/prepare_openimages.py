"""Open Images V7에서 LVIS에 모자란 재료의 사진과 상자를 더 받는다 (#255). 코랩에서 돌린다.

- 상자: CC BY 4.0, 사진: 배포처가 CC BY 2.0으로 적어 둔 플리커 사진. 사진 목록의 License 칸이 CC BY 2.0인 것만 쓴다.
- Open Images는 사진에 있다고 확인한 물건에만 상자를 그린다. 양파·마늘·대파는 상자 종류에 없어서, 사진에 있어도 라벨이 없다.
  그래서 이 자료를 섞은 모델과 안 섞은 모델을 LVIS 검증 자료로 비교해 고른다.
- train 사진은 학습에, validation·test 사진은 보조 평가에만 쓴다.

python prepare_openimages.py --out /content/oi_data
"""

import argparse
import collections
import csv
import json
import random
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

BASE = "https://storage.googleapis.com/openimages"
FILES = {
    "train": (f"{BASE}/v6/oidv6-train-annotations-bbox.csv", f"{BASE}/2018_04/train/train-images-boxable-with-rotation.csv"),
    "validation": (f"{BASE}/v5/validation-annotations-bbox.csv", f"{BASE}/2018_04/validation/validation-images-with-rotation.csv"),
    "test": (f"{BASE}/v5/test-annotations-bbox.csv", f"{BASE}/2018_04/test/test-images-with-rotation.csv"),
}
CLASSES = {"/m/05vtc": "potato", "/m/0fj52s": "carrot", "/m/033cnk": "egg", "/m/015x4r": "cucumber", "/m/027pcv": "zucchini", "/m/07j87": "tomato"}


def rows(url):
    with urllib.request.urlopen(url, timeout=120) as reply:
        yield from csv.DictReader(line.decode("utf-8") for line in reply)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--cap", type=int, default=350, help="재료 하나에 쓰는 학습 사진 수 한도")
    args = parser.parse_args()
    (args.out / "images").mkdir(parents=True, exist_ok=True)
    index = []
    for part, (boxes_url, images_url) in FILES.items():
        boxes = collections.defaultdict(list)
        for r in rows(boxes_url):
            if r["LabelName"] in CLASSES:
                boxes[r["ImageID"]].append((CLASSES[r["LabelName"]], *(float(r[k]) for k in ("XMin", "YMin", "XMax", "YMax")), r["IsGroupOf"] == "1", r["IsDepiction"] == "1"))
        # 여러 개를 한 상자로 묶은 것(IsGroupOf)이나 그림·모형이 든 사진은 하나씩 세는 기준과 달라서 뺀다
        clean = {i: b for i, b in boxes.items() if not any(x[5] or x[6] for x in b)}
        by_class = collections.defaultdict(list)
        for i, b in clean.items():
            for name in {x[0] for x in b}:
                by_class[name].append(i)
        chosen = set()
        for name, ids in sorted(by_class.items(), key=lambda t: len(t[1])):
            random.Random(255).shuffle(ids)
            limit = args.cap if part == "train" else 60
            have = sum(i in chosen for i in ids)
            chosen |= set([i for i in ids if i not in chosen][: max(0, limit - have)])
        for r in rows(images_url):
            if r["ImageID"] in chosen and r["License"].startswith("https://creativecommons.org/licenses/by/2.0"):
                index.append({"id": r["ImageID"], "part": part, "split": "train" if part == "train" else "test", "license": "CC BY 2.0", "author": r["Author"], "flickr": r["OriginalLandingURL"],
                              "rotation": r.get("Rotation") or "", "boxes": [list(x[:5]) for x in clean[r["ImageID"]]]})
        print(part, "상자 있는 사진", len(boxes), "묶음·그림 뺀 것", len(clean), {k: len(v) for k, v in by_class.items()}, "고른 것", len(chosen), flush=True)

    def fetch(r):
        path = args.out / "images" / f"{r['id']}.jpg"
        if not path.exists():
            for attempt in range(3):
                try:
                    path.write_bytes(urllib.request.urlopen(f"https://s3.amazonaws.com/open-images-dataset/{r['part']}/{r['id']}.jpg", timeout=40).read())
                    break
                except OSError:
                    if attempt == 2:
                        return r["id"]

    with ThreadPoolExecutor(12) as pool:
        failed = {i for i in pool.map(fetch, index) if i}
    index = [r for r in index if r["id"] not in failed and r["rotation"] in ("", "0", "0.0")]  # 돌아간 사진은 상자 기준이 헷갈려서 뺀다
    (args.out / "index.jsonl").write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in index), encoding="utf-8")
    count = {s: dict(collections.Counter(n for r in index if r["split"] == s for n in {b[0] for b in r["boxes"]})) for s in ("train", "test")}
    (args.out / "stats.json").write_text(json.dumps(count, ensure_ascii=False), encoding="utf-8")
    print("받은 사진", len(index), "못 받음", len(failed), count)


if __name__ == "__main__":
    main()
