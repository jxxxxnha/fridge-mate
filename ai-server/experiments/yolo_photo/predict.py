"""학습한 YOLO로 사진에서 재료를 찾아 6-4 양식으로 낸다 (#255).

python predict.py --weights best.pt --score 점수.json --photos <사진 폴더> --out <저장소 밖 결과 폴더> --threads 4
"""

import argparse
import csv
import json
import sys
import threading
import time
from collections import Counter
from pathlib import Path

import psutil

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parents[1])]

from app.ingredients import default_units  # noqa: E402
from app.photo_prompt import parse_answer  # noqa: E402
from build_dataset import KOREAN  # noqa: E402


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser()
    for name in ("--weights", "--score", "--photos", "--out"):
        parser.add_argument(name, type=Path, required=True)
    parser.add_argument("--threads", type=int, default=4)
    args = parser.parse_args()
    if any((p / ".git").exists() for p in args.out.resolve().parents):
        raise SystemExit("결과는 저장소 밖에 저장한다")
    peak = [0]

    def watch():
        while True:
            peak[0] = max(peak[0], psutil.Process().memory_info().rss)
            time.sleep(0.05)

    threading.Thread(target=watch, daemon=True).start()
    import torch
    from PIL import Image, ImageOps
    from ultralytics import YOLO

    torch.set_num_threads(args.threads)
    report = json.loads(args.score.read_text(encoding="utf-8"))
    cut = report[report["고른 것"]]["검증"]["기준 점수"]
    started = time.perf_counter()
    model = YOLO(str(args.weights))
    model.predict(Image.new("RGB", (640, 640)), device="cpu", verbose=False)
    loading, units, meta = time.perf_counter() - started, dict(default_units()), []
    args.out.mkdir(parents=True, exist_ok=True)
    for path in sorted(p for p in args.photos.iterdir() if p.suffix.lower() in (".jpg", ".jpeg", ".png")):
        began = time.perf_counter()
        image = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
        boxes = model.predict(image, imgsz=640, conf=cut, device="cpu", verbose=False)[0].boxes
        found = [(KOREAN[model.names[int(c)]], float(s)) for c, s in zip(boxes.cls, boxes.conf)]
        best = {}
        for name, score in found:
            best[name] = max(score, best.get(name, 0))
        items = [{"raw_name": n, "is_food": True, "name": n, "quantity": k if units[n] == "개" else None, "unit": "개" if units[n] == "개" else None, "package_amount": None, "amount_unit": None, "date_text": None, "date_kind": None,
                  "expires_at": None, "needs_review": units[n] != "개" or best[n] < 0.5} for n, k in Counter(n for n, _ in found).items()]
        answer = parse_answer(json.dumps({"items": items}, ensure_ascii=False), units).result
        meta.append([path.stem, round(time.perf_counter() - began, 3), 0])
        (args.out / f"{path.stem}.json").write_text(answer.model_dump_json(indent=2), encoding="utf-8")
    with (args.out / "_meta.csv").open("w", encoding="utf-8", newline="") as file:
        csv.writer(file).writerows([["file", "seconds", "cost_usd"], *meta])
    print(f"{len(meta)}장, 기준 점수 {cut}, 불러오기 {loading:.1f}초, 장당 평균 {sum(m[1] for m in meta) / len(meta):.2f}초, 최대 {max(m[1] for m in meta):.2f}초, 최대 메모리 {peak[0] / 1e9:.2f}GB, 가중치 {args.weights.stat().st_size / 1e6:.1f}MB")


if __name__ == "__main__":
    main()
