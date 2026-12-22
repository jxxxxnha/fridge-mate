"""식재료 사진 VLM 프롬프트 만들기와 답 정리 (#124에서 만들고 #129에서 인식 주소에 연결했다).

흐름: 사진 + build_prompt → VLM(app/llm.py) → parse_answer → 6-4 RecognitionResult

사전에 없는 이름 비우기, 단위 목록 맞추기, 품목 하나씩 검증하기는 영수증(app/receipt_prompt.py)과 같은 규칙이다.
소비기한은 VLM이 적은 날짜를 그대로 믿지 않고, 같이 적게 한 포장지 글자와 맞춰 본다 (app/package_date.py).
app/photo.py가 이 순서로 부른다.
"""

from collections.abc import Mapping
from pathlib import Path
from typing import Any

from pydantic import ValidationError

from app.package_date import DATE_KINDS, check_expiry
from app.receipt_prompt import _COUNT_UNITS, ParsedReceipt, _default_unit, _load_json
from app.schemas import RecognitionItem, RecognitionResult

_TEMPLATE_PATH = Path(__file__).parent / "prompts" / "photo.md"

_ITEM_PROPERTIES: dict[str, Any] = {
    "raw_name": {"type": "string"},
    "is_food": {"type": "boolean"},
    "name": {"type": ["string", "null"]},
    "quantity": {"type": ["number", "null"]},
    "unit": {"type": ["string", "null"], "enum": [*_COUNT_UNITS, None]},
    "package_amount": {"type": ["number", "null"]},
    "amount_unit": {"type": ["string", "null"], "enum": ["g", "ml", None]},
    # 날짜를 고르기 전에 찍힌 글자부터 적게 한다. 이 두 칸은 6-4 결과에 넣지 않는다
    "date_text": {"type": ["string", "null"]},
    "date_kind": {"type": ["string", "null"], "enum": [*DATE_KINDS, None]},
    "expires_at": {"type": ["string", "null"]},
    "needs_review": {"type": "boolean"},
}

ANSWER_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "items": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": _ITEM_PROPERTIES,
                "required": list(_ITEM_PROPERTIES),
                "additionalProperties": False,
            },
        },
    },
    "required": ["items"],
    "additionalProperties": False,
}


def build_prompt(ingredient_names: list[str]) -> str:
    """사진과 함께 보낼 글자를 만든다. 사진보다 앞에 넣는다."""
    template = _TEMPLATE_PATH.read_text(encoding="utf-8")
    return template.replace("{{UNITS}}", ", ".join(_COUNT_UNITS)).replace("{{INGREDIENTS}}", ", ".join(ingredient_names))


def _to_item(raw: Mapping[str, Any], default_units: Mapping[str, str]) -> tuple[dict[str, Any], list[str]]:
    notes: list[str] = []
    is_food = raw.get("is_food") is not False
    review = raw.get("needs_review") is True

    name = raw.get("name") or None
    if name is not None and (not is_food or not isinstance(name, str) or name not in default_units):
        notes.append("사전에 없는 이름이라 비움" if is_food else "음식이 아닌데 이름이 있어 비움")
        name = None

    unit = raw.get("unit") or None
    if unit is not None and unit not in _COUNT_UNITS:
        notes.append("단위 목록에 없는 단위라 비움")
        unit, review = None, True

    expires_at = None
    if is_food:
        expires_at, check_date, note = check_expiry(raw.get("expires_at"), raw.get("date_text"), raw.get("date_kind"))
        review = review or check_date
        notes += [note] if note else []

    item = {
        "raw_name": raw.get("raw_name"),
        "name": name,
        "unmatched": is_food and name is None,
        "is_food": is_food,
        "quantity": raw.get("quantity"),
        # 사진의 단위는 센 단위다. 용량을 알아도 g·ml로 두지 않는다 (가짜 응답 예시의 "우유 1팩, 900 ml"와 같다)
        "unit": unit or _default_unit(name, False, default_units),
        "package_amount": raw.get("package_amount") if is_food else None,
        "amount_unit": raw.get("amount_unit") if is_food else None,
        "expires_at": expires_at,
        "needs_review": review,
    }
    return item, notes


def parse_answer(answer: str, default_units: Mapping[str, str]) -> ParsedReceipt:
    """VLM 답을 6-4 양식으로 바꾼다. default_units는 {사전 이름: 기본 단위}다.

    칸 하나가 틀리면 그 칸만 비우고 needs_review를 켠다. raw_name이 없는 품목만 뺀다.
    답 전체를 쓸 수 없으면 receipt_prompt.AnswerError를 낸다.
    """
    problems: list[str] = []
    items: list[RecognitionItem] = []
    for number, raw in enumerate(_load_json(answer)["items"], 1):
        if not isinstance(raw, dict):
            problems.append(f"품목 {number}: 모양이 달라서 뺌")
            continue
        item, notes = _to_item(raw, default_units)
        problems += [f"품목 {number}: {note}" for note in notes]
        try:
            items.append(RecognitionItem.model_validate(item))
            continue
        except ValidationError as error:
            bad = {str(e["loc"][0]) for e in error.errors() if e["loc"]}
        if "raw_name" in bad:
            problems.append(f"품목 {number}: 원문이 없어서 뺌")
            continue
        problems.append(f"품목 {number}: 값이 틀려 비움 ({', '.join(sorted(bad))})")
        item.update({key: None for key in bad})
        item["needs_review"] = True
        items.append(RecognitionItem.model_validate(item))
    return ParsedReceipt(RecognitionResult(source_type="photo", items=items), problems)
