"""식재료 사진 모델 비교 (#124). 표준 라이브러리와 ai-server 코드만 쓴다.

사진(.jpg)을 VLM에 보내고, 6-4 양식으로 정리한 결과를 저장소 밖에 저장한다.
Gemini 부르기는 영수증 시험(experiments/receipt_prompt/run.py)의 것을 같이 쓴다. 쓰는 법은 README.md.
"""

import argparse
import base64
import csv
import http.client
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

AI_SERVER = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(AI_SERVER), str(AI_SERVER / "experiments" / "receipt_prompt")]

from run import REPO, ask_gemini, outside_repo, read_env  # noqa: E402

from app.photo_prompt import ANSWER_SCHEMA, build_prompt, parse_answer  # noqa: E402
from app.receipt_prompt import AnswerError  # noqa: E402


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="식재료 사진 모델 비교 (#124)")
    parser.add_argument("--photos", type=Path, required=True, help="줄인 사진(.jpg) 폴더. 긴 변 1600px, 품질 0.8")
    parser.add_argument("--out", type=Path, required=True, help="결과 폴더 (저장소 밖)")
    parser.add_argument("--model", required=True, help="예: gemini-3.8-flash")
    parser.add_argument("--thinking", help="생각 수준: minimal/low/medium/high. 모델마다 되는 값이 다르다")
    parser.add_argument("--price", type=float, nargs=2, required=True, metavar=("입력", "출력"), help="100만 토큰당 달러")
    parser.add_argument("--only", nargs="*", help="이 파일만 보낸다. 예: P001 P002")
    parser.add_argument("--workers", type=int, default=4, help="한꺼번에 보내는 장수")
    parser.add_argument("--env", type=Path, default=AI_SERVER / ".env")
    args = parser.parse_args()

    out, folder = outside_repo(args.out), outside_repo(args.photos)
    env = {**read_env(args.env), **os.environ} if args.env.is_file() else dict(os.environ)
    key = env.get("GEMINI_API_KEY")
    if not key:
        raise SystemExit("GEMINI_API_KEY가 없다. ai-server/.env를 확인한다")

    with (REPO / "supabase/seed-data/ingredients.csv").open(encoding="utf-8-sig", newline="") as file:
        units = {row["name"]: row["default_unit"] for row in csv.DictReader(file)}
    prompt = build_prompt(list(units))

    photos = [path for path in sorted(folder.glob("*.jpg")) if not args.only or path.stem in args.only]
    if not photos:
        raise SystemExit(f"사진이 없다: {args.photos}")
    (out / "raw").mkdir(parents=True, exist_ok=True)

    def call(path: Path):
        image = {"type": "image", "mime_type": "image/jpeg", "data": base64.b64encode(path.read_bytes()).decode()}
        # 전에 돌린 결과가 이번 결과로 채점되지 않게 먼저 지운다
        (out / f"{path.stem}.json").unlink(missing_ok=True)
        started = time.perf_counter()
        try:
            # 글자를 사진보다 앞에 둔다 (Gemini 문서의 권장 순서)
            reply = ask_gemini(args.model, [{"type": "text", "text": prompt}, image], key, args.thinking, ANSWER_SCHEMA)
        except (RuntimeError, OSError, ValueError, KeyError, http.client.HTTPException) as error:
            return error, 0.0
        seconds = time.perf_counter() - started
        (out / "raw" / f"{path.stem}.txt").write_text(reply[0], encoding="utf-8")
        return reply, seconds

    with ThreadPoolExecutor(args.workers) as pool:
        answers = list(pool.map(call, photos))

    meta, failed = [], 0
    for path, (reply, seconds) in zip(photos, answers):
        if isinstance(reply, Exception):
            failed += 1
            print(f"{path.stem}: 호출 실패 - {type(reply).__name__}: {reply}")
            continue
        answer, tokens_in, tokens_out = reply
        cost = (tokens_in * args.price[0] + tokens_out * args.price[1]) / 1e6
        meta.append({"file": path.stem, "seconds": f"{seconds:.2f}", "cost_usd": f"{cost:.6f}",
                     "tokens_in": tokens_in, "tokens_out": tokens_out})
        try:
            parsed = parse_answer(answer, units)
        except AnswerError as error:
            failed += 1
            print(f"{path.stem}: {error}")
            continue
        (out / f"{path.stem}.json").write_text(parsed.result.model_dump_json(indent=2), encoding="utf-8")
        print(f"{path.stem}: 품목 {len(parsed.result.items)}개, {seconds:.1f}초, 토큰 {tokens_in}/{tokens_out}")
        for problem in parsed.problems:
            print(f"  {problem}")

    # --only로 일부만 다시 돌려도 나머지 사진의 시간·비용은 남긴다
    meta_path, sent = out / "_meta.csv", {path.stem for path in photos}
    kept = []
    if meta_path.is_file():
        with meta_path.open(encoding="utf-8", newline="") as file:
            kept = [row for row in csv.DictReader(file) if row["file"] not in sent]
    with meta_path.open("w", encoding="utf-8", newline="") as file:
        writer = csv.DictWriter(file, ["file", "seconds", "cost_usd", "tokens_in", "tokens_out"])
        writer.writeheader()
        writer.writerows(sorted(kept + meta, key=lambda row: row["file"]))
    print(f"{len(photos) - failed}/{len(photos)}장 저장: {out}, 합계 ${sum(float(row['cost_usd']) for row in meta):.4f}")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
