"""포장지에서 읽은 소비기한 확인 (AI-11, #129).

VLM은 날짜를 그럴듯하게 지어내거나 제조일을 소비기한으로 적을 때가 있다. 그래서 포장지에 찍힌 글자도 같이 받아서,
날짜가 그 글자에서 정말 나올 수 있는지 여기서 다시 맞춰 본다. 맞지 않으면 비운다.
VLM이 글자부터 잘못 읽었으면 여기서도 알 수 없다. 그건 확인 화면에서 사람이 본다.
"""

import re
from collections.abc import Iterator
from datetime import date, datetime, timedelta, timezone
from typing import Any

_KST = timezone(timedelta(hours=9))

# VLM이 답하는 날짜의 종류: 소비기한, 제조일, 무슨 날짜인지 적혀 있지 않음
DATE_KINDS = ("expiry", "made", "unknown")

_EXPIRY_WORDS = re.compile(r"까지|소비|유통|기한|best|before|use\s*by|\bexp|\bbbe?\b|賞味|消費", re.IGNORECASE)
_MADE_WORDS = re.compile(r"제조|생산|산란|포장일|\bmf[gd]|manufactur|\bprod|\bpack(?:ed|ing)|製造", re.IGNORECASE)
_MONTHS = {name: number for number, name in enumerate(
    ("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"), 1)}
_MONTH_NAME = re.compile(rf"(?<![a-z])({'|'.join(_MONTHS)})[a-z]*", re.IGNORECASE)
# 한글이나 한자가 있으면 두 자리 연도는 앞에 온다 (26.12.30까지)
_YEAR_FIRST_TEXT = re.compile(r"[가-힣\u4e00-\u9fff]")
# 겹치는 자리도 모두 본다. "LOT 3 26.12.30"에서 앞 숫자에 붙잡히지 않게 한다
_SEPARATED = re.compile(r"(?<!\d)(?=(\d{4}|\d{1,2})[\s.,/\-년월年月]+(\d{1,2})[\s.,/\-월月]+(\d{4}|\d{1,2})(?!\d))")
_JOINED = re.compile(r"(?<!\d)(\d{8}|\d{6})(?!\d)")


def _triples(text: str) -> Iterator[tuple[str, str, str]]:
    text = _MONTH_NAME.sub(lambda found: f" {_MONTHS[found[1].lower()]} ", text)
    yield from _SEPARATED.findall(text)
    for digits in _JOINED.findall(text):
        if len(digits) == 8:
            yield digits[:4], digits[4:6], digits[6:]
            yield digits[:2], digits[2:4], digits[4:]
        else:
            yield digits[:2], digits[2:4], digits[4:]


def _readings(triple: tuple[str, str, str], year_first: bool) -> set[str]:
    """숫자 세 개를 날짜로 읽는 방법들. 연도가 어느 자리인지 알 수 없으면 여러 개다."""
    a, b, c = triple
    if len(a) == 4 or (year_first and len(c) != 4):
        orders = [(a, b, c)]
    elif len(c) == 4:
        orders = [(c, b, a), (c, a, b)]
    else:
        orders = [(a, b, c), (c, b, a), (c, a, b)]
    dates = set()
    for year, month, day in orders:
        if len(year) not in (2, 4) or len(day) > 2:
            continue
        number = int(year) + (2000 if len(year) == 2 else 0)
        if not 2000 <= number <= 2099:
            continue  # web이 저장할 수 있는 범위 밖이다 (lib/recognition-save.ts)
        try:
            dates.add(date(number, int(month), int(day)).isoformat())
        except ValueError:
            continue
    return dates


def check_expiry(value: Any, printed: Any, kind: Any, today: date | None = None) -> tuple[str | None, bool, str | None]:
    """(소비기한, 사람이 봐야 하나, 고친 이유)를 돌려준다. 이유에는 읽은 글자를 넣지 않는다.

    value는 VLM이 답한 날짜, printed는 포장지에 찍힌 날짜 글자, kind는 DATE_KINDS 가운데 하나다.
    today는 한국 기준 오늘이고, 시험할 때만 넣는다.
    """
    text = printed if isinstance(printed, str) else ""
    if value in (None, ""):
        # 소비기한이 찍혀 있는데 날짜를 못 읽었으면 사람이 보게 한다
        return None, bool(text.strip()) and kind == "expiry", None
    says_made, says_expiry = bool(_MADE_WORDS.search(text)), bool(_EXPIRY_WORDS.search(text))
    if kind == "made" or (says_made and not says_expiry):
        return None, False, "제조일이라 소비기한을 비움"

    year_first = bool(_YEAR_FIRST_TEXT.search(text))
    matched = [dates for dates in (_readings(triple, year_first) for triple in _triples(text)) if value in dates]
    if not matched:
        return None, True, "찍힌 글자와 날짜가 달라 소비기한을 비움"
    now = (today or datetime.now(_KST).date()).isoformat()
    if kind != "expiry" and not says_expiry:
        # 표시 없이 날짜만 찍힌 포장지가 많다. 오늘보다 뒤면 제조일일 수 없으니 살리고 사람이 보게 한다
        if value <= now:
            return None, True, "소비기한인지 알 수 없는 지난 날짜라 비움"
        return value, True, None
    # 사람이 보는 경우: 04.09.2022처럼 일과 월을 가릴 수 없다, 제조일과 소비기한이 같이 찍혀 있다,
    # 이미 지난 날짜다 (지난 재료를 새로 넣는 일은 드물고 연도를 잘못 읽었을 때가 많다)
    return value, says_made or value < now or all(len(dates) > 1 for dates in matched), None
