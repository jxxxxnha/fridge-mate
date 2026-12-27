"""가린 영수증 글자에서 품목 줄, 숫자 칸, 할인 줄, 머리 칸을 규칙으로 찾는다 (#252, #282).

입력은 OCR(app/ocr.py)이 만든 글자다. 영수증 한 줄이 글자 한 줄이고, 같은 줄의 칸은 빈칸 두 개로 나뉜다.
다루는 모양은 세 가지다.

1. 한 줄: "01 깐마늘 200g  3,500  2  7,000"
2. 두 줄: "001 깐마늘 200g" 다음 줄에 "8801234567890  3,500  2  7,000"
3. 한 줄 + 번호 줄: "초코쿠키(83g  1,000  2  2,000" 다음 줄에 "[123456789]"

OCR이 자주 틀리는 것(쉼표를 점으로 읽음, 숫자 가운데 빈칸, 단가와 수량이 붙음, 숫자 칸이 빠짐)은
"단가 x 수량 = 금액"으로 검산해서 바로잡는다.
"""

import re
from collections import Counter
from dataclasses import dataclass, field
from datetime import date

from app.receipt_rules.words import STOP_NEAR

# ---------------------------------------------------------------- 숫자 칸

# 쉼표가 있는 금액. OCR이 쉼표를 점으로 읽거나 뒤에 빈칸을 넣는다 ("7, 340", "31.170")
_MONEY = r"\d{1,3}(?:[,.]\d{3})+"
_NUM_TOKEN = re.compile(r"^[^\w가-힣]*\d[\d,.]*(?:[^\d가-힣]{0,2})$")
# "500g", "355ml"는 숫자 칸이 아니라 이름의 용량이다
_UNIT_TOKEN = re.compile(r"\d(?:k?g|m?l|cm|mm|p|t)$", re.I)
_HANGUL = re.compile(r"[가-힣]")
# 이름 뒤에 금액이 붙어 읽힌 칸 ("방향제3,000")
_GLUED = re.compile(r"^(.*[^\d,.\s])(" + _MONEY + r")([*#A-Za-z]{0,2})$")
_CODE = re.compile(r"^\d{6,14}$")
_MAX_QTY = 100


def fix_spaces(line: str) -> str:
    """숫자 가운데 끼어든 빈칸을 없앤다. "7, 340" → "7,340", "7 ,340" → "7,340"."""
    line = re.sub(r"(?<=\d)\s*[,.]?\s*,\s*,?\s*(?=\d{3}(?!\d))", ",", line)
    return re.sub(r"(?<=\d)\.\s(?=\d{3}(?!\d))", ".", line)


@dataclass
class Numbers:
    unit_price: int | None = None
    qty: float | None = None
    amount: int | None = None
    # 단가 x 수량 = 금액이 맞거나, 단가와 금액이 같아 수량을 1로 본 것
    checked: bool = False
    negative: bool = False


_PIECE = re.compile(_MONEY + r"|\d{1,3},\d{1,2}(?!\d)|\d+\.\d+|\d+")
_CUT = re.compile(r"\d{1,3},\d{1,2}")


def _to_values(tokens: list[str]) -> list[tuple[float, str]]:
    """숫자 칸 글자를 (값, 원문)으로 나눈다. "5,0001"처럼 단가와 수량이 붙은 것도 나눈다."""
    values = []
    for token in tokens:
        for piece in _PIECE.findall(token.replace("O", "0")):
            digits = re.sub(r"[,.]", "", piece)
            if len(digits) <= 9:
                values.append((float(int(digits)), piece))
    return values


def _split_glued(piece: str, amount: float) -> tuple[float, float] | None:
    """쉼표 없이 붙은 "6001"을 600과 1로 나눈다. 곱이 금액과 같을 때만."""
    if not piece.isdigit():
        return None
    for cut in range(1, len(piece)):
        price, qty = int(piece[:cut]), int(piece[cut:])
        if piece[cut] != "0" and 0 < qty <= _MAX_QTY and price * qty == amount and price >= 10:
            return price, qty
    return None


def read_numbers(tokens: list[str]) -> Numbers:
    """숫자 칸들에서 단가, 수량, 금액을 고른다. 칸이 빠졌으면 검산으로 채우고, 못 채우면 None으로 둔다."""
    if tokens:
        # 금액 뒤의 *나 #을 숫자로 읽은 것 ("7,300#" → "7,3001"). 떼어 낸 쪽이 검산에 맞으면 그쪽을 쓴다
        cut = re.sub(rf"({_MONEY})\d{{1,2}}(?=\D*$)", r"\1", tokens[-1])
        if cut != tokens[-1]:
            fixed = _read_numbers([*tokens[:-1], cut])
            return fixed if fixed.checked or len(tokens) > 1 else _read_numbers(tokens)
    return _read_numbers(tokens)


def _read_numbers(tokens: list[str]) -> Numbers:
    values = _to_values(tokens)
    last_token = next((token for token in reversed(tokens) if re.search(r"\d", token)), "")
    result = Numbers(negative=bool(re.search(r"^\W*[-–—−~]\W*\d|\d-[A-Z]?$", last_token)))
    if not values:
        return result
    if len(values) > 1 and values[-1][0] < 10 and re.search(r"[A-Za-z]{2}", last_token):
        # 금액 칸이 깨져 앞 숫자만 남은 것 ("7,340  1  7,yol")
        price = next((v for v, piece in reversed(values[:-1]) if re.fullmatch(_MONEY, piece)), None)
        return Numbers(int(price) if price else None, None, None, False, result.negative)
    amount, last = values[-1]
    before = values[:-1]

    # 세 칸이 다 맞는 짝. 바코드 끝자리 같은 잡음이 앞에 붙어도 뒤쪽 짝부터 찾는다
    for i in range(len(before) - 1, -1, -1):
        for j in range(len(before) - 1, -1, -1):
            price, qty = before[i][0], before[j][0]
            if i != j and price >= 10 and 0 < qty <= _MAX_QTY and price * qty == amount:
                return Numbers(int(price), qty, int(amount), True, result.negative)
    for _, piece in reversed(before):
        pair = _split_glued(piece, amount)
        if pair:
            return Numbers(int(pair[0]), pair[1], int(amount), True, result.negative)
    # 소수 수량 (주유 12.400 L, 고기 0.750 kg)
    for price, _ in before:
        for _, piece in before:
            if re.fullmatch(r"\d{1,3}\.\d{1,3}", piece) and price >= 10:
                qty = float(piece)
                if qty > 0 and abs(price * qty - amount) <= max(10, amount * 0.005) and amount >= 100:
                    return Numbers(int(price), qty, int(amount), qty != int(qty), result.negative)

    prices = [v for v, piece in before if v >= 10 and (len(piece) > 2 or v >= 100)]
    # 금액의 앞이나 끝이 잘린 줄 ("7,340  1  7,34", "870  1  70"). 단가 x 수량의 일부면 곱을 쓴다
    if len(before) >= 2 and before[-1][0] <= _MAX_QTY and prices:
        product = prices[-1] * before[-1][0]
        cut, whole = re.sub(r"[,.]", "", last), str(int(product))
        if product > amount and len(cut) >= 2 and not re.fullmatch(_MONEY, last) and (whole.startswith(cut) or whole.endswith(cut)):
            return Numbers(int(prices[-1]), before[-1][0], int(product), True, result.negative)
    if _CUT.fullmatch(last):
        # 값은 원 단위 0으로 끝나니 잘린 자리를 0으로 채운다 ("9,00" → 9,000). 확인 필요로 남는다
        amount *= 10 ** (3 - len(last.split(",")[1]))
    if len(before) >= 2 and before[-1][0] <= _MAX_QTY and prices:
        # 금액 끝자리만 다르게 읽은 것 ("7,340  1  7,341")
        product = prices[-1] * before[-1][0]
        if product % 10 == 0 and 0 < abs(product - amount) < 10:
            return Numbers(int(prices[-1]), before[-1][0], int(product), True, result.negative)
    if last.isdigit() and 0 < amount <= 30 and prices and re.fullmatch(_MONEY + r"|\d{2,3}", before[-1][1]):
        # 금액 칸이 통째로 빠지고 단가와 수량만 있는 것 ("7,300  2")
        return Numbers(int(before[-1][0]), amount, int(before[-1][0] * amount), False, result.negative)
    for price in reversed(prices):
        if price == amount:
            return Numbers(int(price), 1, int(amount), True, result.negative)
    # 단가 앞에 잡음 숫자가 붙은 것 ("87,340  7,340")
    for price in reversed(prices):
        if amount >= 100 and price > amount and str(int(price)).endswith(str(int(amount))):
            return Numbers(int(amount), 1, int(amount), True, result.negative)
    for price in reversed(prices):
        if price < amount and amount % price == 0 and amount // price <= _MAX_QTY:
            return Numbers(int(price), amount // price, int(amount), True, result.negative)
    if before and 0 < before[-1][0] <= 30 and "," not in before[-1][1] and "." not in before[-1][1]:
        # 수량과 금액만 있는 영수증(음식점)
        price = int(prices[-1]) if prices else None
        return Numbers(price, before[-1][0], int(amount), False, result.negative)
    return Numbers(int(prices[-1]) if prices else None, None, int(amount), False, result.negative)


def split_tail(line: str) -> tuple[str, list[str]]:
    """줄을 (이름, 뒤쪽 숫자 칸들)로 나눈다. 숫자 칸이 없으면 목록이 비어 있다."""
    line = fix_spaces(line).rstrip()
    tokens = [(m.group(), m.start()) for m in re.finditer(r"\S+", line)]
    cut = len(tokens)
    glued: list[str] = []
    end = len(line)
    for index in range(len(tokens) - 1, -1, -1):
        token, start = tokens[index]
        is_num = bool(_NUM_TOKEN.match(token)) and not _UNIT_TOKEN.search(token)
        # 수량 칸이 깨져 기호로 읽힌 것 ("7,300  y  7,300")
        is_noise = not re.search(r"\d", token) and len(token) <= 3 and not _HANGUL.search(token) and index > 0
        if is_num or is_noise:
            cut, end = index, start
            continue
        match = _GLUED.match(token)
        if match:
            glued, end = [match.group(2)], start + len(match.group(1))
        break
    tail = tokens[cut:]
    if not glued:
        # 이름 끝의 숫자나 기호("물티슈 90  7,300", "치킨 2 kg")를 이름에 돌려준다.
        # 칸은 빈칸 두 개로 나뉘니, 빈칸 하나 뒤의 쉼표 없는 숫자는 이름의 일부로 본다
        while tail:
            token, start = tail[0]
            single = start > 0 and line[max(0, start - 2) : start].count(" ") < 2
            if not _NUM_TOKEN.match(token) or (single and cut > 0 and not re.search(_MONEY, token)):
                end = start + len(token)
                tail = tail[1:]
            else:
                break
    numbers = glued + [token for token, _ in tail]
    if not re.search(r"\d", "".join(numbers)):
        return line.strip(), []
    return line[:end].strip(), numbers


# ---------------------------------------------------------------- 줄 종류

# 머리줄에 나오는 말. 두 가지 이상 있으면 머리줄로 본다 (OCR이 한두 개는 깨뜨린다)
_HEADER_WORDS = (
    re.compile(r"[상싱]?[품픔]?목?명|메.명|메뉴|^상품|품업"),
    re.compile(r"[단딘딸다]\s?[가기]"),
    re.compile(r"수[량랑림]|ㅋ량"),
    re.compile(r"[금급그]급?[액의맥역]|금액|가격"),
)
_BRACKET_CODE = re.compile(r"^[\[\(]\s?(\d{4,12})\s?(?:[\]\)]|$|\s)|^(\d{4,12})\s?\]")
_POS_LINE = re.compile(r"\[?\s?P[O0UQ]S\s?\d{6}|P[O0U]S.*20\d{2}[-./]", re.I)
_MASKED = re.compile(r"\[(?:카드번호|전화번호|회원번호|회원이름|주소|이름|계좌번호)\]")
_LINE_NO = re.compile(r"^\s*[\"“]?\(?\d{2,3}(?=[\s*.)]|[^\d\s,.\-])")
# "에누리"와 "할인"은 OCR이 자주 깨뜨린다 (에두리, 예누리, 알인, 말인)
_DISCOUNT = re.compile(
    r"^\W*(?:[에예][누두무]리|에누라|누리\(|[할알말]인|쿠폰|쿠돈|행사|특매|(?:카드|즉시|상품|회원|멤버십|쿠폰|행사)[할알말]인|자사쿠폰|증정)"
    r"|(?:[할알말]인|[에예][누두]리|쿠폰|\d{1,2}%)\W*$"
)
# 품목이 끝났다는 줄. 글자 사이 빈칸은 없애고 본다
_STOP = re.compile(
    r"^\W*(?:Sub|sub|SUB)?\W*(?:소계|합계|총합계|총액|총금액|총구매|총수량|총품목|총상품|총배|총주문|총결제|판매합계|과세|비과세|면세|관세합|관세물"
    r"|부가세|부가가치세|공급가|공급대가|세액|결제|주문금액|주문합계|배달비|배달료|배달팁|할인금액|할인합계|할인총액|총할인"
    r"|받을금액|받을돈|받은금액|받은돈|거스름|내실|내신|청구|신용카드|체크카드|현금(?:카드|지불|결제|영수|IC|\W|\d|$)|카드(?:결제|승인|지불|번호|매출)"
    r"|신용승인|포인트|적립|보유|승인(?:번호|금액|일시)|거래(?:번호|NO|N0)|물품가액|봉사료|상품은부가|표시상품|표시는|계산대|원산지|주문번호|주문일"
    r"|상품수|계좌이체|.?결제금액|주문.액|[할알말]인[금급].|[할알말]?인[금급][액의핵]|구매금액|(?:Tax|tax|TOTAL|Total|Received|Change)\b|taxable)"
    r"|면세품목|부가세면|세품목|표시상품|표[시지][상장]품|품목입니"
)
# 이름표가 한 글자만 남은 합계·세금 줄
_STOP_ONE = frozenset((*"시세가면계상수과합액뿌", "세를", "세볼", "세불", "세쌤", "과세", "면세"))
_KEY_NOISE = re.compile(r"[^가-힣]")
_SEPARATOR = re.compile(r"^[\W_]*$")


def squeeze(line: str) -> str:
    return re.sub(r"\s+", "", line)


def is_header(line: str) -> bool:
    text = squeeze(line)
    if len(re.sub(r"\D", "", text)) > 2 or len(text) > 30:
        return False
    return sum(bool(pattern.search(text)) for pattern in _HEADER_WORDS) >= 2


def is_stop(line: str) -> bool:
    text = squeeze(line)
    if _STOP.search(text):
        return True
    # "압  계:", "할  계"처럼 합계 이름표가 한 글자 깨진 것
    key = _KEY_NOISE.sub("", split_tail(line)[0])
    if key in _STOP_ONE and not re.search(r"[A-Za-z]{2}", line) or re.fullmatch(r".{0,2}계", key) or (len(key) >= 3 and key in STOP_NEAR):
        return not _LINE_NO.match(line.strip())
    if 3 <= len(key) <= 6:
        return any(
            len(word) == len(key) and sum(a != b for a, b in zip(word, key)) == 1 for word in STOP_NEAR
        ) and not _LINE_NO.match(line.strip())
    return False


# ---------------------------------------------------------------- 품목


@dataclass
class Line:
    """품목 하나. name은 줄 번호와 면세 표시를 뺀 원문이다."""

    name: str
    numbers: Numbers = field(default_factory=Numbers)
    code: str = ""
    discount: int = 0
    # 줄 번호 뒤에 붙은 * 나 금액 뒤의 #. 농산물 같은 면세품이라는 표시다
    tax_free: bool = False


@dataclass
class Receipt:
    store: str | None = None
    date: str | None = None
    total: int | None = None
    items: list[Line] = field(default_factory=list)
    # 음식점, 배달 주문서. 품목이 재료가 아니라 메뉴다
    is_menu: bool = False


def clean_name(text: str) -> tuple[str, bool]:
    """앞의 줄 번호와 면세 표시를 뺀다. (이름, 면세 표시가 있었는지)"""
    name = text.strip()
    match = re.match(r"^\(?(\d{2,3})(?:\s*([*#])\s*|\s+[)를]?\s*|(?=[^\d\s.,%]))", name)
    if match and re.search(r"[가-힣A-Za-z]", name[match.end() :]) and not re.match(
        r"\s?(?:%|(?:매입|매|구|입|개|봉|팩)(?![가-힣])|g\b|ml\b)", name[match.end() :]
    ):
        # "001식품" "01*해동새우" "002 대파". "00107햇살맥주"은 아래에서 다룬다
        name = name[match.end() :]
        return _strip_marks(name, bool(match.group(2)))
    match = re.match(r"^0\d{2}(?=\d+[가-힣])|^\(?\d\s{2,}(?=[가-힣])", name)
    if match:
        name = name[match.end() :]
    return _strip_marks(name, False)


def _strip_marks(name: str, tax_free: bool) -> tuple[str, bool]:
    match = re.match(r"^[*#※]+\s*", name)
    if match:
        tax_free, name = True, name[match.end() :]
    return name.strip(" \t:;·,"), tax_free


def _code_numbers(line: str) -> tuple[str, list[str]] | None:
    """바코드나 상품 번호로 시작하는 숫자 줄이면 (번호, 나머지 칸들)."""
    tokens = fix_spaces(line).split()
    if not tokens or _HANGUL.search(line):
        return None
    for index, token in enumerate(tokens[:3]):
        digits = re.sub(r"[^\d]", "", token.replace("O", "0"))
        if token.startswith("["):
            return None
        if _CODE.match(digits) and len(digits) >= len(token) - 4 and "," not in token and "." not in token:
            return digits, tokens[index + 1 :]
        if len(token) > 3:
            break
    if re.fullmatch(r"\d{4}", tokens[0]) and len(tokens) >= 3:
        # 주유소의 짧은 상품 번호 ("1009  1,500  12.400  18,600")
        return tokens[0], tokens[1:]
    return None


def _only_numbers(line: str) -> list[str]:
    """이름 없이 숫자 칸만 있는 줄이면 그 칸들."""
    if re.search(r"[가-힣]|[A-Za-z]{3}|\[", line):
        return []
    tokens = fix_spaces(line).split()
    return tokens if any(re.search(_MONEY, token) for token in tokens) else []


def _discount_amount(line: str) -> int | None:
    """할인 줄의 금액. 10자리가 넘는 쿠폰 번호는 금액이 아니다."""
    text = re.sub(r"\d{8,}", " ", fix_spaces(line))
    values = [int(re.sub(r"[,.]", "", v)) for v in re.findall(_MONEY, text)]
    if not values:
        values = [int(v) for v in re.findall(r"[-–—−]\s*(\d{2,6})(?!\d)", text)]
    return values[-1] if values else None


def _is_discount(line: str) -> bool:
    if _LINE_NO.match(line.strip()) and not re.match(r"^\W*\d{1,2}%", line.strip()):
        return False
    name, tokens = split_tail(line)
    text = squeeze(re.sub(r"\d{8,}", "", name))
    if not text:
        return False
    if _DISCOUNT.search(text):
        # "행사바나나 7,300  1  7,300"은 품목이다. 할인 줄에는 단가와 수량이 없다
        return not (re.match(r"^\W*행사\W*[가-힣]", text) and read_numbers(tokens).checked)
    return False


@dataclass
class Region:
    start: int = 0
    # 머리줄("상품명 단가 수량 금액")을 찾았는지
    has_header: bool = False
    # 음식점, 배달 주문서인지
    is_menu: bool = False
    # 머리줄에 금액 칸이 없는 주문서인지 ("상품명  수량")
    qty_only: bool = False


def _region(lines: list[str]) -> Region:
    """품목이 시작하는 곳을 찾는다."""
    for index, line in enumerate(lines):
        if is_header(line):
            text = squeeze(line)
            while index + 1 < len(lines) and is_header(lines[index + 1]):
                index += 1
                text += squeeze(lines[index])
            qty_only = not _HEADER_WORDS[1].search(text) and not _HEADER_WORDS[3].search(text)
            return Region(index + 1, True, bool(re.search(r"메.명|메뉴", text)), qty_only)
    for index, line in enumerate(lines):
        # 머리줄이 없는 가게(다이소)는 계산대 번호 줄 다음부터 품목이다
        if _POS_LINE.search(line):
            return Region(index + 1)
    for index, line in enumerate(lines):
        if re.fullmatch(r"판매|주문내역|구매내역", squeeze(line)):
            return Region(index + 1)
    return Region()


def _has_digits(tokens: list[str]) -> bool:
    return any(re.search(r"\d", token) for token in tokens)


def find_items(lines: list[str]) -> tuple[list[Line], bool]:
    """품목 줄을 찾는다. (품목들, 메뉴판 영수증인지)"""
    region = _region(lines)
    body = [line for line in lines[region.start :] if not _SEPARATOR.match(line)]
    two_line = any((code := _code_numbers(line)) and _has_digits(code[1]) for line in body)
    # 번호와 숫자 칸이 먼저 나오고 이름이 다음 줄에 오는 가게
    code_first = bool(body) and region.has_header and _code_numbers(body[0]) is not None

    items: list[Line] = []
    pending: str | None = None
    # 비뚤게 찍혀 다음 품목의 숫자가 한 줄 위(번호 줄)로 올라간 것
    carried: tuple[Numbers, str] | None = None
    coupon = False

    def add(raw: str, numbers: Numbers, code: str = "", marks: str = "") -> None:
        name, tax_free = clean_name(raw)
        items.append(Line(name, numbers, code, 0, tax_free or "#" in marks))

    def flush() -> None:
        # 숫자 줄을 못 읽은 품목. 줄 번호가 있으면 품목이 분명하니 값 없이 남긴다
        nonlocal pending
        if pending is not None and (region.qty_only or (two_line and _LINE_NO.match(pending))):
            add(pending, Numbers())
        pending = None

    def discount(amount: int | None) -> None:
        if amount and items:
            items[-1].discount += amount

    for index, line in enumerate(body):
        if is_header(line):
            continue
        name, tokens = split_tail(line)
        following = body[index + 1] if index + 1 < len(body) else ""
        next_code = _code_numbers(following)
        next_has_numbers = bool(next_code) and _has_digits(next_code[1])

        code = _code_numbers(line)
        if code:
            digits, rest = code
            numbers = read_numbers(rest)
            if code_first:
                carried = (numbers, digits)
            elif pending is not None:
                if coupon or (_is_discount(pending) and numbers.negative):
                    discount(numbers.amount)
                    pending = None
                elif _has_digits(rest) or not _only_numbers(following):
                    add(pending, numbers, digits, "".join(rest))
                    pending = None
            elif numbers.negative:
                discount(numbers.amount)
            elif items and not items[-1].code:
                items[-1].code = digits
            coupon = False
            continue

        bracket = _BRACKET_CODE.match(line.strip())
        if bracket:
            digits = bracket.group(1) or bracket.group(2)
            if pending is not None:
                add(pending, Numbers(), digits)
                pending = None
            elif items and not items[-1].code:
                items[-1].code = digits
            rest = fix_spaces(line.strip()[bracket.end() :]).split()
            carried = (read_numbers(rest), "") if any(re.search(_MONEY, token) for token in rest) else None
            continue

        numbers_only = _only_numbers(line)
        if numbers_only:
            numbers = read_numbers(numbers_only)
            if pending is not None:
                add(pending, numbers, "", line)
                pending = None
            elif numbers.negative:
                discount(numbers.amount)
            elif not region.has_header:
                carried = (numbers, "")
            elif numbers.checked and items:
                # 이름을 통째로 못 읽은 품목. 아래 할인 줄이 윗품목에 붙지 않게 자리만 잡아 둔다
                items.append(Line("", numbers))
            continue

        numbered = bool(_LINE_NO.match(line.strip()))
        if _is_discount(line) and not is_stop(line) and not next_has_numbers:
            flush()
            discount(_discount_amount(line))
            continue
        if re.match(r"^\W*자사\s?쿠폰", line):
            coupon = True
            continue

        numbers = read_numbers(tokens)
        bracket_next = bool(_BRACKET_CODE.match(following.strip()))
        stop = is_stop(line)
        if not stop and len(items) >= 2 and not numbered and not two_line and not numbers.checked and not bracket_next:
            # 이름표가 깨졌지만 앞 품목을 모두 더한 값과 같으면 합계 줄이다
            subtotal = sum(item.numbers.amount or 0 for item in items)
            stop = numbers.amount in (subtotal, subtotal - sum(item.discount for item in items))
        if stop and not bracket_next and not (next_has_numbers and numbered):
            if items or pending is not None or region.has_header:
                break
            continue
        if (_MASKED.search(line) and not numbered) or re.search(r"배달\s?[비료팁]|^\W*알.{0,2}\s*구\s*매", line):
            continue
        if numbers.negative and not numbered and not next_has_numbers and items and numbers.amount:
            # 할인이라는 말은 없지만 뺀 금액이 적힌 줄 ("행사상품  -7,300")
            flush()
            discount(numbers.amount)
            continue

        if next_has_numbers and not code_first:
            # 아랫줄에 숫자 칸이 있으면 이 줄의 끝 숫자는 이름의 일부다 ("콩기름1.8", "비스킷 43 9")
            flush()
            pending = line.strip()
            continue
        if carried and (numbers.amount is None or code_first):
            if re.search(r"[가-힣A-Za-z]", line):
                add(line, carried[0], carried[1])
                carried = None
            continue
        if code_first:
            continue
        if re.match(r"^\W*[-ㄴLㄷ└√]\W*[가-힣(]", line) and not numbers.amount and not _only_numbers(following):
            # 메뉴 아래의 선택 사항 ("-치즈추가  0  0")
            continue
        if region.qty_only and tokens:
            flush()
            add(name, Numbers(None, numbers.amount, None))
            continue
        letters = re.sub(r"\([^)]*\)?", "", name)
        if numbers.amount is not None and re.search(r"[가-힣A-Za-z]", letters):
            if not region.has_header and not (numbers.checked or bracket_next or items):
                continue
            flush()
            carried = None
            add(name, numbers, "", "".join(tokens))
            continue
        if re.search(r"[가-힣A-Za-z]", letters):
            flush()
            pending = line.strip()
    flush()
    return items, region.is_menu


# ---------------------------------------------------------------- 날짜

_DATE = re.compile(
    r"(?<![\d-])(?P<y>20\d{2}|\d{2})\s?(?:[-./:]|년)\s?(?P<m>\d{1,2})\s?(?:[-./:]|월)\s?(?P<d>[0-3]?\d)(?!\d{2}-)"
)
_DATE_JOINED = re.compile(r"(?<!\d)(?P<y>20\d{2}|\d{2})-?(?P<m>[01]\d)-?(?P<d>[0-3]\d)(?!\d{1,3}(?:\D|$))")
_DATE_LABEL = re.compile(r"판매일|판매|거래일|거래|구매|매출일|주문일|일자|일시|영업일|정상|P[O0]S|인쇄|날짜", re.I)
_NOT_PURCHASE = re.compile(r"이내|까지|기한|기간|유효|행사|만기|교환|환불|쿠폰")


def _find_date(line: str) -> str | None:
    for pattern in (_DATE, _DATE_JOINED):
        if pattern is _DATE_JOINED and not _DATE_LABEL.search(squeeze(line)):
            continue
        for match in pattern.finditer(line):
            year = int(match["y"])
            year += 2000 if year < 100 else 0
            if not 2015 <= year <= 2035:
                continue
            try:
                return date(year, int(match["m"]), int(match["d"])).isoformat()
            except ValueError:
                continue
    return None


def find_date(lines: list[str]) -> str | None:
    """산 날짜. 판매일 같은 이름표가 있는 줄을 먼저 보고, 없으면 가장 많이 나온 날짜를 쓴다."""
    labelled, others = [], []
    for line in lines:
        text = squeeze(line)
        if _NOT_PURCHASE.search(text):
            continue
        found = _find_date(line)
        if found:
            (labelled if _DATE_LABEL.search(text) else others).append(found)
    for group in (labelled, others):
        if group:
            counts = Counter(group)
            return max(group, key=lambda day: (counts[day], -group.index(day)))
    return None


# ---------------------------------------------------------------- 총액

_PAID = re.compile(r"^\W*(?:결제대상금액|총결제금액|결제금액|받을금액|청구금액|청구액|계좌이체)")
_SUM = re.compile(r"^\W*(?:총합계|판매합계|합계금액|합계|총주문금액|주문합계|총액|총금액|총구매액)|^\W*.?계\W*[\d.,]+$")
_CARD = re.compile(r"신용카드지|카드지불|현금지불|승인금액|일시불|일시[/물볼]|카드결제|카드매출|신용카드\W*\d|체크카드\W*\d|카드\W*\d|현금\W*\d|금액\W*[\d,.]+원?$")


def _line_amounts(line: str) -> list[int]:
    text = re.sub(r"\[[가-힣]+\]", " ", fix_spaces(line))
    found = re.findall(r"(?<![\d.,-])" + _MONEY + r"(?![\d,.])", text)
    if not found:
        # 봉투 한 장처럼 천 원이 안 되는 금액
        found = re.findall(r"\s([1-9]\d0)(?:원)?\s*$", text)
    return [int(re.sub(r"[,.]", "", v)) for v in found]


def find_total(lines: list[str], items: list[Line]) -> int | None:
    """실제로 낸 돈. 결제 금액 > 합계 > 카드 승인 금액 순서로 보고, 품목 합과 같은 값이 있으면 그것을 고른다."""
    paid, sums, cards = [], [], []
    for index, line in enumerate(lines):
        text = squeeze(line)
        if re.search(r"가맹점|번호:?\d|사용:|이상", text) and "승인금액" not in text and "합계" not in text:
            continue
        group = paid if _PAID.search(text) else sums if _SUM.search(text) else cards if _CARD.search(text) else None
        if group is None:
            continue
        amounts = _line_amounts(line)
        if not amounts and group is not cards and index + 1 < len(lines) and _only_numbers(lines[index + 1]):
            # 이름표와 금액이 두 줄로 나뉜 것
            amounts = _line_amounts(lines[index + 1])
        if amounts:
            # "총합계 17,300 할인 0"은 앞 숫자, 나머지는 줄에 하나뿐이다
            group.append(amounts[0])
    expected = sum((item.numbers.amount or 0) - item.discount for item in items)
    if paid:
        return paid[0] if len(set(paid)) == 1 or expected not in paid else expected
    known = sums + cards
    if expected and expected in known:
        return expected
    if sums:
        # 합계가 깨졌는데 카드 쪽 금액 두 개가 서로 같으면 그쪽을 믿는다
        common = Counter(cards).most_common(1)
        if common and common[0][1] >= 2 and common[0][0] not in sums:
            return common[0][0]
        return sums[0]
    return Counter(cards).most_common(1)[0][0] if cards else None


# ---------------------------------------------------------------- 가게 이름

_STORE_LABEL = re.compile(r"(?:^|\W)(?:상\s*호|가\s*맹\s*점\s*명|매\s*장\s*명|주?\s*문\s*매\s*장|점\s*명)\s*[:\]]\s*(.+)")
_STORE_WORD = re.compile(r"마트|마켓|슈퍼|수퍼|상회|상점|식품|유통|농협|하나로|백화점|편의점|매점|정육|주유소|에너지|베이커리|카페|다이소|아성|홈플|이마트|코스트코|식당|김밥|국수|점$|점\s?\(")
_NOT_STORE = re.compile(
    r"사업자|대\s?표|주\s?소|전\s?화|TEL|영수|교환|환불|고객|감사|인증|국민.{0,2}[게계]|멤버십|거래일|판매원|신용|매출|결제|주문|번호|포장|체크|소비자|품질|요청|배달|무\s*인|https?|www|\d{3}-\d{2}-\d{5}",
    re.I,
)


# 전국 체인 이름을 한 글자 틀리게 읽은 것
_CHAINS = (
    (re.compile(r"홈플[^러\s]스"), "홈플러스"), (re.compile(r"이마[드토]"), "이마트"),
    (re.compile(r"[아앙]성다이[^소\s_]"), "아성다이소"), (re.compile(r"앙성다이소"), "아성다이소"),
)


def _clean_store(text: str) -> str | None:
    for pattern, right in _CHAINS:
        text = pattern.sub(right, text)
    text = re.sub(r"\[(?:카드번호|전화번호|회원번호|회원이름|주소|이름|계좌번호)\].*$", "", text)
    text = re.sub(r"\s{2,}(?:대\s*표|전\s*화|사\s*업).*$", "", text)
    text = re.sub(r"\s(?:대\s*표|전\s*화|TEL)\W*.*$", "", text, flags=re.I)
    text = re.sub(r"^.{0,3}[호명장]\s*:\s*", "", text)
    text = re.sub(r"^\W*(?:[(\[]?\s?[주유]\s?[)\]]|㈜)\s*", "", text)
    text = re.sub(r"\d{3}-\d{2}-\d{5}.*$|\s*\(?0\d{1,2}[-)]?\d{3}.*$", "", text)
    # 로고를 영문으로 읽은 조각 ("enart  이마트 햇살점")
    text = re.sub(r"^[A-Za-z]{2,8}\s+(?=[가-힣])", "", text)
    if re.search(r"[(\[].*[)\]]", text):
        # 여는 괄호와 닫는 괄호를 다르게 읽은 것 ("행복[24)마트")
        text = text.replace("[", "(").replace("]", ")")
        text = re.sub(r"\(+", "(", text)
    text = re.sub(r"[_]+", " ", text)
    text = re.sub(r"\s{2,}", " ", text).strip(" .:;-·*\"'“”‘’,{}")
    return text or None


def find_store(lines: list[str], items_start: int) -> str | None:
    """가게 이름. 이름표("상호:")가 있으면 그 값, 없으면 위쪽에서 가게 이름처럼 생긴 첫 줄."""
    lines = [re.sub(_MASKED.pattern + r".*$", "", line) for line in lines]
    top = [line for line in lines[: max(items_start, 1)] if line.strip()]
    if any(re.search(r"coupang|쿠팡|배달|요기요|BAEMIN", line, re.I) for line in top):
        # 배달 주문서는 맨 위에 배달 앱 이름과 주문 번호가 있다. 가게는 이름표가 있을 때만 적는다
        top = []
    for line in top:
        if _NOT_STORE.search(line) and not _STORE_LABEL.search(line):
            # 가게 이름과 전화번호가 한 줄에 있는 것은 이름만 떼어 본다
            head = re.split(r"\s{2,}|\[|\d{3}-\d{2}-\d{5}", line)[0]
            if _NOT_STORE.search(line.replace(head, "", 1)) and not _NOT_STORE.search(head) and _STORE_WORD.search(head):
                return _clean_store(head)
            continue
        if _STORE_LABEL.search(line):
            continue
        if _STORE_WORD.search(squeeze(line)) and len(squeeze(line)) <= 40:
            return _clean_store(line)
    for line in lines:
        match = _STORE_LABEL.search(line)
        if match and _HANGUL.search(match.group(1)):
            return _clean_store(match.group(1))
    for line in top[:4]:
        if not _NOT_STORE.search(line) and len(re.findall(r"[가-힣A-Za-z]", line)) >= 2 and "[" not in line:
            return _clean_store(line)
    return None


def read_receipt(masked_text: str) -> Receipt:
    """가린 영수증 글자 한 장을 품목과 머리 칸으로 나눈다. 재료 이름은 붙이지 않는다 (names.py)."""
    lines = [line.rstrip() for line in masked_text.splitlines() if line.strip()]
    if not lines:
        return Receipt()
    items, is_menu = find_items(lines)
    return Receipt(
        store=find_store(lines, _region(lines).start),
        date=find_date(lines),
        total=find_total(lines, items),
        # 이름 없이 자리만 잡아 둔 것은 뺀다
        items=[item for item in items if re.search(r"[가-힣A-Za-z]", item.name)],
        is_menu=is_menu,
    )
