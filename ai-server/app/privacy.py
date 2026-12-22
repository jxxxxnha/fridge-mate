"""영수증 글자의 개인정보 가리기 (#78, #127).

PaddleOCR이 읽은 영수증 글자를 LLM에 보내기 전에 카드번호, 전화번호, 회원번호, 회원 이름, 주소를 가린다
(설계 문서 4장 개인정보와 사진 보관). 가린 자리에는 무엇을 가렸는지 남겨서,
LLM이 그 줄을 품목으로 착각하지 않게 한다.

품목 이름, 수량, 가격, 가게 이름, 구매일은 인식에 필요하니 건드리지 않는다.
그래서 숫자만 보고 가리지 않고, 모양이 분명하거나 같은 줄에 "카드번호", "TEL" 같은 말이 있을 때만 가린다.
예를 들어 바코드(13자리)나 사업자번호(123-45-67890), 승인번호는 그대로 둔다.

OCR(app/ocr.py)은 같은 줄의 칸을 빈칸 두 개로 잇는다. 번호 하나가 상자 여러 개로 나뉘면 번호 가운데에도
빈칸 두 개가 들어간다. 그래서 번호 안의 이음매는 빈칸 두 개까지 본다.

줄 단위로 보되, OCR에서 나뉜 주소와 회원 이름·번호, 이름표("카드번호")와 값이 따로 떨어진 줄은 이웃 줄도 확인한다.
"""

import re

CARD = "[카드번호]"
PHONE = "[전화번호]"
MEMBER = "[회원번호]"
MEMBER_NAME = "[회원이름]"
ADDRESS = "[주소]"

# 숫자 앞뒤에 다른 영문·숫자가 붙어 있으면 더 긴 번호(바코드 등)의 일부로 본다.
# 한글은 OCR이 빈칸을 빼먹고 붙여 읽을 때가 많아서("카드번호1234-…") 막지 않는다
_START = r"(?<![A-Za-z\d*＊∗])"
_END = r"(?![A-Za-z\d*＊∗])"
# 영수증에는 가운데 자리가 * 나 X로 가려져 나오는 번호가 많다
_D = r"[\d*＊∗xX×]"
# OCR은 -를 _로 읽기도 한다
_DASH = r"[-‐‑‒–—−_]"
_MASK = re.compile(r"[*＊∗]")
_CARD_MASK = re.compile(r"[*＊∗xX×]")
# 번호 안의 이음매. "1500 -500"(가격과 할인)을 번호로 보지 않게, 앞에만 빈칸이 있는 -는 넣지 않는다
_TIGHT_DASH = rf"(?:{_DASH}\s{{0,2}}|\s{{1,2}}{_DASH}\s{{1,2}})"

# 번호를 찾다가 만나면 건너뛸 것: 구매일, 사업자번호, 쉼표가 있는 금액
_DATE = r"(?:20)?\d{2}[-./](?:0?[1-9]|1[0-2])[-./](?:0?[1-9]|[12]\d|3[01])"
_TIME = r"\d{1,2}:\d{2}(?::\d{2})?"
# 날짜와 시각은 붙여 읽힐 때도 있다 (2026-12-1014:23)
_KEEP = rf"(?:{_DATE}(?:\s*{_TIME}|(?![-\d]))|\d{{3}}-\d{{2}}-\d{{5}}(?!\d)|\d{{1,3}}(?:,\d{{3}})+(?!\d))"


def _spaced(word: str) -> str:
    """글자 사이를 벌려 쓴 이름표도 찾는다 ("카 드 번 호", "전  화")."""
    return r"\s{0,2}".join(word)


# --- 회원번호 ------------------------------------------------------------------
# 이 말이 있는 줄의 긴 번호는 회원번호로 본다. 포인트 카드 번호도 카드 모양이라 카드번호보다 먼저 본다
_MEMBER_NUMBER_LABEL = (
    rf"(?:{_spaced('회원')}|{_spaced('고객')}|멤버[십쉽]|{_spaced('포인트')}|{_spaced('적립')})\s{{0,2}}(?:카드\s{{0,2}})?"
    rf"(?:{_spaced('번호')}|코드|ID|No\.?)"
)
_MEMBER_WORDS = (
    _MEMBER_NUMBER_LABEL
    + rf"|{_spaced('회원')}\s{{0,2}}(?:카드|[:：])|멤버[십쉽]|포인트\s{{0,2}}카드|적립\s{{0,2}}카드"
    r"|OK\s{0,2}캐[쉬시]백|L\.?\s{0,2}POINT|CJ\s{0,2}ONE|해피\s{0,2}포인트|신세계\s{0,2}포인트"
)
_MEMBER_KEYWORDS = re.compile(_MEMBER_WORDS, re.IGNORECASE)
_M = r"[A-Za-z\d*＊∗]"
# 글자·숫자·*가 이어진 덩어리. 사이에 -를 넣거나 빈칸으로 나눈 것도 하나로 본다 (9350  ****  ****  1234)
_MEMBER_TOKEN = re.compile(
    rf"(?P<keep>(?<!\d){_KEEP})"
    rf"|(?<!{_M}){_M}(?:{_M}|{_TIGHT_DASH}(?!{_KEEP})(?={_M})"
    rf"|(?<=[\d*＊∗]{{3}})\s{{1,2}}(?!{_KEEP})(?=[A-Za-z]?[\d*＊∗](?:{_M}|_){{2}}))*"
)
# 이름표 바로 뒤에 오는 번호는 짧아도 가린다 (동네 마트는 회원번호가 네다섯 자리이기도 하다)
_MEMBER_LABELED = re.compile(
    rf"({_MEMBER_NUMBER_LABEL}\s*[:：.]?\s*)(?!{_KEEP})(?=[A-Za-z]{{0,3}}[\d*＊∗]){_M}{{4,}}(?![-,.\d])",
    re.IGNORECASE,
)
_MEMBER_NUMBER_WORD = re.compile(rf"{_spaced('번호')}|카드|코드|ID|No", re.IGNORECASE)
_MEMBER_NAME_LABEL = re.compile(
    rf"((?:{_spaced('회원')}|{_spaced('고객')})\s*(?:이름|성명|명)(?:\s*[:：]\s*|\s+))[A-Za-z가-힣*＊∗]+"
)

# --- 카드번호 ------------------------------------------------------------------
_CARD_LABEL = _spaced("카드번호")
_CARD_KEYWORDS = re.compile(rf"{_spaced('카드')}|card", re.IGNORECASE)
# 4자리씩 - 로 나눈 번호 (1234-56**-****-7890), 아멕스 4-6-5
_CARD_DASHED = re.compile(
    _START
    + rf"(?:{_D}{{4}}(?:{_DASH}{_D}{{4}}){{2}}{_DASH}{_D}{{1,4}}|{_D}{{4}}{_DASH}{_D}{{6}}{_DASH}{_D}{{5}})"
    + _END
)
# OCR에서 가운데 별표나 구분자가 빠지거나 붙은 카드 번호. 앞 두 묶음은 남아 있다.
_OCR_CARD_NUMBER = rf"{_D}{{4}}{_DASH}{_D}{{4}}{_DASH}[\d*＊∗xX×~‐‑‒–—−_-]{{2,14}}"
_CARD_OCR_DASHED = re.compile(_START + _OCR_CARD_NUMBER + _END)
# 짧게 가린 카드번호 뒤에 괄호로 승인번호를 출력하는 영수증. 승인번호는 그대로 둔다.
_CARD_PREFIX_WITH_APPROVAL = re.compile(_START + r"\d{4}[*＊∗]{2,12}(?=\s*\(\d{6,10}\))")
# 일부 포인트 영수증은 회원 이름과 괄호 속 회원번호를 적립포인트 바로 위에 인쇄한다.
_MEMBER_POINT_LINE = re.compile(rf"^(\s*)([A-Za-z가-힣\d*＊∗]+)(\s*\()({_OCR_CARD_NUMBER})(\))")
# 빈칸으로 나눈 번호. 가격 칸과 헷갈릴 수 있어서 *가 있거나 카드라는 말이 있는 줄에서만 본다
_CARD_SPACED = re.compile(
    _START + rf"{_D}{{4}}(?:(?:{_TIGHT_DASH}|\s{{1,2}}){_D}{{4}}){{2}}(?:{_TIGHT_DASH}|\s{{1,2}}){_D}{{1,4}}" + _END
)
# 반으로 나뉜 번호 (12345678  12345678). 카드라는 말이 있는 줄에서만 본다
_CARD_HALVES = re.compile(_START + rf"{_D}{{6,8}}\s{{1,2}}{_D}{{8,10}}" + _END)
# 붙여 쓴 13~19자리. 바코드와 길이가 같아서 *가 있거나 카드라는 말이 있는 줄에서만 본다
_CARD_RUN = re.compile(_START + rf"{_D}{{13,19}}" + _END)
# 묶음 크기가 제각각이어도 *가 여러 개 섞인 긴 번호는 카드번호다 (123456  ******  7890, 1234-56**  -****-7890)
_CARD_STARRED = re.compile(
    rf"(?P<keep>(?<!\d){_KEEP})"
    rf"|{_START}{_D}(?:{_D}|\s{{0,2}}[-‐‑‒–—−_~=.·]\s{{0,2}}(?={_D})|\s{{1,2}}(?!{_KEEP})(?={_D}{{2}}))*{_END}"
)
# "카드번호" 바로 뒤에 오는 번호는 일부만 읽혔어도 가린다
_CARD_LABELED = re.compile(rf"({_CARD_LABEL}\s*[:：.]?\s*)(?!{_KEEP}){_D}(?:{_D}|{_DASH}){{5,}}")

# --- 전화번호 ------------------------------------------------------------------
_PHONE_KEYWORDS = re.compile(
    rf"TEL|T\s?\.|☎|{_spaced('전화')}|연락처|H\.?\s?P|휴대폰|핸드폰|FAX|F\s?\.|고객\s{{0,2}}센터|콜\s{{0,2}}센터|대표|문의",
    re.IGNORECASE,
)
# "TEL02-123-4567"처럼 이름표에 붙은 번호는 영문 뒤에 와도 전화번호다
_PHONE_START = rf"(?:{_START}|(?i:(?<=TEL)|(?<=FAX)|(?<=HP)|(?<=\bT)|(?<=\bF)))"
# 전화번호 안의 이음매. 첫 번째는 "01  -500"(줄 번호와 할인)과 헷갈리지 않게 좁게 본다
_PHONE_SEP = rf"(?:[-‐‑‒–—−.)]\s{{0,2}}|\s{{1,2}}{_DASH}\s{{1,2}})"
_PHONE_SEP_NEXT = r"\s{0,2}[-‐‑‒–—−.]\s{0,2}"
_PHONE_SEP_LOOSE = r"\s{0,2}[-‐‑‒–—−.)]?\s{0,2}"
# OCR은 맨 앞 0을 O로, 1을 I나 l로 읽기도 한다
_MOBILE_PREFIX = r"\(?[0Oo][1Il][016789]"
_AREA_PREFIX = r"\(?[0Oo](?:5\d{2}|\d{1,2})"
# 휴대폰은 모양이 분명해서 어느 줄에서나 가린다 (010-1234-5678, 010 12** 5678, (010)1234-5678).
# 구분자 없이 붙여 쓴 것은 상품 코드와 헷갈려서 지금 쓰는 010 + 8자리만 본다 (01012345678)
_MOBILE = re.compile(
    _PHONE_START
    + rf"(?:{_MOBILE_PREFIX}(?:{_PHONE_SEP}|\s){_D}{{3,4}}{_PHONE_SEP_LOOSE}{_D}{{4}}"
    rf"|010\s{{1,2}}{_D}{{4}}{_PHONE_SEP_LOOSE}{_D}{{4}}|010\d{{8}})"
    + _END
)
# 나라 번호를 붙인 번호 (+82-2-123-4567, +82 10-1234-5678)
_INTERNATIONAL = re.compile(
    _PHONE_START
    + rf"(?:\+\s?82|82(?={_DASH})){_PHONE_SEP_LOOSE}\(?0?\)?\d{{1,2}}{_PHONE_SEP_LOOSE}{_D}{{3,4}}{_PHONE_SEP_LOOSE}{_D}{{4}}"
    + _END
)
# 지역번호와 안심번호(0507-1234-5678). 빈칸으로 나눈 것은 가격 칸과 헷갈려서 전화라는 말이 있는 줄에서만 본다
# OCR이 여는 괄호를 놓치거나 전화번호 끝에 숫자를 하나 더 붙일 수 있다.
# 명확하게 구분된 전화번호라면 한글에 붙어 있어도 가리고, 사업자번호는 유지한다.
_AREA_STRICT = re.compile(
    _PHONE_START
    + rf"{_AREA_PREFIX}{_PHONE_SEP}{_D}{{3,4}}{_PHONE_SEP_NEXT}{_D}{{4,5}}(?:~\d{{1,4}})?(?![\d*＊∗])"
)
_AREA_LOOSE = re.compile(
    _PHONE_START + rf"{_AREA_PREFIX}{_PHONE_SEP_LOOSE}{_D}{{3,4}}{_PHONE_SEP_LOOSE}{_D}{{4}}" + _END
)
# 대표번호 (1588-1234 등)
_SERVICE_STRICT = re.compile(_PHONE_START + rf"1[5-9]\d{{2}}{_TIGHT_DASH}\d{{4}}" + _END)
_SERVICE_LOOSE = re.compile(_PHONE_START + rf"1[5-9]\d{{2}}{_PHONE_SEP_LOOSE}\d{{4}}" + _END)
# 지역번호가 빠진 번호 (TEL 123-4567). 이름표 바로 뒤에 올 때만 본다
_LOCAL_LABELED = re.compile(
    rf"((?:TEL|FAX|☎|\bT\s?\.|\bF\s?\.|{_spaced('전화')}(?:\s{{0,2}}{_spaced('번호')})?|연락처)[\s:：.)]*)"
    rf"{_D}{{3,4}}\s{{0,2}}{_DASH}\s{{0,2}}{_D}{{4}}" + _END,
    re.IGNORECASE,
)

# --- 주소 ----------------------------------------------------------------------
# 주소는 그 줄 끝까지 가린다. 상세 주소(층, 호, 괄호 속 동 이름)가 뒤에 이어지기 때문이다
_ADDRESS_WORD = rf"(?:{_spaced('주소')}|소재지|배송지|배달지)"
_ADDRESS_LABEL = re.compile(rf"({_ADDRESS_WORD}\s*[:：;]\s*)\S.*")
_ADDRESS_START = r"(?<![가-힣A-Za-z0-9])"
# 쌍점이 없는 이름표는 "맥주 소시지" 같은 품목과 헷갈리지 않게 낱말로 떨어져 있을 때만 본다
_ADDRESS_LABEL_NO_COLON = re.compile(
    _ADDRESS_START
    + rf"((?:(?:매장|고객|배송|배달|가맹점|점포|사업장|본사|회사|업체)\s?)?{_ADDRESS_WORD}\s+)(?<!소주 소 )\S.*"
)
_SIDO = (
    r"(?:서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주"
    r"|충청북|충청남|전라북|전라남|경상북|경상남)"
    r"(?:특별자치시|특별자치도|특별시|광역시|시|도)?"
)
# 시·도 + 시·군·구 + 도로명·동·읍·면·리 ("대구 1마리", "제주 감귤"은 시·군·구가 없어서 걸리지 않는다)
_ADDRESS_WITH_SIDO = re.compile(
    _ADDRESS_START + _SIDO + r"\s+(?:[가-힣]+(?:시|군|구)\s+)+[가-힣0-9]+(?:로|길|동|읍|면|리|가)(?![가-힣]).*"
)
# 세종처럼 시·군·구 없이 바로 도로명이 오는 주소
_ADDRESS_SIDO_ROAD = re.compile(_ADDRESS_START + _SIDO + r"\s+[가-힣0-9]+(?:로|길)\s*\d.*")
# 시·도 없이 구·군부터 쓴 주소. "대구"처럼 한 글자 + 구인 말은 지역 이름이라 두 글자 이상만 본다.
# "혼다시 우동 1"처럼 품목 이름과 수량이 걸리지 않게, 동·읍·면·리 뒤에는 번지처럼 보이는 숫자만 본다
_ADDRESS_NO_SIDO = re.compile(
    _ADDRESS_START
    + r"[가-힣]{2,}(?:구|군|시)\s+(?:[가-힣]+(?:구|군|시|읍|면)\s+)*"
    r"(?:[가-힣0-9]+(?:로|길)\s*\d|[가-힣0-9]+(?:동|읍|면|리|가)\s*(?:\d{2,}|\d\s*(?:-\s*\d|번지))).*"
)
# OCR이 빈칸을 빼먹고 붙여 읽은 주소 (서울특별시가나구다라로12, 가나구다라로12)
_ADDRESS_GLUED = re.compile(
    _ADDRESS_START
    + rf"(?:{_SIDO}\s*(?:[가-힣]{{1,5}}(?:시|군|구)\s*){{1,2}}[가-힣0-9]{{1,12}}(?:로|길|동|읍|면|리|가)\s*\d.*"
    r"|[가-힣]{2,}(?:구|군)[가-힣]{1,8}(?:로|길)\s?\d+(?:\s*번?길|\s*-\s*\d|\s*[,(]|\s+(?:지하\s*)?\d+층|\s*$).*)"
)
# 줄 끝이 쉼표 있는 금액이면 품목 줄이다
_ITEM_TAIL = re.compile(r"\s[-−]?\d{1,3}(?:[,.]\d{3})+\s*원?\s*$")

# 주소가 여러 줄로 나뉜 경우
# 도로명 주소의 '…번'에서 줄이 잘리면 다음 줄에 '길 12'만 남기도 한다.
_ADDRESS_UNFINISHED = re.compile(r"\d+\s*번\s*$")
_ADDRESS_CONTINUATION = re.compile(r"^\s*[가-힣]\s*\d{1,4}\s*$")
# 도로명이나 번지까지 나왔으면 주소의 뼈대는 끝난 것이다
_ADDRESS_NUMBERED = re.compile(r"[가-힣0-9](?:로|길|동|읍|면|리|가)\s*\d")
# 뼈대가 끝나지 않은 주소의 다음 줄 (서울특별시 가나구 / 다라로 12)
_ADDRESS_REST = re.compile(r"^\s*(?:[가-힣]+(?:시|군|구|읍|면)\s+)*[가-힣0-9]+(?:로|길|동|읍|면|리|가)\s*\d")
# 주소 다음 줄의 상세 주소 (3층 101호, 101동 1203호, (다라동))
_ADDRESS_DETAIL = re.compile(
    r"^\s*(?:\([가-힣0-9]+(?:동|읍|면|리|가)[^)]*\)|(?:[가-힣A-Za-z0-9]+\s)?(?:지하\s*)?[\dA-Za-z]+\s*[층동]\s*(?:\d+\s*호)?|\d+\s*호)\s*$"
)
# 시·군·구에서 줄이 끝난 주소. 다음 줄이 도로명일 때만 주소로 본다
_ADDRESS_REGION_ONLY = re.compile(_ADDRESS_START + _SIDO + r"(?:\s+[가-힣]+(?:시|군|구))+\s*$")

# --- 이름표만 있는 줄 ------------------------------------------------------------
# 사진이 기울면 이름표와 값이 다른 줄로 나뉜다. 값은 이름표 바로 아래나 위에 온다
_LABEL_END = r"\s*[:：.]?\s*$"
_CARD_LABEL_ONLY = re.compile(rf"(?:{_CARD_LABEL}|신용\s?카드|체크\s?카드){_LABEL_END}")
_MEMBER_LABEL_ONLY = re.compile(rf"(?:{_MEMBER_WORDS}){_LABEL_END}", re.IGNORECASE)
_PHONE_LABEL_ONLY = re.compile(
    rf"(?:TEL|FAX|☎|{_spaced('전화')}(?:\s{{0,2}}{_spaced('번호')})?|연락처){_LABEL_END}", re.IGNORECASE
)
_ADDRESS_LABEL_ONLY = re.compile(_ADDRESS_START + rf"(?:[가-힣]{{2,3}}\s?)?{_ADDRESS_WORD}{_LABEL_END}")
_NUMBER_ONLY = re.compile(rf"\s*[(+]?{_D}(?:{_D}|[-‐‑‒–—−_.()~\s])*")


def _count(pattern: str, text: str) -> int:
    return len(re.findall(pattern, text))


def _mask_member(line: str) -> str:
    def replace(match: re.Match[str]) -> str:
        token = match.group(0)
        if match.group("keep"):
            return token
        groups = token.split()
        # "멤버십 할인  1500  3000"처럼 번호라는 말이 없는 줄의 짧은 숫자 두 개는 금액일 수 있다
        if len(groups) == 2 and not _MASK.search(token) and not _MEMBER_NUMBER_WORD.search(line):
            return re.sub(r"\S+", lambda m: mask_if_number(m.group(0)), token)
        return mask_if_number(token)

    def mask_if_number(token: str) -> str:
        compact = re.sub(rf"{_DASH}|\s", "", token)
        # 짧은 숫자(적립 포인트 68 등)나 낱말은 두고, 번호처럼 보이는 것만 가린다
        if len(compact) >= 6 and _count(r"[\d*＊∗]", compact) >= 4:
            return MEMBER
        return token

    line = _MEMBER_TOKEN.sub(replace, line)
    return _MEMBER_LABELED.sub(r"\g<1>" + MEMBER, line)


def _mask_member_point_line(line: str, next_line: str) -> str:
    found = _MEMBER_POINT_LINE.search(line)
    if found and "포인트" in next_line and _MASK.search(found.group(2)):
        return (
            found.group(1) + MEMBER_NAME + found.group(3) + MEMBER
            + found.group(5) + line[found.end():]
        )
    return line


def _mask_card(line: str) -> str:
    loose = bool(_CARD_KEYWORDS.search(line))

    def replace_if_card(match: re.Match[str]) -> str:
        token = match.group(0)
        # 별표만 있는 줄은 꾸밈줄이다
        if not re.search(r"\d", token):
            return token
        return CARD if loose or _CARD_MASK.search(token) else token

    def replace_if_starred(match: re.Match[str]) -> str:
        token = match.group(0)
        if match.group("keep"):
            return token
        stars, digits = _count(_CARD_MASK.pattern, token), _count(r"\d", token)
        return CARD if stars >= 4 and digits >= 4 and 12 <= stars + digits <= 19 else token

    line = _CARD_OCR_DASHED.sub(replace_if_card, line)
    line = _CARD_DASHED.sub(CARD, line)
    line = _CARD_PREFIX_WITH_APPROVAL.sub(CARD, line)
    line = _CARD_SPACED.sub(replace_if_card, line)
    line = _CARD_RUN.sub(replace_if_card, line)
    line = _CARD_STARRED.sub(replace_if_starred, line)
    if loose:
        line = _CARD_HALVES.sub(CARD, line)
    return _CARD_LABELED.sub(r"\g<1>" + CARD, line)


def _mask_phone(line: str) -> str:
    line = _INTERNATIONAL.sub(PHONE, line)
    line = _AREA_STRICT.sub(PHONE, line)
    line = _MOBILE.sub(PHONE, line)
    if _PHONE_KEYWORDS.search(line):
        line = _AREA_LOOSE.sub(PHONE, line)
        line = _SERVICE_LOOSE.sub(PHONE, line)
        return _LOCAL_LABELED.sub(r"\g<1>" + PHONE, line)
    return _SERVICE_STRICT.sub(PHONE, line)


def _mask_address(line: str) -> str:
    for label in (_ADDRESS_LABEL, _ADDRESS_LABEL_NO_COLON):
        labeled = label.search(line)
        if labeled:
            return line[: labeled.start()] + labeled.group(1) + ADDRESS
    patterns = [_ADDRESS_WITH_SIDO, _ADDRESS_SIDO_ROAD]
    if not _ITEM_TAIL.search(line):
        patterns += [_ADDRESS_NO_SIDO, _ADDRESS_GLUED]
    for pattern in patterns:
        found = pattern.search(line)
        if found:
            return line[: found.start()] + ADDRESS
    return line


def _mask_line(line: str, next_line: str) -> str:
    line = _mask_address(line)
    line = _MEMBER_NAME_LABEL.sub(r"\g<1>" + MEMBER_NAME, line)
    line = _mask_member_point_line(line, next_line)
    if _MEMBER_KEYWORDS.search(line):
        line = _mask_member(line)
    line = _mask_card(line)
    return _mask_phone(line)


def _indent(line: str) -> str:
    return line[: len(line) - len(line.lstrip())]


def _mask_split_address(lines: list[str], masked: list[str]) -> None:
    """앞줄에서 이어지는 주소를 가린다. masked를 바로 고친다."""
    for index in range(1, len(lines)):
        before, line = lines[index - 1], lines[index]
        if ADDRESS in masked[index] or _ITEM_TAIL.search(line):
            continue
        rest = _ADDRESS_REST.match(line)
        if ADDRESS in masked[index - 1]:
            continues = (
                _ADDRESS_DETAIL.match(line)
                or (_ADDRESS_UNFINISHED.search(before) and _ADDRESS_CONTINUATION.match(line))
                or (rest and not _ADDRESS_NUMBERED.search(before))
            )
        elif _ADDRESS_LABEL_ONLY.search(before):
            continues = rest or _ADDRESS_NUMBERED.search(line)
        else:
            region = _ADDRESS_REGION_ONLY.search(before)
            continues = region and rest
            if continues:
                masked[index - 1] = before[: region.start()] + ADDRESS
        if continues:
            masked[index] = _indent(line) + ADDRESS


def _mask_split_number(lines: list[str], masked: list[str]) -> None:
    """이름표만 있는 줄의 바로 아래(없으면 위) 줄에 있는 번호를 가린다. masked를 바로 고친다."""

    def digits(line: str) -> int:
        return _count(_D, line)

    def is_card(line: str) -> bool:
        return 13 <= digits(line) <= 19

    def is_member(line: str) -> bool:
        return digits(line) >= 8

    def is_phone(line: str) -> bool:
        return PHONE in _mask_phone("TEL " + line.strip())

    kinds = (
        (_MEMBER_LABEL_ONLY, MEMBER, is_member),
        (_CARD_LABEL_ONLY, CARD, is_card),
        (_PHONE_LABEL_ONLY, PHONE, is_phone),
    )
    for index, line in enumerate(lines):
        for label, marker, matches in kinds:
            if not label.search(line):
                continue
            for near in (index + 1, index - 1):
                if not 0 <= near < len(lines) or masked[near] != lines[near]:
                    continue
                value = lines[near]
                if _NUMBER_ONLY.fullmatch(value) and not re.search(_KEEP, value) and matches(value):
                    masked[near] = _indent(value) + marker
                    break
            break


def mask_personal_info(text: str) -> str:
    """영수증 글자에서 카드번호, 전화번호, 회원번호, 회원 이름, 주소를 표시로 바꾼다.

    줄바꿈과 나머지 글자는 그대로 둔다.
    """
    raw_lines = text.splitlines(keepends=True)
    lines = [raw_line.rstrip("\r\n") for raw_line in raw_lines]
    masked = [_mask_line(line, next_line) for line, next_line in zip(lines, lines[1:] + [""])]
    _mask_split_address(lines, masked)
    _mask_split_number(lines, masked)
    return "".join(
        new_line + raw_line[len(line):] for new_line, line, raw_line in zip(masked, lines, raw_lines)
    )
