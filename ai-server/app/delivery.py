"""쇼핑앱 주문내역 캡처의 배송 정보 줄 빼기 (#250).

영수증 메뉴에서 주문내역 캡처를 고르면 받는사람 이름, 배송 요청사항, 공동현관 비밀번호 같은 글자도 같이 읽힌다.
품목을 읽는 데 필요 없는 글자라서, 이름만 골라 가리지 않고 그 줄을 통째로 빼고 LLM에 보낸다.

개인정보 가리기(app/privacy.py)가 끝난 글자를 받는다. 주소와 전화번호가 [주소], [전화번호]로 바뀌어 있어야
그 옆에 이름표 없이 적힌 이름을 찾을 수 있다.

빼는 줄
1. 받는사람, 배송지, 요청사항, 공동현관 같은 말이 있는 줄. 그 말만 있고 값이 없으면 다음 줄이 값이니 같이 뺀다
2. 이름만 있는 줄. 1번에서 뺀 줄이나 주소·전화번호 줄의 바로 옆에 있을 때만 본다
3. "홍길동님"으로 시작하는 줄과, #1234처럼 공동현관 비밀번호로 보이는 줄
주문번호는 같은 줄에 주문한 날짜가 있을 때가 많아서 번호만 지운다. 뺀 줄에 주문한 날짜가 있으면 날짜는 남긴다.

2번과 3번은 배송이나 주문에 대한 말이 있는 글자에서만 한다. 마트 영수증의 가게 이름을 사람 이름으로 보지 않게 하려는 것이다.
"""

import re

from app.ingredients import default_units
from app.privacy import ADDRESS, MEMBER_NAME, PHONE

_NOT_AFTER_WORD = r"(?<![가-힣])"

# --- 배송 정보 이름표 -------------------------------------------------------------
# "선물 받는 분이 좋아하는 한우"처럼 조사가 붙으면 이름표가 아니다
_PERSON_LABEL = (
    rf"{_NOT_AFTER_WORD}(?:(?:받는|받으시는|받으실|보내는|보내시는|주문하신)\s{{0,2}}(?:분|사람|이)(?![이을은께의들에과와도]|\s?모두)"
    r"|(?:수령|수취|수하|주문)\s{0,2}[인자](?![가-힣])|(?:수령|수취|수하|주문)[인자]\s?(?:명|이름|성함|정보|연락처)"
    r"|구매자\s?(?:명|이름|정보|연락처|[:：]|\s*$)|(?:주문|구매|수령)\s?고객(?:님|명)?(?![가-힣]))"
    # 빈칸 없이 붙여 읽은 이름 (받는사람이가나). "이"가 조사인지 성씨인지는 줄이 이름에서 끝나는지로 본다
    r"|^\W*(?:받는|보내는)\s{0,2}(?:분|사람)[이은도]\s?[가-힣]{2}\s*(?:$|\[)"
    # "구매자 홍길동". "구매자 후기 1위 김치"는 품목 줄이다
    r"|^\W*구매자\s+[가-힣A-Za-z*＊]{1,10}(?:\s[가-힣A-Za-z*＊]{1,10})?\s*(?:$|\[)"
)
# "배송지연", "배송지역"은 배송지가 아니다
_PLACE_LABEL = (
    r"(?:배송|배달|수령)\s{0,2}지(?![연역난금])"
    r"|(?:배송|배달|수령|받는|받으실|받으시는)\s{0,2}(?:곳|주소)"
)
_REQUEST_LABEL = (
    r"(?:배송|배달|주문|기사님?|라이더|가게)\s{0,2}(?:시\s?)?(?:요청|메모|메시지|메세지)|요청\s{0,2}사항"
    r"|공동\s{0,2}현관|현관\s{0,2}(?:비밀|비번|번호|출입)|출입\s{0,2}(?:방법|번호|비밀|비번|코드|정보)"
    rf"|비밀\s{{0,2}}번호|{_NOT_AFTER_WORD}비번|경비실|부재\s{{0,2}}시|세대\s{{0,2}}호출|안심\s{{0,2}}번호"
)
_CONTACT_LABEL = r"^\W*(?:연락처|휴대폰\s?번호|휴대전화)"
_LABEL = re.compile("|".join((_PERSON_LABEL, _PLACE_LABEL, _REQUEST_LABEL, _CONTACT_LABEL)))
# 이름표 옆의 버튼과 꾸밈말. 이것만 남으면 값이 다음 줄에 있다
_LABEL_REST = re.compile(r"정보|변경(?:하기)?|수정(?:하기)?|확인|관리|선택|기본|입력|명|이름|성함|사항|연락처|번호|방법")
# "문 앞에 놔주세요". "12/24 문 앞 배송 완료"는 날짜가 있어서 남긴다
_AT_DOOR = re.compile(r"(?:문|현관)\s{0,2}앞")
# 이름표 없이 적힌 공동현관 비밀번호 (#1234, 1234*)
_DOOR_CODE = re.compile(r"[#*＊]\s?\d{3,}|\d{3,}\s?[#*＊]")
# 요청사항이 다음 줄로 넘어간 것 (종 1234 종). 뺀 줄의 바로 아래에서만 본다
_CODE_NUMBER = re.compile(r"(?<![\d-])\d{3,8}(?![\d-])")

# --- 남겨야 하는 것 ---------------------------------------------------------------
_DATE = r"(?:20)?\d{2}\s?[-./년]\s?\d{1,2}\s?[-./월]\s?\d{1,2}(?!\d)\s?일?"
_ANY_DATE = re.compile(rf"{_DATE}|(?<!\d)\d{{1,2}}\s?(?:/|월)\s?\d{{1,2}}(?!\d)")
_ORDER_DATE = re.compile(
    rf"(?:주문|결제|구매)\s?(?:일시|일자|날짜|일)?\s*[:：]?\s*{_DATE}|(?<!\d){_DATE}\s*(?:주문|결제|구매)(?![가-힣])"
)
# 가격, 수량, 용량이 있으면 품목 줄로 본다
_ITEM = re.compile(
    r"\d{1,3}(?:,\d{3})+|\d\s?원|\d\s?(?:개|팩|봉|입|구|병|캔|단|모|마리|박스|세트|k?g|m?l)(?![A-Za-z가-힣])", re.IGNORECASE
)

# --- 주문번호 --------------------------------------------------------------------
_ORDER_NUMBER_LABEL = r"(?:주문|운송장|송장|배송)\s{0,2}번호"
_ORDER_NUMBER = re.compile(
    rf"{_ORDER_NUMBER_LABEL}\s*[:：.]?\s*(?:\[[가-힣]+\]|[A-Za-z]{{0,4}}\d[A-Za-z\d]*(?:[-_][A-Za-z\d]+)*)"
)
_ORDER_NUMBER_ONLY = re.compile(rf"^\W*{_ORDER_NUMBER_LABEL}\W*$")
_NUMBER_LINE = re.compile(r"^\W*(?:\[[가-힣]+번호\]|[A-Za-z]{0,4}\d[A-Za-z\d_-]{5,})\W*(?:복사)?\W*$")

# --- 이름표 없이 적힌 이름 ----------------------------------------------------------
# 이 말이 있어야 주문내역으로 본다. 여기 없어도 위의 이름표가 있으면 주문내역이다
_ORDER_CAPTURE = re.compile(
    r"배송\s?(?:정보|상세|조회|완료|중|준비|시작|예정)|(?:새벽|로켓|샛별|당일|무료)\s?배송"
    r"|주문\s?(?:상세|내역|정보|완료|취소|일시|일자|날짜|이\s)|장바구니\s?담기|교환\s?[,/·]?\s?반품"
)
_STORE = r"마트|마켓|상회|슈퍼|식품|유통|푸드|정육|청과|수산|축산|농산|농협|수협|약국|카페|시장|센터|점$"
_SURNAME = "[김이박최정강조윤장임한오서신권황안송류전홍고문양손배백허유남심노하곽성차주우구민진엄채원천방공현함변염여추도소석선설마길연나지기표명맹탁은용]"
# 성씨로 시작하지만 화면에 자주 나오는 말
_NOT_NAME = r"(?!고객|회원|기사|주문|배송|구매|결제|현금|정보|안내|문의|변경|선물|전체|최근|이전|지난|주소|신규|정기|조회)"
_NAME = (
    rf"(?:{_NOT_NAME}(?:(?:남궁|황보|제갈|사공|선우|독고|서문)[가-힣*＊]{{1,2}}|{_SURNAME}[가-힣*＊]{{1,2}}|{_SURNAME}\s[가-힣]{{2}})"
    rf"|[A-Z][A-Za-z]+(?:\s[A-Z][A-Za-z]+){{1,2}}|{re.escape(MEMBER_NAME)})"
)
# 이름 뒤에 "님"이나 괄호 속 배송지 별명이 붙기도 한다 (홍길동 (우리집))
_NAME_LINE = re.compile(rf"\W*({_NAME})\s?님?\s*(?:[(\[]\s*[가-힣A-Za-z\d ]{{1,10}}\s*[)\]])?\W*")
# "홍길동님, 주문이 완료되었습니다", "홍길동님의 주문"
_NAME_NIM = re.compile(rf"^\W*{_NAME}\s?님(?:의|이|께)?(?![가-힣])")
_MARKERS = (ADDRESS, PHONE)


def _is_name(line: str) -> bool:
    """이름만 있는 줄인지. 주소·전화번호 표시는 빼고 본다. "우유"처럼 성씨로 시작하는 재료 이름은 사람이 아니다."""
    rest = line
    for marker in _MARKERS:
        rest = rest.replace(marker, " ")
    found = _NAME_LINE.fullmatch(rest)
    return bool(found) and found.group(1) not in default_units() and not re.search(_STORE, found.group(1))


def _has_no_value(line: str) -> bool:
    """이름표만 있고 값이 없는 줄인지."""
    return not re.search(r"[가-힣A-Za-z\d]", _LABEL_REST.sub("", _LABEL.sub("", line)))


def _order_date(line: str) -> str:
    found = _ORDER_DATE.search(line)
    return found.group(0).strip() if found else ""


def _remove_order_numbers(lines: list[str]) -> list[str]:
    kept = []
    after_label = False
    for line in lines:
        is_number = after_label and _NUMBER_LINE.match(line) and not _ANY_DATE.search(line)
        after_label = bool(_ORDER_NUMBER_ONLY.match(line))
        removed = _ORDER_NUMBER.sub("", line)
        if not is_number and not after_label and (removed == line or removed.strip()):
            kept.append(removed)
    return kept


def drop_delivery_info(masked_text: str) -> str:
    """배송 정보 줄과 주문번호를 뺀다. masked_text는 mask_personal_info를 거친 글자여야 한다."""
    lines = _remove_order_numbers(masked_text.split("\n"))
    dropped = [False] * len(lines)

    for index, line in enumerate(lines):
        not_item = not _ITEM.search(line) and not _ANY_DATE.search(line)
        if _LABEL.search(line):
            dropped[index] = True
            following = lines[index + 1] if index + 1 < len(lines) else ""
            if _has_no_value(line) and following and not _ITEM.search(following) and not _ANY_DATE.search(following):
                dropped[index + 1] = True
        elif not_item and (_AT_DOOR.search(line) or (index and dropped[index - 1] and _CODE_NUMBER.search(line))):
            dropped[index] = True

    if any(dropped) or _ORDER_CAPTURE.search(masked_text):
        near = [gone or any(marker in line for marker in _MARKERS) for gone, line in zip(dropped, lines)]
        for index, line in enumerate(lines):
            beside = any(near[max(0, index - 1) : index + 2])
            # 바로 아랫줄이 가격이나 수량이면 짧은 품목 이름이다
            following = lines[index + 1] if index + 1 < len(lines) else ""
            item_name = re.match(r"\W*\d", following) and _ITEM.search(following)
            not_item = not _ITEM.search(line) and not _ANY_DATE.search(line)
            if (beside and not item_name and _is_name(line)) or (
                not_item and (_NAME_NIM.search(line) or _DOOR_CODE.search(line))
            ):
                dropped[index] = True

    result = []
    for line, gone in zip(lines, dropped):
        kept = _order_date(line) if gone else line
        if kept or not gone:
            result.append(kept)
    return "\n".join(result)
