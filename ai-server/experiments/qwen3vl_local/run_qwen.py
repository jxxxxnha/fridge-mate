"""Qwen3-VL을 로컬(코랩 GPU나 CPU)에서 돌리고 답을 한 장씩 저장한다 (#256, 어댑터를 주면 #257·#258).

외부 모델 API를 부르지 않는다. 이 파일 하나만 있으면 돌아가게 저장소의 다른 파일을 불러오지 않는다.
끝난 장은 건너뛰므로 끊겨도 같은 명령으로 이어서 돌린다. 화면에는 번호와 시간만 찍는다(영수증 글자를 남기지 않는다).

python run_qwen.py --inputs receipt.jsonl --out out/receipt --batch 8
python run_qwen.py --inputs photo.jsonl --images photos --out out/photo --batch 4
python run_qwen.py --inputs receipt.jsonl --out out/speed --batch 1 --limit 10          # 장당 시간
"""

import argparse
import json
import threading
import time
from pathlib import Path

import torch
from PIL import Image
from transformers import AutoModelForImageTextToText, AutoProcessor, StoppingCriteria


class Deadline(StoppingCriteria):
    """정해진 시간이 지나면 만들던 답을 끊는다. 끊긴 장은 timeout으로 적는다."""

    def __init__(self, seconds: float):
        self.end = time.perf_counter() + seconds

    def __call__(self, input_ids, scores, **kwargs):
        return torch.full((input_ids.shape[0],), time.perf_counter() > self.end, device=input_ids.device)


class PeakMemory(threading.Thread):
    """이 프로세스가 쓴 가장 큰 메모리(RSS)를 0.2초마다 잰다."""

    def __init__(self):
        super().__init__(daemon=True)
        import psutil

        self.process, self.peak = psutil.Process(), 0
        self.start()

    def run(self):
        while True:
            self.peak = max(self.peak, self.process.memory_info().rss)
            time.sleep(0.2)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", default="Qwen/Qwen3-VL-2B-Instruct")
    parser.add_argument("--adapter", type=Path, help="LoRA 어댑터 폴더")
    parser.add_argument("--inputs", type=Path, required=True)
    parser.add_argument("--images", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--batch", type=int, default=1)
    parser.add_argument("--limit", type=int)
    parser.add_argument("--max-new", type=int, default=3072)
    parser.add_argument("--timeout", type=float, default=240, help="한 묶음에 쓰는 시간(초)")
    parser.add_argument("--dtype", default="float16")
    parser.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
    parser.add_argument("--threads", type=int)
    args = parser.parse_args()
    if args.threads:
        torch.set_num_threads(args.threads)
    memory = PeakMemory()
    args.out.mkdir(parents=True, exist_ok=True)

    started = time.perf_counter()
    processor = AutoProcessor.from_pretrained(args.model)
    processor.tokenizer.padding_side = "left"
    model = AutoModelForImageTextToText.from_pretrained(args.model, dtype=getattr(torch, args.dtype), attn_implementation="sdpa")
    if args.adapter:
        from peft import PeftModel

        model = PeftModel.from_pretrained(model, str(args.adapter)).merge_and_unload()
    model.to(args.device).eval()
    load_seconds = time.perf_counter() - started

    rows = [json.loads(line) for line in args.inputs.read_text(encoding="utf-8").splitlines() if line.strip()]
    rows = rows[: args.limit] if args.limit else rows
    todo = [r for r in rows if not (args.out / f"{r['id']}.json").exists()]
    todo.sort(key=lambda r: len(r["prompt"]))
    print(f"모델 {load_seconds:.1f}초, 할 일 {len(todo)}/{len(rows)}장", flush=True)

    for at in range(0, len(todo), args.batch):
        chunk = todo[at : at + args.batch]
        began = time.perf_counter()
        messages = []
        for r in chunk:
            content = [{"type": "text", "text": r["prompt"]}]
            if r.get("image"):
                content.append({"type": "image", "image": Image.open(args.images / r["image"]).convert("RGB")})
            messages.append([{"role": "user", "content": content}])
        inputs = processor.apply_chat_template(
            messages, add_generation_prompt=True, tokenize=True, return_dict=True, return_tensors="pt", processor_kwargs={"padding": True}
        ).to(args.device)
        with torch.inference_mode():
            output = model.generate(
                **inputs, max_new_tokens=args.max_new, do_sample=False, temperature=None, top_p=None, top_k=None,
                stopping_criteria=[Deadline(args.timeout)],
            )
        seconds = time.perf_counter() - began
        end_ids = model.generation_config.eos_token_id
        end_ids = set(end_ids if isinstance(end_ids, list) else [end_ids])
        for r, row, mask in zip(chunk, output[:, inputs["input_ids"].shape[1] :], inputs["attention_mask"]):
            ids = row.tolist()
            stop = next((i for i, t in enumerate(ids) if t in end_ids), None)
            kept = ids if stop is None else ids[:stop]
            finish = "stop" if stop is not None else ("length" if len(ids) >= args.max_new else "timeout")
            (args.out / f"{r['id']}.json").write_text(
                json.dumps({"answer": processor.tokenizer.decode(kept, skip_special_tokens=True), "finish": finish, "in": int(mask.sum()),
                            "out": len(kept), "seconds": seconds / len(chunk), "batch": len(chunk)}, ensure_ascii=False), encoding="utf-8")
        print(f"{at + len(chunk)}/{len(todo)} {seconds:.1f}초 묶음 {len(chunk)}", flush=True)

    info = {"model": args.model, "adapter": str(args.adapter) if args.adapter else None, "device": args.device, "dtype": args.dtype, "batch": args.batch,
            "load_seconds": round(load_seconds, 1), "peak_ram_gb": round(memory.peak / 1e9, 2), "torch": torch.__version__,
            "max_new": args.max_new, "timeout": args.timeout, "commit": getattr(model.config, "_commit_hash", None)}
    if args.device in ("cuda", "xpu"):
        gpu = getattr(torch, args.device)
        info |= {"gpu": gpu.get_device_name(0), "peak_vram_gb": round(gpu.max_memory_allocated() / 1e9, 2)}
    with (args.out / "_info.jsonl").open("a", encoding="utf-8") as file:
        file.write(json.dumps(info, ensure_ascii=False) + "\n")
    print("DONE", json.dumps(info, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
