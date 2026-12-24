"""LVIS와 Open Images 자료를 YOLO 학습 폴더로 바꾼다 (#255).

- lvis: LVIS만. train·val·test 모두 LVIS
- mixed: LVIS train에 Open Images train을 더한다. val·test는 lvis와 같다
- oi_test: Open Images validation·test 사진. 양파·마늘·대파는 라벨이 없어서 나머지 재료만 본다
같은 장면이 학습과 평가에 나뉘지 않게, 사진을 작게 줄인 지문(dHash)이 거의 같은 사진은 한 묶음으로 본다. 묶음이 나뉘면 학습 쪽을 뺀다.

python build_dataset.py --lvis /content/lvis_data --oi /content/oi_data --out /content/yolo
"""

import argparse
import collections
import json
from pathlib import Path

import numpy as np
from PIL import Image

# 두부(bean_curd)는 사용 조건이 맞는 사진이 너무 적으면 뺀다
CLASSES = ["onion", "potato", "carrot", "green_onion", "garlic", "egg", "cucumber", "zucchini", "tomato"]
KOREAN = {"onion": "양파", "potato": "감자", "carrot": "당근", "green_onion": "대파", "garlic": "마늘", "egg": "달걀", "cucumber": "오이", "zucchini": "애호박", "tomato": "토마토", "bean_curd": "두부"}


def fingerprint(path: Path) -> int:
    small = np.asarray(Image.open(path).convert("L").resize((9, 8)), dtype=np.int16)
    return int("".join("1" if v else "0" for v in (small[:, 1:] > small[:, :-1]).ravel()), 2)


def main() -> None:
    parser = argparse.ArgumentParser()
    for name in ("--lvis", "--oi", "--out"):
        parser.add_argument(name, type=Path, required=True)
    args = parser.parse_args()
    read = lambda p: [json.loads(line) for line in (p / "index.jsonl").read_text(encoding="utf-8").splitlines()]  # noqa: E731
    rows = []
    for r in read(args.lvis):
        w, h = r["size"]
        boxes = [(b[0], (b[1] + b[3] / 2) / w, (b[2] + b[4] / 2) / h, b[3] / w, b[4] / h) for b in r["boxes"] if b[0] in CLASSES]
        rows.append({"path": args.lvis / "images" / f"{r['id']:012d}.jpg", "source": "lvis", "split": r["split"], "boxes": boxes})
    for r in read(args.oi):
        boxes = [(b[0], (b[1] + b[3]) / 2, (b[2] + b[4]) / 2, b[3] - b[1], b[4] - b[2]) for b in r["boxes"] if b[0] in CLASSES]
        rows.append({"path": args.oi / "images" / f"{r['id']}.jpg", "source": "oi", "split": "train" if r["split"] == "train" else "oi_test", "boxes": boxes})
    for r in rows:
        r["hash"] = fingerprint(r["path"])
    held = np.array([r["hash"] for r in rows if r["split"] != "train"], dtype=np.uint64)
    kept, dropped = [], 0
    for r in rows:
        if r["split"] == "train" and min(int(v).bit_count() for v in (held ^ np.uint64(r["hash"])).tolist()) <= 4:
            dropped += 1
            continue
        kept.append(r)
    for r in kept:
        folder = args.out / f"{r['source']}_{r['split']}"
        (folder / "images").mkdir(parents=True, exist_ok=True)
        (folder / "labels").mkdir(exist_ok=True)
        link = folder / "images" / r["path"].name
        if not link.exists():
            try:
                link.symlink_to(r["path"].resolve())
            except OSError:  # 윈도우는 권한이 없으면 심볼릭 링크를 못 만든다
                link.hardlink_to(r["path"].resolve())
        (folder / "labels" / f"{r['path'].stem}.txt").write_text("".join(f"{CLASSES.index(b[0])} " + " ".join(f"{min(1, max(0, v)):.6f}" for v in b[1:]) + "\n" for b in r["boxes"]))
    names = "\n".join(f"  {i}: {n}" for i, n in enumerate(CLASSES))
    sets = {"lvis": (["lvis_train"], "lvis_val", "lvis_test"), "mixed": (["lvis_train", "oi_train"], "lvis_val", "lvis_test"), "oi_test": (["lvis_train"], "oi_oi_test", "oi_oi_test")}
    for name, (train, val, test) in sets.items():
        (args.out / f"{name}.yaml").write_text(encoding="utf-8", data=f"path: {args.out.resolve().as_posix()}\ntrain: [{', '.join(t + '/images' for t in train)}]\nval: {val}/images\ntest: {test}/images\nnames:\n{names}\n")
    table = {}
    for r in kept:
        key = f"{r['source']}_{r['split']}"
        t = table.setdefault(key, {"사진": 0, "재료 없는 사진": 0, **{KOREAN[c]: [0, 0] for c in CLASSES}})
        t["사진"] += 1
        t["재료 없는 사진"] += not r["boxes"]
        for c, n in collections.Counter(b[0] for b in r["boxes"]).items():
            t[KOREAN[c]][0] += 1
            t[KOREAN[c]][1] += n
    (args.out / "수량.json").write_text(json.dumps({"겹쳐서 뺀 학습 사진": dropped, "나눔별": table}, ensure_ascii=False, indent=1), encoding="utf-8")
    print("겹쳐서 뺀 학습 사진", dropped, json.dumps(table, ensure_ascii=False))


if __name__ == "__main__":
    main()
