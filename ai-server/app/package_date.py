"""포장지에서 읽은 소비기한 확인 (AI-11, #129).

VLM은 날짜를 그럴듯하게 지어내거나 제조일을 소비기한으로 적을 때가 있다. 그래서 포장지에 찍힌 글자도 같이 받아서,
날짜가 그 글자에서 정말 나올 수 있는지 여기서 다시 맞춰 본다. 맞지 않으면 비운다.
VLM이 글자부터 잘못 읽었으면 여기서도 알 수 없다. 그건 확인 화면에서 사람이 본다.
"""

import re
from datetime import date, datetime, timedelta, timezone
from typing import Any

_KST = timezone(timedelta(hours=9))

# VLM이 답하는 날짜의 종류: 소비기한, 제조일, 무슨 날짜인지 적혀 있지 않음
DATE_KINDS = ("expiry", "made", "unknown")

# "소비자상담실", "유통전문판매원", "제조원", "제조번호", "제조일로부터 12개월", "PRODUCT OF"처럼 날짜 표시가 아닌 말은 뺀다
_EXPIRY_WORDS = re.compile(
    r"까지|소비(?!자)|유통(?!전문|업|사|처)|기한|best|before|use\s*by|\bexp|\bbbe?\b|賞味|消費|保质", re.IGNORECASE)
_MADE_WORDS = re.compile(
    r"제조(?!원|사|회사|번호|업|자|국|(?:[연년]월)?일자?로?\s*부터)|생산(?!자|지|국|이력)|산란|도축|가공(?:일|\s*\d)|포장(?:일|\s*\d)"
    r"|\bmf[gd]|manufactured(?!\s+(?:by|in|for))|\bprod(?:uction|uced\s+on)?\b|\bpack(?:ed(?!\s+(?:by|in|for))|ing|\s+date)|\bpkd"
    r"|製造(?!者|所|元)|生产", re.IGNORECASE)
_MONTHS = {name: number for number, name in enumerate(
    ("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"), 1)}
_MONTH_NAME = re.compile(rf"(?<![a-z])({'|'.join(_MONTHS)})[a-z]*", re.IGNORECASE)
# 한글이나 한자가 있으면 두 자리 연도는 앞에 온다 (26.12.30까지)
_YEAR_FIRST_TEXT = re.compile(r"[가-힣\u4e00-\u9fff]")
# 겹치는 자리도 모두 본다. "LOT 3 26.12.30"에서 앞 숫자에 붙잡히지 않게 한다. #이 붙은 수는 글자로 적힌 달이다
_SEPARATED = re.compile(
    r"(?<![\d#])(?=((\d{4}|#?\d{1,2})[\s.,/\-·・–．년월年月]+(#?\d{1,2})[\s.,/\-·・–．월月]+(\d{4}|\d{1,2}))(?!\d))")
_JOINED = re.compile(r"(?<!\d)(\d{8}|\d{6})(?!\d)")


def _find_dates(text: str) -> list[tuple[int, int, set[str]]]:
    """글자에서 날짜로 읽을 수 있는 곳을 모두 찾는다: (시작, 끝, 읽는 방법들)."""
    year_first = bool(_YEAR_FIRST_TEXT.search(text))
    found = [(m.start(1), m.end(1), _readings((m[2], m[3], m[4]), year_first)) for m in _SEPARATED.finditer(text)]
    for m in _JOINED.finditer(text):
        digits = m[0]
        dates = _readings((digits[:2], digits[2:4], digits[4:]), year_first)
        if len(digits) == 8:
            dates |= _readings((digits[:4], digits[4:6], digits[6:]), year_first)
        found.append((m.start(), m.end(), dates))
    return [each for each in found if each[2]]


def _readings(triple: tuple[str, str, str], year_first: bool) -> set[str]:
    """숫자 세 개를 날짜로 읽는 방법들. 연도가 어느 자리인지 알 수 없으면 여러 개다."""
    a, b, c = triple
    if len(a) == 4 or (year_first and len(c) != 4):
        orders = [(a, b, c)]
    elif len(c) == 4:
        orders = [(c, b, a), (c, a, b)]
    else:
        orders = [(a, b, c), (c, b, a), (c, a, b)]
    if any("#" in part for part in triple):
        orders = [order for order in orders if "#" in order[1]]
    dates = set()
    for year, month, day in orders:
        if len(year) not in (2, 4) or len(day) > 2:
            continue
        number = int(year) + (2000 if len(year) == 2 else 0)
        if not 2000 <= number <= 2099:
            continue  # web이 저장할 수 있는 범위 밖이다 (lib/recognition-save.ts)
        try:
            dates.add(date(number, int(month.lstrip("#")), int(day)).isoformat())
        except ValueError:
            continue
    return dates


# "2026.11.02 16까지"처럼 날짜와 "까지" 사이에 남은 숫자. VLM이 날짜를 옮기다 깨뜨린 흔적이다 (#129에서 실제로 나왔다)
_LEFTOVER = re.compile(r"\s*\d{1,2}(?!\d|\s*[:시])\D{0,3}까지")
# 날짜 바로 뒤에 붙은 괄호
_BRACKET = re.compile(r"^\s*\(([^)]*)\)")


def _is_made(text: str, start: int, end: int, dates: list[tuple[int, int, set[str]]]) -> bool:
    """제조일과 소비기한이 같이 찍혔을 때, 이 날짜가 제조일인지 바로 앞이나 뒤 괄호에 붙은 말로 가린다."""
    if re.match(r"\s*일?\s*\(?\s*까지", text[end:]):
        return False
    previous = max((other for _, other, _ in dates if other <= start), default=0)
    label = text[previous:start]
    if previous:
        label = _BRACKET.sub("", label)  # 앞 날짜 뒤에 붙은 괄호는 앞 날짜의 말이다
    after = _BRACKET.match(text[end:])
    if after and (_MADE_WORDS.search(after[1]) or _EXPIRY_WORDS.search(after[1])):
        label = after[1]
    made = max((m.start() for m in _MADE_WORDS.finditer(label)), default=-1)
    return made > max((m.start() for m in _EXPIRY_WORDS.finditer(label)), default=-1)


def check_expiry(value: Any, printed: Any, kind: Any, today: date | None = None) -> tuple[str | None, bool, str | None]:
    """(소비기한, 사람이 봐야 하나, 고친 이유)를 돌려준다. 이유에는 읽은 글자를 넣지 않는다.

    value는 VLM이 답한 날짜, printed는 포장지에 찍힌 날짜 글자, kind는 DATE_KINDS 가운데 하나다.
    today는 한국 기준 오늘이고, 시험할 때만 넣는다.
    """
    text = printed if isinstance(printed, str) else ""
    text = _MONTH_NAME.sub(lambda found: f" #{_MONTHS[found[1].lower()]} ", text)
    says_made, says_expiry = bool(_MADE_WORDS.search(text)), bool(_EXPIRY_WORDS.search(text))
    dates = _find_dates(text)
    many = bool(dates) and min(end for _, end, _ in dates) <= max(start for start, _, _ in dates)  # 따로 찍힌 날짜가 둘 이상
    if value in (None, ""):
        # 소비기한이 찍혀 있는데 날짜를 못 읽었거나 제조일로 봤으면 사람이 보게 한다
        return None, says_expiry or (bool(text.strip()) and kind == "expiry"), None
    if kind == "made" or (says_made and not says_expiry):
        # VLM의 답과 글자가 서로 다르게 말하거나, 소비기한일 수 있는 다른 날짜가 있으면 사람이 본다
        return None, kind == "expiry" or says_expiry or many, "제조일이라 소비기한을 비움"

    matched = [each for each in dates if value in each[2]] if isinstance(value, str) else []
    if not matched:
        return None, True, "찍힌 글자와 날짜가 달라 소비기한을 비움"
    if says_made and all(_is_made(text, start, end, dates) for start, end, _ in matched):
        return None, True, "제조일이라 소비기한을 비움"
    now = (today or datetime.now(_KST).date()).isoformat()
    if kind != "expiry" and not says_expiry and value <= now:
        # 표시 없이 날짜만 찍힌 포장지가 많다. 오늘보다 뒤면 제조일일 수 없으니 살리고 사람이 보게 한다
        return None, True, "소비기한인지 알 수 없는 지난 날짜라 비움"
    # 사람이 보는 경우: 소비기한이라는 말이 글자에 없다(VLM만 그렇게 봤다), 제조일이나 다른 날짜가 같이 찍혀 있다,
    # 이미 지난 날짜다(지난 재료를 새로 넣는 일은 드물고 연도를 잘못 읽었을 때가 많다),
    # 04.09.2022처럼 일과 월을 가릴 수 없다, 날짜 뒤에 숫자가 남았다
    unclear = all(len(each) > 1 for _, _, each in matched) or any(_LEFTOVER.match(text, end) for _, end, _ in matched)
    return value, not says_expiry or says_made or many or value < now or unclear, None
