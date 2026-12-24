"""필드 모델을 학습하고 검증 자료로 고른다.

python train.py --boxes <boxes> --raw <KORIE raw> --exclude <채점용 영수증 폴더> --out <모델 폴더>
--exclude의 RK 번호가 학습·검증에 하나라도 있으면 멈춘다.
"""

import argparse
import collections
import json
import random
import time
from pathlib import Path

import torch
from data import TAGS, TYPES, char_type, load_split, spans
from model import FieldTagger


def encode(chars, vocab):
    return (torch.tensor([vocab.get(ch["c"], 1) for ch in chars]), torch.tensor([char_type(ch["c"]) for ch in chars]), torch.tensor([ch["feats"] for ch in chars]))


def score(gold: list[set], predicted: list[set]) -> dict:
    """필드별 정밀도·재현율·F1. 덩어리의 시작, 끝, 필드가 모두 같아야 맞은 것으로 센다."""
    result = {}
    for kind in [*TYPES, "품목 필드 전체"]:
        wanted = TYPES[:5] if kind == "품목 필드 전체" else [kind]
        g = [{s for s in x if s[2] in wanted} for x in gold]
        p = [{s for s in x if s[2] in wanted} for x in predicted]
        hit, n_gold, n_pred = sum(len(a & b) for a, b in zip(g, p)), sum(map(len, g)), sum(map(len, p))
        precision, recall = hit / n_pred if n_pred else 0.0, hit / n_gold if n_gold else 0.0
        result[kind] = {"정밀도": round(precision, 4), "재현율": round(recall, 4), "F1": round(2 * precision * recall / (precision + recall), 4) if hit else 0.0, "정답": n_gold, "찾음": n_pred}
    return result


def predict_tags(model, encoded) -> list[int]:
    chars, kinds, feats = encoded
    with torch.inference_mode():
        return model.crf.decode(model(chars[None], kinds[None], feats[None], torch.tensor([len(chars)]))[0])


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--boxes", type=Path, required=True)
    parser.add_argument("--raw", type=Path, required=True)
    parser.add_argument("--exclude", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--epochs", type=int, default=40)
    parser.add_argument("--batch", type=int, default=8)
    parser.add_argument("--hidden", type=int, default=128)
    parser.add_argument("--dropout", type=float, default=0.3)
    parser.add_argument("--lr", type=float, default=2e-3)
    parser.add_argument("--no-layout", action="store_true", help="좌표와 신뢰도를 빼고 글자만 쓴다(비교용)")
    parser.add_argument("--seed", type=int, default=253)
    parser.add_argument("--threads", type=int, default=6)
    parser.add_argument("--limit", type=int, help="속도를 재는 시험용")
    args = parser.parse_args()
    if any((p / ".git").exists() for p in args.out.resolve().parents):
        raise SystemExit("모델은 저장소 밖에 저장한다")
    torch.set_num_threads(args.threads)
    torch.manual_seed(args.seed)
    rng = random.Random(args.seed)

    data = {s: [r for r in load_split(args.boxes / s, args.raw / s / "labels") if r[1]] for s in ("train", "val")}
    held_out = {p.stem[2:] for p in args.exclude.glob("RK*.json")}
    ids = {s: {r[0][3:] for r in rows} for s, rows in data.items()}
    if not held_out or held_out & (ids["train"] | ids["val"]) or ids["train"] & ids["val"]:
        raise SystemExit("채점용 영수증이 섞였거나 확인할 수 없다")
    print(f"학습 {len(ids['train'])}장, 검증 {len(ids['val'])}장, 채점용 {len(held_out)}장과 겹침 0장")
    count = collections.Counter(ch["c"] for _, chars, _ in data["train"] for ch in chars)
    vocab = {c: i + 2 for i, (c, n) in enumerate(count.most_common()) if n >= 2}
    config = {"vocab": len(vocab) + 2, "tags": len(TAGS), "hidden": args.hidden, "dropout": args.dropout, "use_layout": not args.no_layout}
    model = FieldTagger(**config)
    rows = {s: [(encode(chars, vocab), torch.tensor(tags)) for _, chars, tags in data[s]][: args.limit] for s in data}
    gold = [spans(tags.tolist()) for _, tags in rows["val"]]
    optimizer = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-2)
    schedule = torch.optim.lr_scheduler.OneCycleLR(optimizer, args.lr, total_steps=args.epochs * -(-len(rows["train"]) // args.batch), pct_start=0.15)
    args.out.mkdir(parents=True, exist_ok=True)
    best, log, began = -1.0, [], time.perf_counter()
    for epoch in range(args.epochs):
        model.train()
        order = sorted(rows["train"], key=lambda r: len(r[1]) * rng.uniform(0.8, 1.2))
        batches = [order[i : i + args.batch] for i in range(0, len(order), args.batch)]
        rng.shuffle(batches)
        total = 0.0
        for batch in batches:
            lengths = torch.tensor([len(t) for _, t in batch])
            pad = lambda xs: torch.nn.utils.rnn.pad_sequence(xs, batch_first=True)  # noqa: E731
            chars = pad([e[0] for e, _ in batch])
            chars = torch.where((torch.rand(chars.shape) < 0.05) & (chars > 0), 1, chars)  # 처음 보는 글자에 익숙해지게 5%를 가린다
            tags, mask = pad([t for _, t in batch]), torch.arange(int(lengths.max()))[None] < lengths[:, None]
            loss = model.crf.loss(model(chars, pad([e[1] for e, _ in batch]), pad([e[2] for e, _ in batch]), lengths), tags, mask)
            optimizer.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            optimizer.step()
            schedule.step()
            total += float(loss.detach())
        model.eval()
        result = score(gold, [spans(predict_tags(model, e)) for e, _ in rows["val"]])
        f1 = result["품목 필드 전체"]["F1"]
        log.append({"epoch": epoch + 1, "loss": round(total / len(batches), 4), "val_f1": f1, "seconds": round(time.perf_counter() - began, 1)})
        print(log[-1], flush=True)
        if f1 > best:
            best = f1
            torch.save({"config": config, "vocab": vocab, "state": model.state_dict()}, args.out / "model.pt")
            (args.out / "검증.json").write_text(json.dumps({"epoch": epoch + 1, "필드": result}, ensure_ascii=False, indent=1), encoding="utf-8")
    (args.out / "학습기록.json").write_text(json.dumps({"설정": {k: str(v) for k, v in vars(args).items() if k not in ("boxes", "raw", "exclude", "out")}, "기록": log}, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"검증 F1이 가장 좋은 값 {best:.4f}, 학습 {time.perf_counter() - began:.0f}초")


if __name__ == "__main__":
    main()
