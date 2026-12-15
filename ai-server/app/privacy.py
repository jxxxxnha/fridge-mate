"""영수증 글자의 개인정보 가리기 (#78).

PaddleOCR이 읽은 영수증 글자를 LLM에 보내기 전에 카드번호, 전화번호, 회원번호, 주소를 가린다
(설계 문서 4장 개인정보와 사진 보관). 가린 자리에는 무엇을 가렸는지 남겨서,
LLM이 그 줄을 품목으로 착각하지 않게 한다.

품목 이름, 수량, 가격, 가게 이름, 구매일은 인식에 필요하니 건드리지 않는다.
그래서 숫자만 보고 가리지 않고, 모양이 분명하거나 같은 줄에 "카드번호", "TEL" 같은 말이 있을 때만 가린다.
예를 들어 바코드(13자리)나 사업자번호(123-45-67890), 승인번호는 그대로 둔다.

줄 단위로 본다. OCR 글자는 영수증의 한 줄이 한 줄로 나오기 때문이다.
"""

import re

CARD = "[카드번호]"
PHONE = "[전화번호]"
MEMBER = "[회원번호]"
ADDRESS = "[주소]"

# 숫자 앞뒤에 다른 글자·숫자가 붙어 있으면 더 긴 번호(바코드 등)의 일부로 본다
_START = r"(?<![\w*])"
_END = r"(?![\w*])"
# 영수증에는 가운데 자리가 *로 가려져 나오는 번호가 많다
_D = r"[\d*]"

# --- 회원번호 ------------------------------------------------------------------
# 이 말이 있는 줄의 긴 번호는 회원번호로 본다. 포인트 카드 번호도 카드 모양이라 카드번호보다 먼저 본다
_MEMBER_KEYWORDS = re.compile(
    r"회원\s?(?:번호|카드|ID|No)|고객\s?번호|멤버[십쉽]|포인트\s?(?:카드|번호)|적립\s?카드"
    r"|OK\s?캐[쉬시]백|L\.?\s?POINT|CJ\s?ONE|해피\s?포인트|신세계\s?포인트",
    re.IGNORECASE,
)
# 글자·숫자·*가 이어진 덩어리. 사이에 - 나 빈칸 하나는 허용한다 (9350-****-****-1234)
_MEMBER_TOKEN = re.compile(r"(?<![\w*])[A-Za-z0-9*](?:[A-Za-z0-9*]|[- ](?=[A-Za-z0-9*]))*")

# --- 카드번호 ------------------------------------------------------------------
_CARD_KEYWORDS = re.compile(r"카드|card", re.IGNORECASE)
# 4자리씩 - 로 나눈 번호 (1234-56**-****-7890), 아멕스 4-6-5
_CARD_DASHED = re.compile(
    _START + rf"(?:{_D}{{4}}(?:-{_D}{{4}}){{2}}-{_D}{{1,4}}|{_D}{{4}}-{_D}{{6}}-{_D}{{5}})" + _END
)
# 빈칸으로 나눈 번호. 가격 칸과 헷갈릴 수 있어서 *가 있거나 카드라는 말이 있는 줄에서만 본다
_CARD_SPACED = re.compile(_START + rf"{_D}{{4}}(?: {_D}{{4}}){{2}} {_D}{{1,4}}" + _END)
# 붙여 쓴 13~19자리. 바코드와 길이가 같아서 *가 있거나 카드라는 말이 있는 줄에서만 본다
_CARD_RUN = re.compile(_START + rf"{_D}{{13,19}}" + _END)

# --- 전화번호 ------------------------------------------------------------------
_PHONE_KEYWORDS = re.compile(
    r"TEL|T\s?\.|☎|전화|연락처|H\.?\s?P|휴대폰|핸드폰|FAX|F\s?\.|고객\s?센터|콜\s?센터|대표|문의",
    re.IGNORECASE,
)
# 휴대폰은 모양이 분명해서 어느 줄에서나 가린다 (010-1234-5678, 010 12** 5678, (010)1234-5678).
# 구분자 없이 붙여 쓴 것은 상품 코드와 헷갈려서 지금 쓰는 010 + 8자리만 본다 (01012345678)
_MOBILE = re.compile(
    _START
    + rf"(?:(?:\(01[016789]\)\s?|01[016789][-.\s]){_D}{{3,4}}[-.\s]?{_D}{{4}}|010\d{{8}})"
    + _END
)
# 지역번호. 빈칸으로 나눈 것은 가격 칸과 헷갈려서 전화라는 말이 있는 줄에서만 본다
_AREA_STRICT = re.compile(
    _START + rf"(?:\(0\d{{1,2}}\)\s?|0\d{{1,2}}[-.]){_D}{{3,4}}[-.]{_D}{{4}}" + _END
)
_AREA_LOOSE = re.compile(
    _START + rf"(?:\(0\d{{1,2}}\)\s?|0\d{{1,2}}[-.\s]?){_D}{{3,4}}[-.\s]?{_D}{{4}}" + _END
)
# 대표번호 (1588-1234 등)
_SERVICE_STRICT = re.compile(_START + r"1[5-9]\d{2}-\d{4}" + _END)
_SERVICE_LOOSE = re.compile(_START + r"1[5-9]\d{2}[-.\s]?\d{4}" + _END)

# --- 주소 ----------------------------------------------------------------------
# 주소는 그 줄 끝까지 가린다. 상세 주소(층, 호, 괄호 속 동 이름)가 뒤에 이어지기 때문이다
_ADDRESS_LABEL = re.compile(r"(주\s?소\s*[:：]\s*)\S.*")
_SIDO = (
    r"(?:서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주"
    r"|충청북|충청남|전라북|전라남|경상북|경상남)"
    r"(?:특별자치시|특별자치도|특별시|광역시|시|도)?"
)
# 시·도 + 시·군·구 + 도로명·동·읍·면·리 ("대구 1마리", "제주 감귤"은 시·군·구가 없어서 걸리지 않는다)
_ADDRESS_WITH_SIDO = re.compile(
    r"(?<!\S)" + _SIDO + r"\s+(?:[가-힣]+(?:시|군|구)\s+)+[가-힣0-9]+(?:로|길|동|읍|면|리|가)(?![가-힣]).*"
)
# 세종처럼 시·군·구 없이 바로 도로명이 오는 주소
_ADDRESS_SIDO_ROAD = re.compile(r"(?<!\S)" + _SIDO + r"\s+[가-힣0-9]+(?:로|길)\s*\d.*")
# 시·도 없이 구·군부터 쓴 주소. "대구"처럼 한 글자 + 구인 말은 지역 이름이라 두 글자 이상만 본다
_ADDRESS_NO_SIDO = re.compile(
    r"(?<!\S)[가-힣]{2,}(?:구|군|시)\s+[가-힣0-9]+(?:로|길|동|읍|면|가)\s*\d.*"
)


def _mask_member(line: str) -> str:
    def replace(match: re.Match[str]) -> str:
        token = match.group(0)
        compact = re.sub(r"[- ]", "", token)
        # 짧은 숫자(적립 포인트 68 등)나 낱말은 두고, 번호처럼 보이는 것만 가린다
        if len(compact) >= 6 and len(re.findall(r"[\d*]", compact)) >= 4:
            return MEMBER
        return token

    return _MEMBER_TOKEN.sub(replace, line)


def _mask_card(line: str) -> str:
    line = _CARD_DASHED.sub(CARD, line)
    loose = bool(_CARD_KEYWORDS.search(line))

    def replace_if_card(match: re.Match[str]) -> str:
        token = match.group(0)
        return CARD if loose or "*" in token else token

    line = _CARD_SPACED.sub(replace_if_card, line)
    return _CARD_RUN.sub(replace_if_card, line)


def _mask_phone(line: str) -> str:
    line = _MOBILE.sub(PHONE, line)
    if _PHONE_KEYWORDS.search(line):
        line = _AREA_LOOSE.sub(PHONE, line)
        return _SERVICE_LOOSE.sub(PHONE, line)
    line = _AREA_STRICT.sub(PHONE, line)
    return _SERVICE_STRICT.sub(PHONE, line)


def _mask_address(line: str) -> str:
    labeled = _ADDRESS_LABEL.search(line)
    if labeled:
        return line[: labeled.start()] + labeled.group(1) + ADDRESS
    for pattern in (_ADDRESS_WITH_SIDO, _ADDRESS_SIDO_ROAD, _ADDRESS_NO_SIDO):
        found = pattern.search(line)
        if found:
            return line[: found.start()] + ADDRESS
    return line


def _mask_line(line: str) -> str:
    line = _mask_address(line)
    if _MEMBER_KEYWORDS.search(line):
        line = _mask_member(line)
    line = _mask_card(line)
    return _mask_phone(line)


def mask_personal_info(text: str) -> str:
    """영수증 글자에서 카드번호, 전화번호, 회원번호, 주소를 [카드번호] 같은 표시로 바꾼다.

    줄바꿈과 나머지 글자는 그대로 둔다.
    """
    return "".join(
        _mask_line(line.rstrip("\r\n")) + line[len(line.rstrip("\r\n")) :]
        for line in text.splitlines(keepends=True)
    )
