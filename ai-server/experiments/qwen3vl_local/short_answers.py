"""짧은 영어 질문으로 받은 답을 사전 이름으로 바꿔 채점용 양식으로 저장한다 (#256 참고용).

영어 이름표는 #254의 queries.csv를 쓴다. 답에서 가장 긴 이름부터 찾고, 찾은 글자는 지워서 "green onion"이 "onion"으로 또 세지지 않게 한다.
개수는 쓰지 않는다. 짧은 질문의 개수는 한국어 단위와 맞지 않아 이름만 본다.
python short_answers.py <답 폴더> <결과 폴더> <queries.csv>
"""

import csv
import json
import re
import sys
from pathlib import Path

AI_SERVER = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(AI_SERVER))

from app.ingredients import default_units  # noqa: E402
from app.photo_prompt import parse_answer  # noqa: E402

# 검색어 뒤에 붙인 그릇 말은 빼고 견준다
CONTAINERS = r" (?:bulb|clove|root|head|fruit|leaves|carton|bottle|jar|bag|cup|can|package|container|shaker|loaf|fillet|fish)$"


def main() -> None:
    source, out, table = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
    if any((p / ".git").exists() for p in out.resolve().parents):
        raise SystemExit("결과는 저장소 밖에 저장한다")
    units, words = dict(default_units()), []
    for row in csv.DictReader(table.open(encoding="utf-8")):
        for q in row["queries"].split(";"):
            words += [(w, row["name"]) for w in {q, re.sub(CONTAINERS, "", q)}]
    words.sort(key=lambda w: -len(w[0]))
    out.mkdir(parents=True, exist_ok=True)
    meta = []
    for path in sorted(p for p in source.glob("*.json") if not p.name.startswith("_")):
        row = json.loads(path.read_text(encoding="utf-8"))
        text, found = row["answer"].lower(), []
        for word, name in words:
            pattern = rf"\b{re.escape(word.rstrip('s'))}(?:s|es)?\b"
            if re.search(pattern, text):
                text = re.sub(pattern, " ", text)
                if name not in found:
                    found.append(name)
        items = [{"raw_name": n, "is_food": True, "name": n if n in units else None, "quantity": None, "unit": None, "package_amount": None, "amount_unit": None, "date_text": None, "date_kind": None, "expires_at": None, "needs_review": True} for n in found]
        (out / path.name).write_text(parse_answer(json.dumps({"items": items}, ensure_ascii=False), units).result.model_dump_json(indent=2), encoding="utf-8")
        meta.append([path.stem, f"{row['seconds']:.2f}", 0])
    with (out / "_meta.csv").open("w", encoding="utf-8", newline="") as file:
        csv.writer(file).writerows([["file", "seconds", "cost_usd"], *meta])
    print(len(meta), "장")


if __name__ == "__main__":
    main()
