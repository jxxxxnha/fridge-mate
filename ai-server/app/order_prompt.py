"""쇼핑앱 주문내역 캡처 LLM 프롬프트 만들기와 답 정리 (#250).

흐름: 개인정보와 배송 정보를 뺀 OCR 글자 → build_prompt → LLM(app/llm.py) → parse_answer → 6-4 RecognitionResult

영수증(app/receipt_prompt.py)의 정리와 검증을 그대로 쓴다. 여기서는 주문내역에만 있는 것을 영수증 답의 모양으로 바꿔 넘긴다.
- 취소·반품한 상품은 LLM이 표시만 하고, 여기서 뺀다
- 상품 이름 안의 개수("300g, 2개")와 주문 수량("· 3개")을 곱해 산 개수로 만든다
- "500ml x 6개입"은 포장 하나의 용량(3000ml)으로 바꾼다
- 하나 값이면 주문 수량을 곱한다
- 구매일은 주문한 날, 안 보이면 도착한 날이다. 여러 개면 가장 이른 날을 쓴다

app/order_capture.py가 이 순서로 부른다.
"""

import re
from collections.abc import Mapping
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from app.receipt_prompt import (
    _ITEM_PROPERTIES,
    ParsedReceipt,
    _is_int,
    _is_positive,
    _load_json,
    fill_template,
    to_result,
)
from app.receipt_prompt import ANSWER_SCHEMA as RECEIPT_SCHEMA

_TEMPLATE_PATH = Path(__file__).parent / "prompts" / "order_capture.md"

# 주문내역에만 있는 칸. {앞에 오는 영수증 칸: (이름, 모양)}. LLM은 칸 순서대로 적어서 관계있는 칸 바로 뒤에 둔다
_ORDER_FIELDS: dict[str, tuple[str, dict[str, Any]]] = {
    "raw_name": ("canceled", {"type": "boolean"}),
    "quantity": ("option_count", {"type": ["integer", "null"]}),
    "line_amount": ("amount_basis", {"type": "string", "enum": ["total", "each", "unknown"]}),
}
_ORDER_ITEM_PROPERTIES: dict[str, Any] = {}
for _name, _shape in _ITEM_PROPERTIES.items():
    _ORDER_ITEM_PROPERTIES[_name] = _shape
    if _name in _ORDER_FIELDS:
        _ORDER_ITEM_PROPERTIES.update([_ORDER_FIELDS[_name]])

_HEADER: dict[str, Any] = {
    "store_name": RECEIPT_SCHEMA["properties"]["store_name"],
    "order_dates": {"type": "array", "items": {"type": "string"}},
    "arrived_dates": {"type": "array", "items": {"type": "string"}},
    "total_price": RECEIPT_SCHEMA["properties"]["total_price"],
}

# LLM 답의 모양. 6-4 양식이 아니라 parse_answer가 받는 중간 양식이다
ANSWER_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        **_HEADER,
        "items": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": _ORDER_ITEM_PROPERTIES,
                "required": list(_ORDER_ITEM_PROPERTIES),
                "additionalProperties": False,
            },
        },
    },
    "required": [*_HEADER, "items"],
    "additionalProperties": False,
}

# 포장 하나에 같은 용량이 몇 개 들었는지 분명한 글자 (500ml x 6개입, 80g*4)
_EACH_AMOUNT = re.compile(r"(\d+(?:\.\d+)?)\s?(kg|g|ml|l)\s?[xX×*＊]\s?(\d{1,3})(?!\d)", re.IGNORECASE)
_TO_BASE = {"g": ("g", 1), "kg": ("g", 1000), "ml": ("ml", 1), "l": ("ml", 1000)}

_KST = timezone(timedelta(hours=9))
# LLM이 적은 날짜. 연도가 안 보이는 화면이면 월과 일만 온다 (12-24)
_DAY = re.compile(r"(?:(20\d{2})-)?(\d{1,2})-(\d{1,2})", re.ASCII)
# 연도 없는 날짜가 이만큼 안쪽으로 다가올 날이면 작년이 아니라 도착 예정일로 본다
_SOON = timedelta(days=14)


def build_prompt(masked_text: str, ingredient_names: list[str]) -> str:
    """프롬프트를 만든다. masked_text는 app.receipt_text.read_masked_order_capture로 받은 글자여야 한다."""
    return fill_template(_TEMPLATE_PATH, "order", masked_text, ingredient_names)


def _package_total(item: Mapping[str, Any]) -> float | None:
    """포장 하나의 용량. "500ml x 6개입"처럼 하나치 용량과 개수가 같이 적혀 있을 때만 구하고, 분명하지 않으면 None이다."""
    amount, pieces = item.get("package_amount"), item.get("pieces")
    if not (_is_positive(amount) and _is_int(pieces) and pieces > 1 and isinstance(item.get("raw_name"), str)):
        return None
    for number, unit, count in _EACH_AMOUNT.findall(item["raw_name"]):
        base, factor = _TO_BASE[unit.lower()]
        if int(count) != pieces or base != item.get("amount_unit"):
            continue
        each = float(number) * factor
        total = round(each * pieces, 3)
        # LLM이 하나치를 적었든 이미 더한 값을 적었든 글자와 맞을 때만 쓴다
        if amount in (each, total):
            return total
    return None


def _to_receipt_item(raw: Mapping[str, Any]) -> dict[str, Any]:
    """주문내역 품목을 영수증 답의 모양으로 바꾼다. 틀린 값은 그대로 두어 영수증 쪽 검증이 비우게 한다."""
    item = dict(raw)
    # 취소했는지 답하지 않은 상품은 빼지 않고 사람이 보게 한다
    review = not isinstance(item.pop("canceled", None), bool) or item.get("needs_review") is True

    if isinstance(item.get("raw_name"), str):
        # 상품 이름이 두 줄로 나뉘는 일이 많다. 영수증처럼 첫 줄만 남기면 용량과 개수가 빠진다
        item["raw_name"] = " ".join(item["raw_name"].split())
    if item.get("unit") == "개":
        # "마늘 300g, 2개"의 개는 산 개수다. 낱개로 세는 재료면 영수증 쪽에서 다시 "개"가 된다
        item["unit"] = None

    ordered, option, pieces = item.get("quantity"), item.pop("option_count", None), item.get("pieces")
    basis, price = item.pop("amount_basis", None), item.get("line_amount")
    count = option if ordered is None else ordered
    if price is not None and count is not None and count != 1:
        if basis == "each" and _is_int(price) and _is_positive(count) and count == int(count):
            item["line_amount"] = price * int(count)
        elif basis != "total":
            # 하나 값인지 합계인지 모른다. 보이는 값을 두고 사람이 보게 한다
            review = True

    if _is_int(option) and 0 < option < 1000:
        if ordered is None:
            item["quantity"] = option
        elif _is_positive(ordered):
            item["quantity"] = ordered * option
            # 같은 개수가 이름과 수량 칸에 두 번 적힌 화면이면 곱한 값이 틀린다
            review = review or (ordered > 1 and option > 1)
        # 숫자 하나를 두 칸에 적었을 수 있다 ("500ml x 6개"의 6)
        review = review or (option > 1 and option == pieces)
    elif option is not None:
        review = True

    total = _package_total(item)
    if total is not None:
        item["package_amount"], item["pieces"] = total, None

    item["needs_review"] = review
    return item


def _texts(values: Any) -> list[str]:
    """날짜 목록에서 겹치지 않는 글자. 목록이 아니면 비고, 글자가 아닌 것이 섞여도 멈추지 않게 글자로 바꾼다."""
    return list(dict.fromkeys(str(value).strip() for value in values)) if isinstance(values, list) else []


def _past_day(text: str, today: date) -> date | None:
    """날짜 글자를 오늘까지의 날짜로 바꾼다. 틀리거나 오늘보다 뒤면 None이다.

    연도가 없으면 가장 가까운 지난 날로 본다. 곧 다가올 날이면 LLM이 도착 예정일을 잘못 적은 것으로 보고 버린다.
    """
    found = _DAY.fullmatch(text)
    if not found:
        return None
    year, month, day = found.groups()
    # 연말에는 다가올 날이 내년이다. 늦은 해부터 본다
    for candidate in (int(year),) if year else (today.year + 1, today.year, today.year - 1):
        try:
            result = date(candidate, int(month), int(day))
        except ValueError:
            continue
        if result <= today:
            return result
        if result - today <= _SOON:
            return None
    return None


def _purchased_at(ordered: list[str], arrived: list[str], today: date) -> str | None:
    """산 날. 주문한 날이 먼저고, 쓸 수 있는 주문한 날이 없으면 도착한 날이다.

    여러 개면 가장 이른 날을 쓴다. 소비기한을 이 날부터 세므로, 늦게 잡는 것보다 이르게 잡는 쪽이 안전하다.
    """
    for texts in (ordered, arrived):
        days = [day for text in texts if (day := _past_day(text, today))]
        if days:
            return min(days).isoformat()
    return None


def parse_answer(answer: str, default_units: Mapping[str, str], today: date | None = None) -> ParsedReceipt:
    """LLM 답을 6-4 양식으로 바꾼다. 틀린 값을 다루는 방법은 receipt_prompt.parse_answer와 같다.

    취소·반품한 상품은 뺀다. 답 전체를 쓸 수 없으면 receipt_prompt.AnswerError를 낸다.
    today는 한국 기준 오늘이고, 시험할 때만 넣는다.
    """
    data = _load_json(answer)
    problems: list[str] = []

    items: list[Any] = []
    for raw in data["items"]:
        if isinstance(raw, dict) and raw.get("canceled") is True:
            problems.append("취소하거나 반품한 상품이라 뺌")
            continue
        items.append(_to_receipt_item(raw) if isinstance(raw, dict) else raw)

    ordered, arrived = _texts(data.get("order_dates")), _texts(data.get("arrived_dates"))
    today = today or datetime.now(_KST).date()
    purchased_at = _purchased_at(ordered, arrived, today)
    if purchased_at is None and (ordered or arrived):
        problems.append("쓸 수 있는 날짜가 없어 구매일을 비움")
    total_price = data.get("total_price")
    # "2026-12-24"와 "12-24"는 같은 날이다. 날짜로 못 바꾼 글자는 그대로 센다
    if len({_past_day(text, today) or text for text in ordered}) > 1:
        # 총액은 그중 한 주문의 값이다
        problems.append("주문 날짜가 여러 개라 총액을 비움")
        total_price = None

    parsed = to_result(
        {
            "store_name": data.get("store_name"),
            "purchased_at": purchased_at,
            "total_price": total_price,
            "items": items,
        },
        default_units,
        "order_capture",
    )
    return ParsedReceipt(parsed.result, problems + parsed.problems)
