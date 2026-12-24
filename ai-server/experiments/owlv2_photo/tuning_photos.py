"""OWLv2 문턱값을 정할 공개 사진을 LVIS train에서 고른다 (#254). 평가용 사진 51장과 겹치지 않는다.

LVIS는 사진마다 "있다"와 "없다"를 확인한 종류가 정해져 있다. 그 안에서만 맞고 틀림을 센다.
사진은 CC BY·CC BY-SA·제한 없음·미국 정부 저작물만 쓴다.
python tuning_photos.py --lvis <라벨 폴더> --out <저장소 밖 폴더> --count 200
"""

import argparse
import csv
import hashlib
import json
import re
import urllib.request
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

LICENSES = {4: "CC BY 2.0", 5: "CC BY-SA 2.0", 7: "No known copyright restrictions", 8: "United States Government Work"}
# LVIS 종류 → 우리 이름. 종류가 넓어서 이름이 여럿일 수 있는 것은 어느 쪽이든 맞은 것으로 본다
TO_NAMES = {
    "apple": ["사과"], "asparagus": ["아스파라거스"], "avocado": ["아보카도"], "banana": ["바나나"], "bean_curd": ["두부"], "bell_pepper": ["파프리카", "피망"], "blueberry": ["블루베리"], "broccoli": ["브로콜리"],
    "butter": ["버터"], "cabbage": ["양배추", "배추"], "carrot": ["당근"], "cauliflower": ["콜리플라워"], "celery": ["샐러리"], "cherry": ["체리"], "edible_corn": ["옥수수"], "cucumber": ["오이"], "egg": ["달걀"],
    "eggplant": ["가지"], "garlic": ["마늘"], "ginger": ["생강"], "grape": ["포도"], "green_bean": ["그린빈스"], "green_onion": ["대파", "쪽파"], "ham": ["햄"], "honey": ["꿀"], "kiwi_fruit": ["키위"], "lemon": ["레몬"],
    "lettuce": ["상추", "양상추"], "milk": ["우유"], "mushroom": ["양송이버섯", "느타리버섯", "새송이버섯", "표고버섯", "팽이버섯"], "onion": ["양파"], "orange_(fruit)": ["오렌지"], "pear": ["배"], "pea_(food)": ["완두콩"],
    "pineapple": ["파인애플"], "potato": ["감자"], "prawn": ["새우"], "sausage": ["소시지"], "strawberry": ["딸기"], "sweet_potato": ["고구마"], "tomato": ["토마토", "방울토마토"], "yogurt": ["요거트"], "zucchini": ["애호박"],
}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--lvis", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--count", type=int, default=200)
    args = parser.parse_args()
    data = json.loads(re.sub(rb'"segmentation": \[\[.*?\]\],? ?', b"", (args.lvis / "lvis_v1_train.json").read_bytes()))
    names = {c["id"]: c["name"] for c in data["categories"]}
    missing = set(TO_NAMES) - set(names.values())
    print("LVIS에 없는 종류", missing)
    boxes = defaultdict(list)
    for a in data["annotations"]:
        if names[a["category_id"]] in TO_NAMES:
            boxes[a["image_id"]].append([names[a["category_id"]], *a["bbox"]])
    images = sorted((i for i in data["images"] if i["license"] in LICENSES and boxes.get(i["id"])), key=lambda i: hashlib.md5(f"254{i['id']}".encode()).hexdigest())
    # 드문 종류부터 돌아가며 한 장씩 골라 한쪽으로 쏠리지 않게 한다
    by_name = defaultdict(list)
    for i in images:
        for n in {b[0] for b in boxes[i["id"]]}:
            by_name[n].append(i)
    chosen, at = {}, 0
    while len(chosen) < args.count and at < 100:
        for n in sorted(by_name, key=lambda n: len(by_name[n])):
            if at < len(by_name[n]) and len(chosen) < args.count:
                chosen.setdefault(by_name[n][at]["id"], by_name[n][at])
        at += 1
    (args.out / "photos").mkdir(parents=True, exist_ok=True)

    def fetch(image):
        path = args.out / "photos" / f"{image['id']:012d}.jpg"
        if not path.exists():
            path.write_bytes(urllib.request.urlopen(image["coco_url"], timeout=40).read())

    with ThreadPoolExecutor(12) as pool:
        list(pool.map(fetch, chosen.values()))
    truth = {f"{k:012d}": {"boxes": boxes[k], "neg": [names[c] for c in i["neg_category_ids"] if names[c] in TO_NAMES], "not_exhaustive": [names[c] for c in i["not_exhaustive_category_ids"]]} for k, i in chosen.items()}
    (args.out / "truth.json").write_text(json.dumps(truth, ensure_ascii=False), encoding="utf-8")
    with (args.out / "sources.csv").open("w", encoding="utf-8", newline="") as file:
        csv.writer(file).writerows([["id", "license", "flickr_url", "coco_url"], *([i["id"], LICENSES[i["license"]], i.get("flickr_url"), i["coco_url"]] for i in chosen.values())])
    print("고른 사진", len(chosen), {n: sum(any(b[0] == n for b in boxes[k]) for k in chosen) for n in by_name})


if __name__ == "__main__":
    main()
