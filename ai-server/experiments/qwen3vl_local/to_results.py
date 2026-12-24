"""run_qwen.py가 저장한 답을 6-4 양식으로 바꾼다. 채점 프로그램(평가데이터/score_results.py)이 읽는 모양이다.

서비스와 같은 정리 코드(app/receipt_prompt.py, app/photo_prompt.py)를 쓴다. JSON이 아니면 결과 파일을 만들지 않고 오류로 센다.
python to_results.py receipt <답 폴더> <결과 폴더>
"""

import csv
import json
import sys
from collections import Counter
from pathlib import Path

AI_SERVER = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(AI_SERVER))

from app import photo_prompt, receipt_prompt  # noqa: E402
from app.ingredients import default_units  # noqa: E402


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    kind, source, out = sys.argv[1], Path(sys.argv[2]), Path(sys.argv[3])
    parse = (receipt_prompt if kind == "receipt" else photo_prompt).parse_answer
    out.mkdir(parents=True, exist_ok=True)
    if out.resolve().is_relative_to(AI_SERVER.parent):
        raise SystemExit("결과에는 영수증 내용이 있다. 저장소 밖에 저장한다")
    meta, finish, bad, problems = [], Counter(), [], Counter()
    for path in sorted(p for p in source.glob("*.json") if not p.name.startswith("_")):
        row = json.loads(path.read_text(encoding="utf-8"))
        finish[row["finish"]] += 1
        meta.append([path.stem, f"{row['seconds']:.2f}", 0, row["in"], row["out"]])
        (out / path.name).unlink(missing_ok=True)
        try:
            parsed = parse(row["answer"], default_units())
        except receipt_prompt.AnswerError as error:
            bad.append((path.stem, row["finish"], str(error)))
            continue
        problems.update(p.split(": ", 1)[-1].split(" (")[0] for p in parsed.problems)
        (out / path.name).write_text(parsed.result.model_dump_json(indent=2), encoding="utf-8")
    with (out / "_meta.csv").open("w", encoding="utf-8", newline="") as file:
        writer = csv.writer(file)
        writer.writerow(["file", "seconds", "cost_usd", "tokens_in", "tokens_out"])
        writer.writerows(meta)
    print(f"{len(meta)}장, 끝난 이유 {dict(finish)}, JSON 오류 {len(bad)}장")
    for item in bad:
        print("  ", *item)
    print("코드가 고친 것:", dict(problems))


if __name__ == "__main__":
    main()
