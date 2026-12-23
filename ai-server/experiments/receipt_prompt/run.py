"""영수증 프롬프트 시험 (#80). 표준 라이브러리와 ai-server 코드만 쓴다.

OCR 글자(.txt)를 가린 뒤 LLM에 보내고, 6-4 양식으로 정리한 결과를 저장소 밖에 저장한다.
키는 ai-server/.env의 GEMINI_API_KEY에서 읽고 출력하지 않는다. 쓰는 법은 README.md.
"""

import argparse
import csv
import http.client
import json
import os
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

AI_SERVER = Path(__file__).resolve().parents[2]
REPO = AI_SERVER.parent
sys.path.insert(0, str(AI_SERVER))

from app.privacy import mask_personal_info  # noqa: E402
from app.receipt_prompt import ANSWER_SCHEMA, AnswerError, build_prompt, parse_answer  # noqa: E402

GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/interactions"


def read_env(path: Path) -> dict[str, str]:
    values = {}
    for line in path.read_text(encoding="utf-8-sig").splitlines():
        key, sep, value = line.strip().partition("=")
        if sep and not key.startswith("#"):
            values[key] = value.strip().strip("\"'")
    return values


def post(url: str, headers: dict[str, str], body: dict) -> dict:
    request = urllib.request.Request(
        url, data=json.dumps(body).encode(), headers={"Content-Type": "application/json", **headers}
    )
    try:
        with urllib.request.urlopen(request, timeout=120) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        raise RuntimeError(f"HTTP {error.code}: {error.read().decode(errors='replace')[:400]}") from None


def ask_gemini(
    model: str, prompt: str | list[dict], key: str, thinking: str | None, schema: dict = ANSWER_SCHEMA
) -> tuple[str, int, int]:
    config: dict = {"temperature": 0}
    if thinking:
        config["thinking_level"] = thinking
    data = post(GEMINI_URL, {"x-goog-api-key": key, "Api-Revision": "2026-05-20"}, {
        "model": model,
        "input": prompt,
        "store": False,  # 구글 쪽에 대화를 저장하지 않는다
        "response_format": {"type": "text", "mime_type": "application/json", "schema": schema},
        "generation_config": config,
    })
    if data.get("status") != "completed":
        raise RuntimeError(f"답이 끝나지 않음: {data.get('status')}")
    text = "".join(
        part.get("text", "")
        for step in data["steps"] if step["type"] == "model_output"
        for part in step["content"]
    )
    usage = data["usage"]
    return text, usage["total_input_tokens"], usage["total_output_tokens"] + usage.get("total_thought_tokens", 0)


def outside_repo(path: Path) -> Path:
    path = path.resolve()
    # 옆에 있는 다른 워크트리나 원래 저장소도 막는다
    if any((folder / ".git").exists() for folder in (path, *path.parents)):
        raise SystemExit(f"저장소 안에는 두지 않는다 (영수증 글자가 들어 있다): {path}")
    return path


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="영수증 프롬프트 시험 (#80)")
    parser.add_argument("--ocr", type=Path, required=True, help="OCR 글자(.txt) 폴더")
    parser.add_argument("--out", type=Path, required=True, help="결과 폴더 (저장소 밖). 예: 평가데이터/korie/results/모델이름")
    parser.add_argument("--model", required=True, help="예: gemini-3.5-flash-lite")
    parser.add_argument("--thinking", help="생각 수준: minimal/low/medium/high. 모델마다 되는 값이 다르다")
    parser.add_argument("--price", type=float, nargs=2, metavar=("입력", "출력"), help="100만 토큰당 달러. 비용 계산에 쓴다")
    parser.add_argument("--workers", type=int, default=4, help="한꺼번에 보내는 장수")
    parser.add_argument("--env", type=Path, default=AI_SERVER / ".env")
    args = parser.parse_args()

    out, ocr = outside_repo(args.out), outside_repo(args.ocr)
    env = {**read_env(args.env), **os.environ} if args.env.is_file() else dict(os.environ)
    key = env.get("GEMINI_API_KEY")
    if not key:
        raise SystemExit("GEMINI_API_KEY가 없다. ai-server/.env를 확인한다")

    with (REPO / "supabase/seed-data/ingredients.csv").open(encoding="utf-8-sig", newline="") as file:
        units = {row["name"]: row["default_unit"] for row in csv.DictReader(file)}

    texts = sorted(ocr.glob("*.txt"))
    if not texts:
        raise SystemExit(f"OCR 글자가 없다: {args.ocr}")
    (out / "raw").mkdir(parents=True, exist_ok=True)

    def call(path: Path):
        prompt = build_prompt(mask_personal_info(path.read_text(encoding="utf-8-sig")), list(units))
        # 전에 돌린 결과가 이번 결과로 채점되지 않게 먼저 지운다
        (out / f"{path.stem}.json").unlink(missing_ok=True)
        started = time.perf_counter()
        try:
            reply = ask_gemini(args.model, prompt, key, args.thinking)
        except (RuntimeError, OSError, ValueError, KeyError, http.client.HTTPException) as error:
            return error, 0.0
        seconds = time.perf_counter() - started
        # 다른 장에서 멈춰도 이미 받은 답은 남게 바로 저장한다
        (out / "raw" / f"{path.stem}.txt").write_text(reply[0], encoding="utf-8")
        return reply, seconds

    with ThreadPoolExecutor(args.workers) as pool:
        answers = list(pool.map(call, texts))

    meta, failed = [], 0
    for path, (reply, seconds) in zip(texts, answers):
        if isinstance(reply, Exception):
            failed += 1
            print(f"{path.stem}: 호출 실패 - {type(reply).__name__}: {reply}")
            continue
        answer, tokens_in, tokens_out = reply
        cost = (tokens_in * args.price[0] + tokens_out * args.price[1]) / 1e6 if args.price else None
        meta.append({"file": path.stem, "seconds": f"{seconds:.2f}", "cost_usd": "" if cost is None else f"{cost:.6f}",
                     "tokens_in": tokens_in, "tokens_out": tokens_out})
        try:
            parsed = parse_answer(answer, units)
        except AnswerError as error:
            failed += 1
            print(f"{path.stem}: {error}")
            continue
        (out / f"{path.stem}.json").write_text(parsed.result.model_dump_json(indent=2), encoding="utf-8")
        total = sum(item.price or 0 for item in parsed.result.items)
        same = "같음" if total == parsed.result.total_price else f"다름 ({total} / {parsed.result.total_price})"
        print(f"{path.stem}: 품목 {len(parsed.result.items)}개, {seconds:.1f}초, 토큰 {tokens_in}/{tokens_out}, 가격 합 = 총액 {same}")
        for problem in parsed.problems:
            print(f"  {problem}")

    with (out / "_meta.csv").open("w", encoding="utf-8", newline="") as file:
        writer = csv.DictWriter(file, ["file", "seconds", "cost_usd", "tokens_in", "tokens_out"])
        writer.writeheader()
        writer.writerows(meta)
    print(f"{len(texts) - failed}/{len(texts)}장 저장: {out}")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
