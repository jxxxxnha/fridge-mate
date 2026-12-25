"""LVIS 상자 라벨을 서비스 사진 답 모양(JSON)으로 바꿔 LoRA 학습 자료를 만든다 (#257). 코랩에서 돌린다.

- 사진: COCO 가운데 CC BY·CC BY-SA·제한 없음·미국 정부 저작물만. 라벨: LVIS v1 (CC BY 4.0)
- 답: 라벨에서 자동으로 만들었고 사람이 검수하지 않았다. 다른 모델의 답은 쓰지 않는다.
- LVIS 라벨에는 포장지 용량과 소비기한이 없다. 답에서 모두 비워 두므로 이 학습으로 좋아졌는지는 확인할 수 없다.
- LVIS는 사진마다 일부 종류만 라벨을 붙인다. 사진에 있는데 답에 빠진 음식이 있을 수 있다.
- 평가용 사진 51장은 쓰지 않는다. 줄인 사진의 지문(dHash)으로 겹치는지도 확인한다.
- LVIS train 사진에서 학습·검증을, LVIS val 사진에서 보조 평가를 뽑는다. 두 묶음은 사진이 겹치지 않는다.

python make_train.py --lvis /content/lvis --prompt inputs/photo.jsonl --exclude photos51 --out /content/photo_sft
"""

import argparse
import csv
import hashlib
import json
import random
import re
import urllib.request
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image

LICENSES = {4: "CC BY 2.0", 5: "CC BY-SA 2.0", 7: "No known copyright restrictions", 8: "United States Government Work"}
# LVIS 종류 → (사전 이름, 개수로 세는지, 이름이 여럿일 수 있어 확인이 필요한지)
KNOWN = {
    "apple": ("사과", 1, 0), "asparagus": ("아스파라거스", 0, 0), "avocado": ("아보카도", 1, 0), "banana": ("바나나", 1, 0), "bean_curd": ("두부", 0, 0), "bell_pepper": ("파프리카", 1, 1), "blueberry": ("블루베리", 0, 0),
    "broccoli": ("브로콜리", 1, 0), "butter": ("버터", 0, 0), "carrot": ("당근", 1, 0), "cauliflower": ("콜리플라워", 1, 0), "celery": ("샐러리", 0, 0), "cherry": ("체리", 0, 0), "edible_corn": ("옥수수", 1, 0),
    "cucumber": ("오이", 1, 0), "egg": ("달걀", 1, 0), "eggplant": ("가지", 1, 0), "garlic": ("마늘", 0, 0), "ginger": ("생강", 0, 0), "grape": ("포도", 0, 0), "green_bean": ("그린빈스", 0, 0), "green_onion": ("대파", 1, 1),
    "ham": ("햄", 0, 0), "honey": ("꿀", 0, 0), "kiwi_fruit": ("키위", 1, 0), "lemon": ("레몬", 1, 0), "lettuce": ("상추", 0, 1), "milk": ("우유", 0, 0), "mushroom": ("양송이버섯", 0, 1), "octopus_(food)": ("문어", 0, 0),
    "onion": ("양파", 1, 0), "orange_(fruit)": ("오렌지", 1, 0), "pear": ("배", 1, 0), "pea_(food)": ("완두콩", 0, 0), "pineapple": ("파인애플", 1, 0), "potato": ("감자", 1, 0), "prawn": ("새우", 0, 0), "salmon_(food)": ("연어", 0, 0),
    "sausage": ("소시지", 0, 0), "strawberry": ("딸기", 0, 0), "sweet_potato": ("고구마", 1, 0), "tomato": ("토마토", 1, 1), "yogurt": ("요거트", 0, 0), "zucchini": ("애호박", 1, 0),
}
OTHER = {
    "bagel": "베이글", "blackberry": "블랙베리", "bread": "빵", "bun": "번 빵", "brussels_sprouts": "방울양배추", "artichoke": "아티초크", "cake": "케이크", "cantaloup": "멜론", "coconut": "코코넛", "cookie": "쿠키",
    "doughnut": "도넛", "fig_(fruit)": "무화과", "jam": "잼", "lime": "라임", "melon": "멜론", "muffin": "머핀", "papaya": "파파야", "peach": "복숭아", "persimmon": "감", "pickle": "피클", "pizza": "피자",
    "pop_(soda)": "탄산음료", "pumpkin": "호박", "radish": "래디시", "raspberry": "라즈베리", "sandwich": "샌드위치", "turnip": "순무", "watermelon": "수박", "fruit_juice": "과일 주스",
}


def answer(kinds: Counter, not_exhaustive: set[str]) -> str:
    items = []
    for kind, n in kinds.most_common():
        if kind in KNOWN:
            name, counted, unsure = KNOWN[kind]
            raw = name
        else:
            name, counted, unsure, raw = None, 1 if kind not in ("bread", "jam", "fruit_juice") else 0, 0, OTHER[kind]
        # 라벨이 다 붙지 않은 종류와 너무 많은 것은 개수를 모른다고 답하게 한다
        quantity = n if counted and kind not in not_exhaustive and n <= 12 else None
        items.append({"raw_name": raw, "is_food": True, "name": name, "quantity": quantity, "unit": "개" if quantity else None, "package_amount": None, "amount_unit": None, "date_text": None, "date_kind": None,
                      "expires_at": None, "needs_review": bool(unsure or quantity is None)})
    return json.dumps({"items": items}, ensure_ascii=False)


def fingerprint(path: Path) -> int:
    small = np.asarray(Image.open(path).convert("L").resize((9, 8)), dtype=np.int16)
    return int("".join("1" if v else "0" for v in (small[:, 1:] > small[:, :-1]).ravel()), 2)


def main() -> None:
    parser = argparse.ArgumentParser()
    for name in ("--lvis", "--prompt", "--exclude", "--out"):
        parser.add_argument(name, type=Path, required=True)
    parser.add_argument("--train", type=int, default=600)
    parser.add_argument("--val", type=int, default=50)
    parser.add_argument("--test", type=int, default=60)
    args = parser.parse_args()
    prompt = json.loads(args.prompt.read_text(encoding="utf-8").splitlines()[0])["prompt"]
    (args.out / "images").mkdir(parents=True, exist_ok=True)
    chosen = []
    for part, want in (("val", args.test), ("train", args.train + args.val)):
        data = json.loads(re.sub(rb'"segmentation": \[\[.*?\]\],? ?', b"", (args.lvis / f"lvis_v1_{part}.json").read_bytes()))
        names = {c["id"]: c["name"] for c in data["categories"]}
        print(part, "LVIS에 없는 이름", (set(KNOWN) | set(OTHER)) - set(names.values()))
        boxes = defaultdict(list)
        for a in data["annotations"]:
            if names[a["category_id"]] in KNOWN or names[a["category_id"]] in OTHER:
                boxes[a["image_id"]].append((names[a["category_id"]], a["bbox"][2] * a["bbox"][3]))
        ready = []
        for i in data["images"]:
            found = boxes.get(i["id"])
            if i["license"] not in LICENSES or not found or not any(n in KNOWN for n, _ in found):
                continue
            # 음식이 사진의 8%를 넘는 것만. 멀리 조그맣게 찍힌 접시 사진은 우리 쓰임과 다르다
            if sum(s for _, s in found) / (i["width"] * i["height"]) < 0.08:
                continue
            ready.append((i, Counter(n for n, _ in found), {names[c] for c in i["not_exhaustive_category_ids"]}))
        ready.sort(key=lambda r: hashlib.md5(f"257{r[0]['id']}".encode()).hexdigest())
        # 흔한 재료(당근, 브로콜리, 바나나)로 쏠리지 않게 드문 종류부터 한 장씩 돌아가며 고른다
        lanes = defaultdict(list)
        for r in ready:
            for n in r[1]:
                if n in KNOWN:
                    lanes[n].append(r)
        picked, at = {}, 0
        while len(picked) < want and at < 200:
            for n in sorted(lanes, key=lambda n: len(lanes[n])):
                if at < len(lanes[n]) and len(picked) < want:
                    picked.setdefault(lanes[n][at][0]["id"], lanes[n][at])
            at += 1
        rows = list(picked.values())
        random.Random(257).shuffle(rows)
        print(part, "조건에 맞는 사진", len(ready), "고른 것", len(rows), flush=True)
        for k, (image, kinds, partial) in enumerate(rows):
            chosen.append({"split": "test" if part == "val" else ("val" if k < args.val else "train"), "image": image, "kinds": kinds, "answer": answer(kinds, partial)})
        del data, boxes

    def fetch(row):
        path = args.out / "images" / f"{row['image']['id']:012d}.jpg"
        if not path.exists():
            path.write_bytes(urllib.request.urlopen(row["image"]["coco_url"], timeout=40).read())

    with ThreadPoolExecutor(12) as pool:
        list(pool.map(fetch, chosen))
    held = [fingerprint(p) for p in args.exclude.iterdir() if p.suffix.lower() in (".jpg", ".jpeg", ".png")]
    nearest = min((mark ^ h).bit_count() for r in chosen for mark in [fingerprint(args.out / "images" / f"{r['image']['id']:012d}.jpg")] for h in held)
    print("평가용", len(held), "장과 가장 비슷한 사진의 지문 차이(64칸 중)", nearest)
    if nearest <= 4:
        raise SystemExit("평가용 사진과 거의 같은 사진이 있다")
    for split in ("train", "val", "test"):
        rows = [r for r in chosen if r["split"] == split]
        (args.out / f"photo_{split}.jsonl").write_text("".join(json.dumps({"id": f"L{r['image']['id']:012d}", "prompt": prompt, "image": f"{r['image']['id']:012d}.jpg", "answer": r["answer"]}, ensure_ascii=False) + "\n" for r in rows), encoding="utf-8")
        kinds = Counter(n for r in rows for n in r["kinds"])
        print(split, len(rows), "장, 품목", sum(len(r["kinds"]) for r in rows), kinds.most_common(50))
    with (args.out / "sources.csv").open("w", encoding="utf-8", newline="") as file:
        csv.writer(file).writerows([["id", "split", "license", "flickr_url", "coco_url"], *([r["image"]["id"], r["split"], LICENSES[r["image"]["license"]], r["image"].get("flickr_url"), r["image"]["coco_url"]] for r in chosen)])


if __name__ == "__main__":
    main()
