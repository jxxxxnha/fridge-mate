"""YOLO를 학습하고 LVIS 검증 자료로 고른다 (#255). GPU에서 돌린다. Intel 그래픽이면 --device xpu:0

python train.py --data /content/yolo --out <드라이브>/255 --epochs 60
끊기면 같은 명령으로 이어서 돌린다(last.pt가 있으면 resume).
Ultralytics 코드와 yolo11 가중치는 AGPL-3.0이다. 서비스에 넣으면 전체 코드 공개 의무나 유료 라이선스가 필요하다.
"""

import argparse
import json
import time
from pathlib import Path

from ultralytics import YOLO


def measure(model, data: Path, split: str, device: str | None) -> dict:
    result = model.val(data=str(data), split=split, imgsz=640, device=device, verbose=False, plots=False)
    names = model.names
    # 정밀도·재현율은 F1이 가장 높은 점수 기준에서 잰 값이다. 그 기준을 predict.py가 쓴다
    cut = float(result.box.px[result.box.f1_curve.mean(0).argmax()])
    return {"기준 점수": round(cut, 3), "mAP50": round(float(result.box.map50), 4), "mAP50-95": round(float(result.box.map), 4), "정밀도": round(float(result.box.mp), 4), "재현율": round(float(result.box.mr), 4),
            "재료별": {names[int(c)]: {"정밀도": round(float(result.box.p[i]), 3), "재현율": round(float(result.box.r[i]), 3), "mAP50": round(float(result.box.ap50[i]), 3)} for i, c in enumerate(result.box.ap_class_index)}}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--base", default="yolo11s.pt")
    parser.add_argument("--epochs", type=int, default=60)
    parser.add_argument("--batch", type=int, default=16)
    parser.add_argument("--device", help="비우면 알아서 고른다")
    parser.add_argument("--workers", type=int, default=2)
    args = parser.parse_args()
    report = {}
    for name in ("lvis", "mixed"):
        last = args.out / name / "weights" / "last.pt"
        done = args.out / f"{name}.json"
        if not done.exists():
            began = time.perf_counter()
            common = {"data": str(args.data / f"{name}.yaml"), "epochs": args.epochs, "imgsz": 640, "batch": args.batch, "project": str(args.out), "name": name, "exist_ok": True, "seed": 255, "workers": args.workers, "device": args.device, "patience": 15, "verbose": False, "plots": False}
            try:
                YOLO(str(last)).train(resume=True) if last.exists() else YOLO(args.base).train(**common)
            except AssertionError as error:  # 이미 끝난 학습은 이어서 할 수 없다
                print("이어서 하지 않음", error)
            best = YOLO(str(args.out / name / "weights" / "best.pt"))
            done.write_text(json.dumps({"학습 초": round(time.perf_counter() - began), "검증": measure(best, args.data / f"{name}.yaml", "val", args.device)}, ensure_ascii=False, indent=1), encoding="utf-8")
        report[name] = json.loads(done.read_text(encoding="utf-8"))
    chosen = max(report, key=lambda n: report[n]["검증"]["mAP50"])
    best = YOLO(str(args.out / chosen / "weights" / "best.pt"))
    report |= {"고른 것": chosen, "평가(LVIS)": measure(best, args.data / "lvis.yaml", "test", args.device), "보조 평가(Open Images)": measure(best, args.data / "oi_test.yaml", "test", args.device), "가중치 MB": round((args.out / chosen / "weights" / "best.pt").stat().st_size / 1e6, 1)}
    (args.out / "점수.json").write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
    print("DONE", chosen, json.dumps(report["평가(LVIS)"], ensure_ascii=False)[:600])


if __name__ == "__main__":
    main()
