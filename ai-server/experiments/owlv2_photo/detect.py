"""OWLv2로 사진에서 식재료를 찾아 상자를 저장한다 (#254). 이름, 문턱값, 개수는 to_results.py가 나중에 정한다.

검색어 글자는 한 번만 숫자로 바꿔 두고 모든 사진에 다시 쓴다. 외부 모델 API를 부르지 않는다.
python detect.py --photos <사진 폴더> --out <저장소 밖 폴더> [--threads 8] [--limit 5]
"""

import argparse
import csv
import json
import threading
import time
from pathlib import Path

import psutil
import torch
from PIL import Image, ImageOps
from transformers import Owlv2ForObjectDetection, Owlv2Processor

MODEL = "google/owlv2-base-patch16-ensemble"
KEEP = 0.05  # 이보다 낮은 상자는 저장하지 않는다. 실제 문턱값은 조정용 사진으로 정한다


class Detector:
    def __init__(self, model: str = MODEL):
        self.processor = Owlv2Processor.from_pretrained(model)
        self.model = Owlv2ForObjectDetection.from_pretrained(model).eval()
        rows = csv.DictReader((Path(__file__).parent / "queries.csv").open(encoding="utf-8"))
        self.queries = [(r["name"], q) for r in rows for q in r["queries"].split(";")]
        text = self.processor(text=[[f"a photo of a {q}" for _, q in self.queries]], return_tensors="pt")
        with torch.inference_mode():
            embeds = self.model.owlv2.get_text_features(input_ids=text["input_ids"], attention_mask=text["attention_mask"])
        embeds = getattr(embeds, "pooler_output", embeds)
        self.embeds = (embeds / embeds.norm(dim=-1, keepdim=True))[None]

    def __call__(self, image: Image.Image) -> list[dict]:
        pixels = self.processor(images=image, return_tensors="pt")["pixel_values"]
        with torch.inference_mode():
            feature_map = self.model.image_embedder(pixel_values=pixels)[0]
            feats = feature_map.reshape(1, -1, feature_map.shape[-1])
            scores = self.model.class_predictor(feats, self.embeds)[0][0].sigmoid()
            boxes = self.model.box_predictor(feats, feature_map)[0]
        side = max(image.size)  # 짧은 쪽을 회색으로 채워 정사각형으로 만들기 때문에 긴 변을 곱한다
        found = []
        for i, j in (scores > KEEP).nonzero().tolist():
            x, y, w, h = (boxes[i] * side).tolist()
            found.append({"name": self.queries[j][0], "query": self.queries[j][1], "score": round(float(scores[i, j]), 4), "box": [round(v, 1) for v in (x - w / 2, y - h / 2, x + w / 2, y + h / 2)]})
        return sorted(found, key=lambda d: -d["score"])


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--photos", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--threads", type=int)
    parser.add_argument("--limit", type=int)
    parser.add_argument("--shard", default="0/1", help="나눠 돌릴 때 쓴다. 시간을 잴 때는 쓰지 않는다")
    args = parser.parse_args()
    if any((p / ".git").exists() for p in args.out.resolve().parents):
        raise SystemExit("결과는 저장소 밖에 저장한다")
    if args.threads:
        torch.set_num_threads(args.threads)
    peak = [0]

    def watch():
        while True:
            peak[0] = max(peak[0], psutil.Process().memory_info().rss)
            time.sleep(0.2)

    threading.Thread(target=watch, daemon=True).start()
    args.out.mkdir(parents=True, exist_ok=True)
    began = time.perf_counter()
    detector = Detector()
    load_seconds = time.perf_counter() - began
    at, of = map(int, args.shard.split("/"))
    photos = sorted(p for p in args.photos.iterdir() if p.suffix.lower() in (".jpg", ".jpeg", ".png", ".webp"))[at::of][: args.limit]
    times = []
    for photo in photos:
        target = args.out / f"{photo.stem}.json"
        if target.exists():
            continue
        started = time.perf_counter()
        image = ImageOps.exif_transpose(Image.open(photo)).convert("RGB")
        found = detector(image)
        times.append(time.perf_counter() - started)
        target.write_text(json.dumps({"size": image.size, "seconds": round(times[-1], 3), "boxes": found}, ensure_ascii=False), encoding="utf-8")
    info = {"model": MODEL, "queries": len(detector.queries), "threads": torch.get_num_threads(), "load_seconds": round(load_seconds, 1), "photos": len(times), "mean_seconds": round(sum(times) / max(1, len(times)), 2), "max_seconds": round(max(times, default=0), 2), "peak_ram_gb": round(peak[0] / 1e9, 2)}
    with (args.out / "_info.jsonl").open("a", encoding="utf-8") as file:
        file.write(json.dumps(info, ensure_ascii=False) + "\n")
    print(json.dumps(info, ensure_ascii=False))


if __name__ == "__main__":
    main()
