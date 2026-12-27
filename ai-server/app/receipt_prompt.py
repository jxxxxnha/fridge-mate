"""영수증 LLM 프롬프트 만들기와 답 정리 (#80).

흐름: 개인정보를 가린 OCR 글자 → build_prompt → LLM(app/llm.py) → parse_answer → 6-4 RecognitionResult

LLM에게는 읽고 판단하는 일만 시키고, 정해진 규칙으로 되는 일은 여기서 한다.
- 할인은 LLM이 금액만 따로 적고, 빼는 계산은 여기서 한다
- 사전에 없는 이름을 지어내면 여기서 비운다
- 영수증에 단위가 없으면 채운다. 사전 기본 단위가 g·ml인데 포장 용량을 모르면 팩으로 둔다
- 낱개로 세는 재료는 포장 안에 든 개수를 곱해 "개"로 적는다 (달걀 30구 2판 → 60개)
- 품목 하나가 양식에 어긋나도 나머지는 살린다

app/receipt.py가 이 순서로 부른다. 쇼핑앱 주문내역(app/order_prompt.py)도 fill_template과 to_result를 같이 쓴다.
"""

import json
import math
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

from pydantic import ValidationError

from app.schemas import RecognitionItem, RecognitionResult

_TEMPLATE_PATH = Path(__file__).parent / "prompts" / "receipt.md"

# 영수증에 적힌 단위가 없을 때 쓰는 단위
# 사전에 없는 품목과 음식이 아닌 품목
_FALLBACK_UNIT = "개"
# 무게나 부피로 세는 재료인데 포장 용량을 모를 때. g로 두면 냉장고에 "새우 1 g"으로 들어간다
_UNKNOWN_AMOUNT_UNIT = "팩"

# LLM이 고를 수 있는 단위. 웹의 단위 목록(web/src/lib/units.ts의 UNITS)에서 양을 재는 단위(g, ml, 큰술 등)와 통, 포기를 뺀 것이다.
# 통과 포기는 확인 화면에서 사람이 고른다 (#302).
# 목록 밖의 단위(판, 병)로 답하면 확인 화면에서 사람이 고치기 전에는 저장되지 않는다
_COUNT_UNITS = ("개", "단", "대", "쪽", "모", "팩", "봉", "장", "마리")

# 낱개로 팔지 않는 재료. 몇 개들이인지 모르면 "1개"가 틀린 값일 때가 많아 사람이 보게 한다
_SOLD_IN_PACKS = ("달걀", "메추리알")

_ITEM_PROPERTIES: dict[str, Any] = {
    "raw_name": {"type": "string"},
    "is_food": {"type": "boolean"},
    "name": {"type": ["string", "null"]},
    "quantity": {"type": ["number", "null"]},
    "pieces": {"type": ["integer", "null"]},
    "unit": {"type": ["string", "null"], "enum": [*_COUNT_UNITS, None]},
    "package_amount": {"type": ["number", "null"]},
    "amount_unit": {"type": ["string", "null"], "enum": ["g", "ml", None]},
    "line_amount": {"type": ["integer", "null"]},
    "discount": {"type": "integer"},
    "needs_review": {"type": "boolean"},
}

# LLM 답의 모양. 6-4 양식이 아니라 parse_answer가 받는 중간 양식이다
ANSWER_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "store_name": {"type": ["string", "null"]},
        "purchased_at": {"type": ["string", "null"]},
        "total_price": {"type": ["integer", "null"]},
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
    "required": ["store_name", "purchased_at", "total_price", "items"],
    "additionalProperties": False,
}


class AnswerError(ValueError):
    """LLM 답을 쓸 수 없다. JSON이 아니거나 items 목록이 없다."""


@dataclass
class ParsedReceipt:
    result: RecognitionResult
    # 고치거나 뺀 것. 영수증 글자가 로그에 남지 않게 품목 번호와 이유만 적는다
    problems: list[str] = field(default_factory=list)


def build_prompt(masked_text: str, ingredient_names: list[str]) -> str:
    """프롬프트를 만든다. masked_text는 app.receipt_text.read_masked_receipt로 받은 글자여야 한다."""
    return fill_template(_TEMPLATE_PATH, "receipt", masked_text, ingredient_names)


def fill_template(path: Path, tag: str, masked_text: str, ingredient_names: list[str]) -> str:
    """지시문의 빈칸을 채운다. 읽은 글자는 <tag>와 </tag> 사이의 {{TAG_TEXT}} 자리에 들어간다."""
    template = path.read_text(encoding="utf-8")
    text = masked_text.strip()
    closing = f"</{tag}>"
    # 한 번만 지우면 남은 글자가 이어져 다시 </receipt>가 될 수 있다
    while closing in text:
        text = text.replace(closing, "")
    # 읽은 글자를 마지막에 넣는다. 글자 안에 {{INGREDIENTS}}가 있어도 바뀌지 않는다
    return (
        template.replace("{{UNITS}}", ", ".join(_COUNT_UNITS))
        .replace("{{INGREDIENTS}}", ", ".join(ingredient_names))
        .replace(f"{{{{{tag.upper()}_TEXT}}}}", text)
    )


def _load_json(answer: str) -> dict[str, Any]:
    text = answer.strip()
    if text.startswith("```"):
        # JSON만 달라고 해도 코드 블록으로 감싸는 모델이 있다
        text = text.split("\n", 1)[-1].rsplit("```", 1)[0]
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        data = None
    # except 블록 밖에서 낸다. 안에서 내면 답 전체를 들고 있는 JSONDecodeError가 __context__에 남는다
    if data is None:
        raise AnswerError("LLM 답이 JSON이 아니다")
    if not isinstance(data, dict) or not isinstance(data.get("items"), list):
        raise AnswerError("LLM 답에 items 목록이 없다")
    return data


def _is_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _is_positive(value: Any) -> bool:
    if isinstance(value, float):
        return math.isfinite(value) and value > 0
    return _is_int(value) and value > 0


def _default_unit(name: str | None, has_package: bool, default_units: Mapping[str, str]) -> str:
    unit = default_units.get(name or "", _FALLBACK_UNIT)
    return _UNKNOWN_AMOUNT_UNIT if unit in ("g", "ml") and not has_package else unit


def _to_item(raw: Mapping[str, Any], default_units: Mapping[str, str]) -> tuple[dict[str, Any], list[str]]:
    notes: list[str] = []
    review = raw.get("needs_review") is True
    is_food = raw.get("is_food") is not False

    name = raw.get("name") or None
    if name is not None and (not is_food or not isinstance(name, str) or name not in default_units):
        notes.append("사전에 없는 이름이라 비움" if is_food else "음식이 아닌데 이름이 있어 비움")
        name = None

    price, discount = raw.get("line_amount"), raw.get("discount") or 0
    if _is_int(price) and not _is_int(discount):
        # 할인을 못 읽었는데 그대로 두면 할인 전 가격이 맞는 값처럼 들어간다
        notes.append("할인이 정수가 아니라 가격을 비움")
        price, review = None, True
    elif _is_int(price):
        # 빼기 표시를 붙여 적는 모델도 있다
        price -= abs(discount)
        if price < 0:
            notes.append("할인을 빼면 음수라 가격을 비움")
            price, review = None, True

    package_amount, amount_unit = raw.get("package_amount"), raw.get("amount_unit")
    if not is_food:
        package_amount = amount_unit = None
    # 둘 중 하나만 있거나 값이 틀리면 양식 검사에서 비워지니 없는 것으로 본다
    has_package = _is_positive(package_amount) and amount_unit in ("g", "ml")

    unit = raw.get("unit") or None
    if unit is not None and unit not in _COUNT_UNITS:
        notes.append("단위 목록에 없는 단위라 비움")
        unit = None
        review = review or is_food

    quantity, pieces = raw.get("quantity"), raw.get("pieces")
    # 산 개수를 모르면 g·ml로 두지 않는다. 확인 화면에서 "1"을 넣으면 1 g으로 저장된다
    unit = unit or _default_unit(name, has_package and _is_positive(quantity), default_units)
    if _is_positive(quantity) and quantity != int(quantity):
        # 수량 칸에 무게(0.632)가 찍힌 품목이다. 단위를 알 수 없으니 사람이 보게 한다
        notes.append("수량이 정수가 아니라 확인 필요")
        review = True
    # 달걀 30구 한 판을 "1개"로 두면 냉장고에 달걀이 한 알만 들어간다. 낱개로 세는 재료만 곱한다.
    # 용량을 알면 냉장고에는 g·ml로 들어가니 곱하지 않는다
    in_pack = _is_int(pieces) and pieces > 1
    if in_pack and has_package:
        # "200ml 4입"의 용량이 하나치인지 전체인지 알 수 없다
        notes.append("묶음 용량이 하나치인지 전체인지 확인 필요")
        review = True
    elif in_pack and default_units.get(name or "") == "개":
        if _is_positive(quantity):
            quantity *= pieces
        unit = "개"
    elif name in _SOLD_IN_PACKS and not has_package:
        notes.append("몇 개들이인지 몰라 확인 필요")
        review = True

    raw_name = raw.get("raw_name")
    if isinstance(raw_name, str):
        # 아랫줄의 바코드와 가격까지 붙여 적는 일이 있다. 품목 이름은 첫 줄에 있다
        raw_name = raw_name.strip().split("\n", 1)[0]

    item = {
        "raw_name": raw_name,
        "name": name,
        "unmatched": is_food and name is None,
        "is_food": is_food,
        "quantity": quantity,
        "unit": unit,
        "package_amount": package_amount,
        "amount_unit": amount_unit,
        "price": price,
        "needs_review": review,
    }
    return item, notes


def parse_answer(answer: str, default_units: Mapping[str, str]) -> ParsedReceipt:
    """LLM 답을 6-4 양식으로 바꾼다. default_units는 {사전 이름: 기본 단위}다.

    칸 하나가 틀리면 그 칸만 비우고 needs_review를 켠다. raw_name이 없는 품목만 뺀다.
    답 전체를 쓸 수 없으면 AnswerError를 낸다.
    """
    return to_result(_load_json(answer), default_units, "receipt")


def to_result(
    data: Mapping[str, Any], default_units: Mapping[str, str], source_type: Literal["receipt", "order_capture"]
) -> ParsedReceipt:
    """JSON으로 읽은 답을 6-4 양식으로 바꾼다. items는 목록이어야 한다."""
    problems: list[str] = []

    items: list[RecognitionItem] = []
    for number, raw in enumerate(data["items"], 1):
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
        for key in bad:
            item[key] = None
        item["needs_review"] = True
        items.append(RecognitionItem.model_validate(item))

    header = {key: data.get(key) for key in ("store_name", "purchased_at", "total_price")}
    try:
        result = RecognitionResult(source_type=source_type, items=items, **header)
    except ValidationError as error:
        bad = {str(e["loc"][0]) for e in error.errors() if e["loc"]}
        problems.append(f"영수증: 값이 틀려 비움 ({', '.join(sorted(bad))})")
        header.update({key: None for key in bad})
        result = RecognitionResult(source_type=source_type, items=items, **header)
    return ParsedReceipt(result, problems)
