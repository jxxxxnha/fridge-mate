"""LVIS v1 상자 라벨로 식재료 탐지 학습 자료를 만든다 (#255, #254의 조정용 사진과 #257 학습 사진도 여기서 나온다). 코랩에서 돌린다.

- 라벨: LVIS v1 (CC BY 4.0). 사진: COCO 2017 (플리커 사진. 장마다 라이선스가 다르다)
- 사진은 라이선스가 CC BY 2.0(4), CC BY-SA 2.0(5), 알려진 저작권 제한 없음(7), 미국 정부 저작물(8)인 것만 쓴다.
  비상업(NC)과 변경 금지(ND)는 뺀다. 사진마다 플리커 주소와 라이선스를 sources.csv에 남긴다.
- 나누기: LVIS train의 사진을 번호로 85:15로 나눠 학습(train)·검증(val), LVIS val의 사진은 상자 평가(test)에만 쓴다. LVIS train과 val은 사진이 겹치지 않는다.

python prepare_lvis.py --lvis lvis --out data
"""

import argparse
import collections
import csv
import hashlib
import json
import re
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

# LVIS 이름 → 식재료 사전 이름. 앞의 10개가 YOLO 대상이다
TARGETS = {"onion": "양파", "potato": "감자", "carrot": "당근", "green_onion": "대파", "garlic": "마늘", "egg": "달걀", "bean_curd": "두부", "cucumber": "오이", "zucchini": "애호박", "tomato": "토마토"}
LICENSES = {4: "CC BY 2.0", 5: "CC BY-SA 2.0", 7: "No known copyright restrictions", 8: "United States Government Work"}


def load(path: Path) -> dict:
    # 윤곽선(segmentation)이 파일 대부분이라 읽기 전에 지운다. 코랩 메모리(12GB)를 넘지 않게 한다
    raw = re.sub(rb'"segmentation": \[\[.*?\]\],? ?', b"", path.read_bytes())
    return json.loads(raw)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--lvis", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--cap", type=int, default=900, help="재료 하나에 쓰는 학습 사진 수 한도")
    parser.add_argument("--negatives", type=int, default=500, help="대상 재료가 없다고 확인된 음식·부엌 사진 수")
    parser.add_argument("--count-only", action="store_true")
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    index, stats = [], {}
    for part in ("train", "val"):
        data = load(args.lvis / f"lvis_v1_{part}.json")
        cats = {c["id"]: c["name"] for c in data["categories"]}
        names = {v: k for k, v in cats.items()}
        if part == "train":
            (args.out / "lvis_categories.json").write_text(json.dumps({c["name"]: [c["synset"], c["image_count"], c.get("def", "")] for c in data["categories"]}, ensure_ascii=False), encoding="utf-8")
        target_ids = {names[n]: n for n in TARGETS if n in names}
        boxes = collections.defaultdict(list)
        for a in data["annotations"]:
            boxes[a["image_id"]].append((a["category_id"], [round(v, 1) for v in a["bbox"]]))
        images = [i for i in data["images"] if i.get("license") in LICENSES]
        stats[part] = {"사진": len(data["images"]), "라이선스 맞는 사진": len(images)}
        wanted = collections.defaultdict(list)
        negatives = []
        for image in sorted(images, key=lambda i: hashlib.md5(str(i["id"]).encode()).hexdigest()):
            have = {c for c, _ in boxes[image["id"]]}
            for c in have & set(target_ids):
                wanted[target_ids[c]].append(image)
            # 대상 재료가 하나도 없고, 음식·부엌 물건이 있으며, 대상 재료 가운데 둘 이상은 없다고 확인된 사진
            if not have & set(target_ids) and len(set(image["neg_category_ids"]) & set(target_ids)) >= 1 and len(have) >= 2:
                negatives.append(image)
        stats[part]["재료별 사진"] = {TARGETS[n]: len(v) for n, v in wanted.items()}
        cap = args.cap if part == "train" else args.cap // 5
        chosen = {i["id"]: i for v in wanted.values() for i in v[:cap]}
        chosen |= {i["id"]: i for i in negatives[: args.negatives if part == "train" else args.negatives // 5]}
        for image in chosen.values():
            split = "test" if part == "val" else ("val" if int(hashlib.md5(f"s{image['id']}".encode()).hexdigest(), 16) % 100 < 15 else "train")
            index.append({"id": image["id"], "split": split, "url": image["coco_url"], "flickr": image.get("flickr_url"), "license": LICENSES[image["license"]], "size": [image["width"], image["height"]],
                          "boxes": [[cats[c], *b] for c, b in boxes[image["id"]]], "neg": [cats[c] for c in image["neg_category_ids"]], "not_exhaustive": [cats[c] for c in image["not_exhaustive_category_ids"]]})
        del data, boxes
    count = collections.Counter((r["split"], TARGETS[n]) for r in index for n in {b[0] for b in r["boxes"]} & set(TARGETS))
    objects = collections.Counter((r["split"], TARGETS[b[0]]) for r in index for b in r["boxes"] if b[0] in TARGETS)
    stats["고른 사진"] = dict(collections.Counter(r["split"] for r in index))
    stats["재료별 [사진, 상자]"] = {s: {k: [count[s, k], objects[s, k]] for k in TARGETS.values()} for s in ("train", "val", "test")}
    (args.out / "stats.json").write_text(json.dumps(stats, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps(stats, ensure_ascii=False))
    if args.count_only:
        return
    assert len({r["id"] for r in index}) == len(index)
    (args.out / "images").mkdir(exist_ok=True)

    def fetch(row):
        path = args.out / "images" / f"{row['id']:012d}.jpg"
        if not path.exists():
            for attempt in range(3):
                try:
                    path.write_bytes(urllib.request.urlopen(row["url"], timeout=30).read())
                    break
                except OSError:
                    if attempt == 2:
                        return row["id"]

    with ThreadPoolExecutor(16) as pool:
        failed = {i for i in pool.map(fetch, index) if i}
    index = [r for r in index if r["id"] not in failed]
    (args.out / "index.jsonl").write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in index), encoding="utf-8")
    with (args.out / "sources.csv").open("w", encoding="utf-8", newline="") as file:
        writer = csv.writer(file)
        writer.writerow(["id", "split", "license", "flickr_url", "coco_url"])
        writer.writerows([r["id"], r["split"], r["license"], r["flickr"], r["url"]] for r in index)
    print("받은 사진", len(index), "못 받음", len(failed))


if __name__ == "__main__":
    main()
