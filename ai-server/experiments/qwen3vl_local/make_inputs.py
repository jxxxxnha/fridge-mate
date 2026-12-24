"""Qwen3-VL에 넣을 입력을 만든다 (#256, #257, #258이 같이 쓴다). 노트북에서 돌린다.

서비스와 똑같은 프롬프트(app/prompts/receipt.md, photo.md)를 쓴다. 이 모델에 맞춰 규칙을 고치지 않았다.
영수증에만 끝에 RECEIPT_SHAPE를 붙인다. Gemini는 답의 모양을 JSON 스키마로 따로 받는데(ANSWER_SCHEMA) 이 모델은 받을 곳이 없어서,
그대로 넣으면 가게·날짜·총액 없이 품목 목록만 답한다. 스키마에 있는 칸 이름과 종류만 적었다. 사진 프롬프트는 예시에 모양이 다 있어 그대로 쓴다.
영수증은 개인정보를 가린 글자만 읽는다. 결과 파일에는 영수증 글자가 들어 있으니 저장소 밖에 둔다.

python make_inputs.py receipt --text <가린 글자 폴더> --out inputs/receipt.jsonl
python make_inputs.py photo --photos <사진 폴더> --out inputs/photo.jsonl
"""

import argparse
import json
import sys
from pathlib import Path

AI_SERVER = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(AI_SERVER))

from app.ingredients import default_units  # noqa: E402
from app.photo_prompt import build_prompt as photo_prompt  # noqa: E402
from app.privacy import mask_personal_info  # noqa: E402
from app.receipt_prompt import build_prompt as receipt_prompt  # noqa: E402

REPO = AI_SERVER.parent
RECEIPT_SHAPE = """
# 답의 모양

아래 모양의 JSON 객체 하나만 답한다. 줄을 바꾸거나 들여쓰지 않고 한 줄로 적는다.
{"store_name": 글자 또는 null, "purchased_at": "YYYY-MM-DD" 또는 null, "total_price": 정수 또는 null, "items": [{"raw_name": 글자, "is_food": true/false, "name": 글자 또는 null, "quantity": 숫자 또는 null, "pieces": 정수 또는 null, "unit": 글자 또는 null, "package_amount": 숫자 또는 null, "amount_unit": "g", "ml" 또는 null, "line_amount": 정수 또는 null, "discount": 정수, "needs_review": true/false}]}
"""


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("kind", choices=["receipt", "photo"])
    parser.add_argument("--text", type=Path)
    parser.add_argument("--photos", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if args.out.resolve().is_relative_to(REPO):
        raise SystemExit("입력에는 영수증 글자가 있다. 저장소 밖에 저장한다")
    names, rows = list(default_units()), []
    if args.kind == "receipt":
        for path in sorted(args.text.glob("*.txt")):
            text = path.read_text(encoding="utf-8")
            if mask_personal_info(text) != text:
                raise SystemExit(f"{path.stem}: 아직 가릴 것이 남아 있다")
            rows.append({"id": path.stem, "prompt": receipt_prompt(text, names) + RECEIPT_SHAPE})
    else:
        prompt = photo_prompt(names)
        rows = [{"id": p.stem, "prompt": prompt, "image": p.name} for p in sorted(args.photos.glob("*.jpg"))]
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), encoding="utf-8")
    print(len(rows), "장", args.out)


if __name__ == "__main__":
    main()
