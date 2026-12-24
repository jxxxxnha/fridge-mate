"""가린 영수증 글자 → 6-4 RecognitionResult (#252). LLM을 부르지 않는다.

layout.py가 줄과 숫자를, names.py가 재료 이름을 찾는다. 여기서는 둘을 합쳐 LLM이 내던 중간 양식
(app/receipt_prompt.py의 ANSWER_SCHEMA)을 만들고, 할인·단위·묶음 계산은 서비스와 같은 parse_answer에 맡긴다.
"""

import csv
import json
import re
import sys
from functools import lru_cache
from pathlib import Path

AI_SERVER = Path(__file__).resolve().parents[2]
SEED = AI_SERVER.parent / "supabase" / "seed-data"
for _path in (str(AI_SERVER), str(Path(__file__).resolve().parent)):
    if _path not in sys.path:
        sys.path.insert(0, _path)

from app.receipt_prompt import ParsedReceipt, parse_answer  # noqa: E402
from layout import Line, Receipt, read_receipt  # noqa: E402
from names import Match, Matcher, load_aliases, read_pack  # noqa: E402

import words  # noqa: E402

DEFAULT_FUZZY = "jamo"


@lru_cache
def dictionary() -> dict[str, str]:
    with (SEED / "ingredients.csv").open(encoding="utf-8-sig", newline="") as file:
        return {row["name"]: row["default_unit"] for row in csv.DictReader(file)}


@lru_cache
def categories() -> dict[str, str]:
    with (SEED / "ingredients.csv").open(encoding="utf-8-sig", newline="") as file:
        return {row["name"]: row["category"] for row in csv.DictReader(file)}


@lru_cache
def matcher(fuzzy: str = DEFAULT_FUZZY) -> Matcher:
    return Matcher(dictionary(), load_aliases(SEED / "aliases.csv"), fuzzy)


# 음식점, 카페. "식품"이나 "마트"가 들어간 가게 이름과 겹치지 않는 말만 둔다
_RESTAURANT = re.compile(
    r"SUBWAY|서브웨이|롯데리아|맥도날드|버거킹|맘스터치|KFC|스타벅스|이디야|투썸|배스킨|baskin|파스타|피자|치킨|버거|케밥|분식|식당|김밥|국밥|국수|"
    r"카페|커피|와플|갈비|한우\(|포차|횟집|초밥|반점|족발|보쌈", re.I
)


def _sells_goods(store: str | None) -> bool:
    """음식보다 생활용품을 많이 파는 가게."""
    return bool(re.search(r"다이소|다이속|아성", store or ""))


def _judge(line: Line, receipt: Receipt, names: Matcher) -> Match:
    match = names.match(line.name)
    if _sells_goods(receipt.store):
        # 다이소는 상품 번호 자릿수로 갈린다. 식품은 8자리 이상, 생활용품은 7자리 이하다 (train·val에서 확인)
        food = len(line.code) >= 8 if line.code else match.how in ("exact", "partial", "finished")
        if not food:
            return Match(None, False, not line.code, "nonfood")
        return match
    menu = receipt.is_menu or _RESTAURANT.search(receipt.store or "")
    if menu and match.is_food and match.name and match.name != "식빵":
        # 식당 메뉴는 재료 이름이 들어 있어도 재료가 아니다
        return Match(None, True, match.guess, "finished")
    return match


# 과일은 가루나 병으로 팔지 않는다. 용량이 이렇게 적힌 것은 음료나 과자다
_JUICE_OK = {"레몬": "레몬즙"}


def _check_size(match: Match, line: Line) -> Match:
    """재료의 종류와 맞지 않는 용량이면 완제품으로 본다 ("포도 1.5L", "사과 35g")."""
    if match.name is None or categories().get(match.name) not in ("fruit", "vegetable"):
        return match
    pack = read_pack(line.name)
    bottle = pack.amount_unit == "ml" or re.search(r"(?<![\d.])[12]\.\d\s*$|100\s?%", line.name)
    if bottle and not line.tax_free:
        name = _JUICE_OK.get(match.name)
        return Match(name, True, True, "partial" if name else "finished")
    if categories()[match.name] == "fruit" and pack.amount_unit == "g" and pack.amount < 70:
        return Match(None, True, False, "finished")
    return match


def _cut_amount(raw: str, default: str) -> tuple[float | None, str | None]:
    """단위가 잘리거나 깨진 용량. 재료의 기본 단위로 짐작하고 확인 필요로 둔다."""
    if default == "ml":
        # "콩기름1.8", "콩기름1.81"(L을 1로), "생수21*6입"(2L)
        match = re.search(r"(?<![\d.])(\d\.\d)[1Il|]?\s*$|(?<![\d.])([12])[1Il|](?=[\s.,]*[*#x×])", raw)
        if match:
            return round(float(match[1] or match[2]) * 1000), "ml"
    # "아몬드250", "식빵 650"
    match = re.search(r"(?<=[가-힣])\s*([1-9]\d{1,2}[05])\s*$|(?<=[가-힣])\s*([1-9]\d[05])\s*$|(?<=[가-힣])\s*(768)\s*$", raw)
    if match:
        return int(match[1] or match[2] or match[3]), default
    return None, None


def _to_answer(line: Line, match: Match) -> dict:
    pack = read_pack(line.name)
    numbers, guess = line.numbers, match.guess
    amount, amount_unit = pack.amount, pack.amount_unit
    default = dictionary().get(match.name or "")
    if amount is None and default in ("g", "ml"):
        amount, amount_unit = _cut_amount(line.name, default)
        guess = guess or amount is not None
    quantity = numbers.qty
    if quantity is not None and quantity == int(quantity):
        quantity = int(quantity)
    return {
        "raw_name": line.name,
        "is_food": match.is_food,
        "name": match.name,
        "quantity": quantity,
        "pieces": pack.pieces,
        "unit": pack.unit,
        "package_amount": amount,
        "amount_unit": amount_unit,
        "line_amount": numbers.amount,
        "discount": line.discount,
        "needs_review": guess or numbers.amount is None or not numbers.checked,
    }


def extract(masked_text: str, fuzzy: str = DEFAULT_FUZZY) -> ParsedReceipt:
    """가린 영수증 글자 한 장을 읽어 6-4 양식으로 낸다. masked_text는 개인정보를 가린 글자여야 한다."""
    receipt = read_receipt(masked_text)
    names = matcher(fuzzy)
    answer = {
        "store_name": receipt.store,
        "purchased_at": receipt.date,
        "total_price": receipt.total,
        "items": [_to_answer(line, _check_size(_judge(line, receipt, names), line)) for line in receipt.items],
    }
    return parse_answer(json.dumps(answer, ensure_ascii=False), dictionary())
