"""Qwen3-VL을 LoRA로 학습한다 (#258 영수증, #257 사진). 코랩 T4(16GB)에 맞췄고, --device xpu를 주면 Intel 그래픽에서도 돈다.

이 파일 하나만 있으면 돌아가게 저장소의 다른 파일을 불러오지 않는다.
답 부분에만 손실을 준다. 정한 단계마다 검증 손실을 재고 어댑터와 옵티마이저를 저장해서, 끊겨도 같은 명령으로 이어서 돌린다.

python train_lora.py --train receipt_train.jsonl --val receipt_val.jsonl --out <드라이브>/258/adapter
"""

import argparse
import json
import math
import random
import time
from pathlib import Path

import torch
from peft import LoraConfig, get_peft_model
from peft.utils import get_peft_model_state_dict, set_peft_model_state_dict
from PIL import Image
from transformers import AutoModelForImageTextToText, AutoProcessor


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", default="Qwen/Qwen3-VL-2B-Instruct")
    parser.add_argument("--train", type=Path, required=True)
    parser.add_argument("--val", type=Path, required=True)
    parser.add_argument("--images", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--epochs", type=float, default=2)
    parser.add_argument("--accumulate", type=int, default=4)
    parser.add_argument("--lr", type=float, default=1e-4)
    parser.add_argument("--rank", type=int, default=16)
    parser.add_argument("--max-tokens", type=int, default=6000, help="이보다 긴 장은 학습에서 뺀다")
    parser.add_argument("--every", type=int, default=25, help="몇 번 고칠 때마다 검증하고 저장할지")
    parser.add_argument("--val-limit", type=int, default=40)
    parser.add_argument("--steps", type=int, help="메모리와 속도를 재는 시험용")
    parser.add_argument("--seed", type=int, default=258)
    parser.add_argument("--device", default="cuda", choices=["cuda", "xpu"])
    parser.add_argument("--dtype", default="float16", choices=["float16", "bfloat16"])
    args = parser.parse_args()
    torch.manual_seed(args.seed)
    dtype, gpu = getattr(torch, args.dtype), getattr(torch, args.device)
    args.out.mkdir(parents=True, exist_ok=True)

    processor = AutoProcessor.from_pretrained(args.model)
    model = AutoModelForImageTextToText.from_pretrained(args.model, dtype=dtype, attn_implementation="sdpa").to(args.device)
    # 글을 만드는 쪽(language_model)만 학습하고 사진을 읽는 쪽은 그대로 둔다
    model = get_peft_model(model, LoraConfig(r=args.rank, lora_alpha=args.rank * 2, lora_dropout=0.05, target_modules=r".*language_model.*\.(q_proj|k_proj|v_proj|o_proj|up_proj|down_proj|gate_proj)"))
    weights = [p for p in model.parameters() if p.requires_grad]
    for p in weights:
        p.data = p.data.float()
    model.enable_input_require_grads()
    model.gradient_checkpointing_enable(gradient_checkpointing_kwargs={"use_reentrant": False})
    model.config.use_cache = False

    def encode(row):
        content = [{"type": "text", "text": row["prompt"]}]
        if row.get("image"):
            content.append({"type": "image", "image": Image.open(args.images / row["image"]).convert("RGB")})
        ask = [{"role": "user", "content": content}]
        options = {"tokenize": True, "return_dict": True, "return_tensors": "pt"}
        prompt = processor.apply_chat_template([ask], add_generation_prompt=True, **options)["input_ids"].shape[1]
        full = processor.apply_chat_template([[*ask, {"role": "assistant", "content": [{"type": "text", "text": row["answer"]}]}]], **options)
        labels = full["input_ids"].clone()
        labels[:, :prompt] = -100
        return dict(full) | {"labels": labels}

    def read(path):
        rows = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
        kept = [r for r in rows if len(processor.tokenizer(r["prompt"] + r["answer"])["input_ids"]) <= args.max_tokens]
        print(path.name, len(rows), "장 가운데", len(kept), "장 사용", flush=True)
        return kept

    train, val = read(args.train), read(args.val)
    val = random.Random(0).sample(val, min(args.val_limit, len(val)))
    if {r["id"] for r in train} & {r["id"] for r in val}:
        raise SystemExit("학습과 검증이 겹친다")
    total = args.steps or math.ceil(len(train) * args.epochs / args.accumulate)
    optimizer = torch.optim.AdamW(weights, lr=args.lr, weight_decay=0.01)
    warmup = max(1, total // 20)
    schedule = torch.optim.lr_scheduler.LambdaLR(optimizer, lambda s: min(1, (s + 1) / warmup) * (0.5 + 0.5 * math.cos(math.pi * min(1, s / total))))
    scaler = torch.amp.GradScaler(args.device, init_scale=2.0**12, enabled=args.dtype == "float16")
    order = [i for e in range(math.ceil(args.epochs) + 1) for i in random.Random(args.seed + e).sample(range(len(train)), len(train))]
    state = {"step": 0, "best": float("inf"), "seconds": 0.0, "log": []}
    last = args.out / "last.pt"
    if last.exists():
        saved = torch.load(last, map_location=args.device, weights_only=False)
        set_peft_model_state_dict(model, saved["lora"])
        optimizer.load_state_dict(saved["optimizer"])
        schedule.load_state_dict(saved["schedule"])
        scaler.load_state_dict(saved["scaler"])
        state = saved["state"]
        print("이어서 시작", state["step"], flush=True)

    def loss_of(row):
        batch = {k: v.to(args.device) for k, v in encode(row).items() if torch.is_tensor(v)}
        # 답 부분의 점수표만 만든다. 프롬프트까지 만들면 긴 영수증에서 GPU 메모리가 모자란다. 손실 값은 같다
        labels = batch.pop("labels")
        answer = int((labels != -100).sum())
        with torch.autocast(args.device, dtype=dtype):
            logits = model(**batch, logits_to_keep=answer + 1).logits[0, :-1]
        return torch.nn.functional.cross_entropy(logits.float(), labels[0, -answer:])

    @torch.no_grad()
    def validate():
        model.eval()
        value = sum(float(loss_of(r)) for r in val) / len(val)
        model.train()
        return value

    if state["step"] == 0:
        state["log"].append({"step": 0, "val": round(validate(), 4)})
        print(state["log"][-1], flush=True)
    model.train()
    began, running = time.perf_counter(), []
    while state["step"] < total:
        at = state["step"] * args.accumulate
        for i in order[at : at + args.accumulate]:
            loss = loss_of(train[i])
            scaler.scale(loss / args.accumulate).backward()
            running.append(float(loss.detach()))
        scaler.unscale_(optimizer)
        torch.nn.utils.clip_grad_norm_(weights, 1.0)
        scaler.step(optimizer)
        scaler.update()
        schedule.step()
        optimizer.zero_grad(set_to_none=True)
        state["step"] += 1
        if state["step"] % 5 == 0:
            print(state["step"], "/", total, round(sum(running) / len(running), 4), f"{time.perf_counter() - began:.0f}초", flush=True)
        if state["step"] % args.every == 0 or state["step"] == total:
            value = validate()
            state["seconds"] += time.perf_counter() - began
            state["log"].append({"step": state["step"], "train": round(sum(running) / len(running), 4), "val": round(value, 4), "seconds": round(state["seconds"])})
            running = []
            print(state["log"][-1], flush=True)
            if value < state["best"]:
                state["best"] = value
                model.save_pretrained(args.out / "best")
            torch.save({"lora": get_peft_model_state_dict(model), "optimizer": optimizer.state_dict(), "schedule": schedule.state_dict(), "scaler": scaler.state_dict(), "state": state}, last)
            began = time.perf_counter()
    size = sum(f.stat().st_size for f in (args.out / "best").glob("*")) / 1e6
    info = {"model": args.model, "train": len(train), "val": len(val), "steps": total, "epochs": args.epochs, "accumulate": args.accumulate, "lr": args.lr, "rank": args.rank, "dtype": args.dtype, "seconds": round(state["seconds"]),
            "best_val": round(state["best"], 4), "adapter_mb": round(size, 1), "peak_vram_gb": round(gpu.max_memory_allocated() / 1e9, 2), "gpu": gpu.get_device_name(0), "log": state["log"]}
    (args.out / "학습기록.json").write_text(json.dumps(info, ensure_ascii=False, indent=1), encoding="utf-8")
    print("DONE", json.dumps({k: v for k, v in info.items() if k != "log"}, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
