"""쇼핑앱 주문내역 캡처의 배송 정보 빼기 (#250).

영수증 메뉴에서 주문내역 캡처를 고르면 받는사람 이름, 배송 요청사항, 공동현관 비밀번호 같은 글자도 같이 읽힌다.
품목을 읽는 데 필요 없는 글자라서, 이름만 골라 가리지 않고 배송 정보가 적힌 구역을 빼고 LLM에 보낸다.

개인정보 가리기(app/privacy.py)가 끝난 글자를 받는다. 주소와 전화번호가 [주소], [전화번호]로 바뀌어 있어야 한다.

1. 영수증 주소(drop_delivery_info)에서는 주문내역 캡처로 보일 때만 아래 규칙이 모두 돈다 (_is_order_capture). 영수증처럼 보이면
   배송 정보가 분명한 줄만 뺀다 (_drop_clear_lines). 승인번호가 같이 찍힌 주문내역, 잘린 화면, 배달 전표가 여기로 온다.
   보통 마트 영수증은 한 글자도 바꾸지 않는다.
   주문내역 캡처 주소(drop_order_delivery_info)에서는 따지지 않고 아래 규칙이 항상 모두 돌고, 더 드문 이름표(_ORDER_LABELS)도 찾는다.
2. 받는사람, 배송지, 요청사항 같은 이름표에서 구역이 시작한다. 품목, 날짜, 결제 금액이 나오면 끝난다.
   구역 안에서는 무슨 말인지 몰라도 뺀다. 요청사항은 몇 줄이든 아무 말이나 올 수 있기 때문이다.
3. 구역 밖에서는 이름, 요청하는 말, 공동현관 비밀번호로 보이는 줄만 뺀다.
4. 주문번호는 번호만 지운다. 빼는 줄에 날짜나 금액이 있으면 그 칸은 남긴다.

한쪽을 넓히면 다른 쪽이 틀리기 쉽다. 고칠 때는 tests/test_delivery.py에 새는 줄과 남아야 하는 줄을 같이 넣는다.
"""

import re

from app.ingredients import default_units
from app.privacy import _STORE_WORD, ADDRESS, MEMBER_NAME, PHONE

# OCR(app/ocr.py)은 같은 줄의 칸을 빈칸 두 개로 잇는다. 이름표는 칸의 맨 앞에서만 찾는다.
# "무료배송  곳감"을 "배송 곳"으로 보지 않게 하려는 것이다
_CELL = re.compile(r"\s{2,}|\s*[|｜]\s*")
_DECORATION = re.compile(r"^[^가-힣A-Za-z\d#*＊※]+")

# --- 주문내역 캡처인지 -------------------------------------------------------------
# 하나씩 세어서 영수증에만 있는 말보다 충분히 많을 때만 주문내역으로 본다.
# "무료배송", "교환/반품", "배달지", "주문자"는 마트 영수증에도 찍혀서 세지 않는다
_ORDER_SIGNS = [
    re.compile(pattern)
    for pattern in (
        r"배송\s?(?:정보|상세|조회|완료|중(?![가-힣])|준비|시작|출발|예정)",
        r"도착\s?(?:완료|예정|보장)",
        r"(?:로켓|새벽|샛별)\s?(?:배송|프레시)",
        r"주문\s?(?:상세|내역|정보|취소|완료|이\s?완료)",
        r"20\d{2}\s?[-./년]\s?\d{1,2}\s?[-./월]\s?\d{1,2}\s?일?\.?\s?(?:\([월화수목금토일]\))?\s*주문(?![가-힣])",
        r"장바구니|다시\s?담기|재구매",
        r"구매\s?확정|(?:리뷰|후기)\s?(?:쓰기|작성)",
        r"운송장",
        r"받는\s?(?:사람|분)(?![가-힣])|수령인|수취인",
        r"배송지(?![가-힣])|배송지\s?(?:정보|변경)|받는\s?주소",
        r"(?:배송|주문)\s?(?:시\s?)?(?:요청|메모|메시지)|요청\s?사항",
        r"공동\s?현관",
    )
]
_RECEIPT_SIGNS = [
    re.compile(pattern)
    for pattern in (
        r"사업자|(?<!\d)\d{3}-\d{2}-\d{5}(?!\d)",
        r"승인\s?번호",
        r"계산원|캐셔|판매원|(?<![A-Za-z])POS",
        r"부가세|과세|면세",
        r"거래\s?번호|영수증\s?(?:번호|지참)|판매일",
    )
]

# --- 이름표 ----------------------------------------------------------------------
_REST = r"\s?(?:명|이름|성함|성명|정보|연락처|주소|번호|변경|확인)?"
_PERSON = re.compile(
    r"(?:받\s?는\s?사\s?람|받\s?는\s?분|받으(?:시는|실)\s?(?:분|사람)|받는\s?이(?=\s*(?:[:：]|$))"
    r"|보내(?:는|시는)\s?(?:분|사람)|보낸\s?(?:분|사람)|주문하신\s?분"
    r"|수령[인자]|수취[인자]|수하인|수신인|인수[인자]|주문[인자]|구매자|입금자|결제자|예금주"
    r"|(?:주문|구매|수령)\s?고객|(?:이름|성함|성명)(?=\s*(?:[:：]|$)|\s))"
    + _REST
)
_PLACE = re.compile(
    r"(?:기본\s?|나의\s?)?(?:(?:배송|배달|수령)지(?![가-힣])|(?:배송|배달|수령)지\s?(?:정보|변경|주소|선택|관리|명)"
    r"|(?:배송|배달|수령|받는|받으실|받으시는)\s?주소|(?:받는|받으실)\s?곳|배송\s?정보)" + _REST
)
_REQUEST = re.compile(
    r"(?:(?:배송|배달|주문|기사님?|라이더|가게)\s?(?:시\s?)?)?(?:요청\s?사항|전달\s?사항)|남기실\s?말씀"
    r"|(?:배송|배달|주문|기사님?|라이더|가게)\s?(?:시\s?)?(?:요청|메모|메시지|메세지)"
    r"|공[동용]\s?(?:현관|출입문?)|(?:현관|출입|정문|입구)\s?(?:문\s?)?(?:비밀\s?번호|비번|번호|방법|코드|정보)|비밀\s?번호|비번|안심\s?번호"
)
_CONTACT = re.compile(r"(?:연락처|휴대폰|휴대\s?전화|전화\s?번호|핸드폰|이메일|아이디)(?=\W|$|번호)")
# OCR이 한 글자를 잘못 읽은 이름표 (받는사랑, 요정사항)
_FUZZY = ("받는사람", "받는주소", "배송요청사항", "요청사항", "배송메모", "공동현관", "비밀번호")
# 이름표처럼 시작하지만 뒤에 상품 이야기가 오는 말 ("구매자 추천 포기김치")
_NOT_LABEL = re.compile(r"\s?(?:후기|추천|평[점가]|리뷰|만족|선호|특가|전용|인기|혜택|감사)")
_PARTICLE = re.compile(r"[이을은께의들에과와도]")

# --- 품목, 날짜, 금액 --------------------------------------------------------------
_AMOUNT = r"\d{1,3}(?:,\d{3})+\s?원?|\d+\s?원"
_PRICE = re.compile(rf"{_AMOUNT}(?![가-힣])")
_UNIT = re.compile(
    r"\d\s?(?:개입?|팩|봉지?|입|구|병|캔|단|모|마리|박스|세트|묶음|망|통|판|매|k?g|m?l)(?![A-Za-z가-힣])", re.IGNORECASE
)
# 원이나 쉼표가 없는 영수증식 품목 줄의 끝 (1  980, 2  1.500*)
_TAIL = re.compile(r"\s\d{1,3}\s+\d[\d.,]*\s?[*＊]?\s*$")
_DAY = r"20\d{2}\s?[-./년]\s?\d{1,2}\s?[-./월]\s?\d{1,2}(?!\d)\s?일?\.?(?:\s?\([월화수목금토일]\))?"
_SHORT_DAY = r"(?<!\d)\d{1,2}\s?(?:/|월)\s?\d{1,2}(?![\d/])\s?일?(?:\s?\([월화수목금토일]\))?"
# 칠성사이다 355*24. 한글마다 다시 훑으면 긴 줄에서 느려서, 낱말의 처음과 한글 뒤 빈칸에서만 찾기 시작한다
_BUNDLE = re.compile(r"(?:(?<!\S)[^\s가-힣]*[가-힣]|(?<=[가-힣])\s)\S*\s?\d{2,4}\s?(?:ml|g)?\s?[*＊xX×]\s?\d{1,2}(?!\d)")
_COMPACT_DAY = r"(?<!\d)20\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?!\d)"
_DATE = re.compile(rf"(?<!\d){_DAY}|{_SHORT_DAY}|{_COMPACT_DAY}")
_ORDER_WORD = r"(?:주문|결제|구매|판매)\s?(?:일시|일자|날짜|일)?"
_KEEP_DATE = re.compile(
    rf"(?:{_ORDER_WORD}\s*[:：(]?\s*)?(?<!\d)(?:{_DAY}|{_COMPACT_DAY})(?:\s*(?:주문|결제|구매)(?![가-힣]))?"
    rf"|{_SHORT_DAY}\s*(?:주문|결제|구매)(?![가-힣])"
)
_NOT_ORDER_DATE = re.compile(r"생년월일|생일|이후|까지|희망")
_TOTAL = re.compile(rf"(?:총|합계|결제)[^\d]{{0,12}}(?:{_AMOUNT}|\d{{3,}})")
# 배송 정보 구역이 끝나는 줄
_STOP = re.compile(
    r"총\s?(?:결제|상품|주문|금액|\d)|총$|합\s?계|소\s?계|결제|상품\s?(?:정보|금액|목록|명|합계)|주문\s?(?:상품|일|금액|상세|내역|번호|취소|완료)"
    r"|할인|쿠폰|적립|포인트|배송비|배송\s?(?:완료|중|조회|준비|시작|출발)|도착\s?(?:완료|예정|보장)|취소|반품|교환|환불|장바구니|리뷰|재구매|구매\s?확정|영수증"
)
_STATUS = re.compile(r"(?:배송|배달|도착|수령)\s?(?:완료|예정|중|했)")

# --- 요청하는 말과 공동현관 비밀번호 ----------------------------------------------------
_ASKING = re.compile(
    r"주세요|마세요|주시[면고]|말아\s?주|부탁|맡겨|놔\s?(?:주|두)|놓[아고]|두고\s?가|누르[고지면시]|누른|눌러|들어오|들어와|올라오"
    r"|두드[려리]|[을를할갈]\s?게요|초인종|(?<![가-힣])벨(?=\s|을|은|$)|경비실|관리\s?(?:사무소|실)|소화전|열쇠|화분|세대\s?호출|부재\s?시|공동\s?현관|비밀\s?번호|비번"
    r"|종\s?\d{3,}|\d{3,}\s?종(?![가-힣])"
)
# 빼는 줄 바로 아래에 숫자만 있으면 공동현관 비밀번호로 본다
_ONLY_NUMBER = re.compile(rf"(?!\W*{_COMPACT_DAY})[#*＊\s]*\d{{3,8}}[#*＊\s]*")
_AT_DOOR = re.compile(r"(?:문|현관|집)\s?앞")
# 번호 말고는 문에 대한 말뿐인 줄 (#1234, 현관문 1234, 1층 1234×). "바나나 #4011"은 품목이다
_CODE_WORDS = re.compile(r"호출|세대|현관|공[동용]|출입|정문|후문|입구|번호|열쇠|로비|종|문|층|[#*＊×※]")

# --- 이름 ------------------------------------------------------------------------
_SURNAME = "[김이박최정강조윤장임한오서신권황안송류전홍고문양손배백허유남심노하곽성차주우구민진엄채원천방공현함변염여추도소석선설마길연나지기표명맹탁은용국모봉피금제옥인]"
_NAME = (
    rf"(?:(?:남궁|황보|제갈|사공|선우|독고|서문)[가-힣*＊]{{1,2}}|{_SURNAME}\s{{0,2}}[가-힣*＊]\s{{0,2}}[가-힣*＊]|{_SURNAME}[가-힣*＊]"
    rf"|(?i:[a-z]{{2,}}(?:\s[a-z]{{2,}}){{1,2}})|{re.escape(MEMBER_NAME)})"
)
_BADGE = r"(?:기본|변경|수정|선택|우리\s?집|집|회사|본가|자취방|사무실|배송지)"
_HOME = re.compile(r"우리\s?집|(?<![가-힣])(?:집|회사)(?![가-힣])")  # 가게 이름으로 보지 않을 별명
# 이름만 있거나 별명과 버튼이 붙은 줄 (홍길동 (우리집), 홍길동  변경, 우리집  홍길동)
_NAME_LINE = re.compile(rf"(?:{_BADGE}\s*\W?\s*)?({_NAME})\s?님?\s*(?:[(\[].{{1,20}}[)\]]|(?:\W*{_BADGE})+)?\W*")
_BADGE_LINE = re.compile(rf"\W*(?:{_BADGE}\W*)+")
_SHORT_WORD = re.compile(r"\W*([가-힣]{2,4})\W*")
_NOT_PERSON = (
    r"(?:고객|회원|손|사장|선생|기사|판매자|이웃|임금|스|장모|아버|어머|부모|형|누|하나|며느|해|달|별|도련|주인|점주|대표|따)"
)
# "안녕하세요 홍길동님", "홍길동 고객님", "홍길동님께서". "임금님표 쌀", "장모님 김치"는 품목이다
_NAME_NIM = re.compile(
    rf"(?<![가-힣*＊])(?!{_NOT_PERSON}\s?님)(?:[가-힣*＊]{{2,4}}\s?(?:고객\s?)?님|{re.escape(MEMBER_NAME)}\s?님?)(?![가-힣]|\s?표)"
    rf"|(?<![가-힣*＊])(?!{_NOT_PERSON}\s?님)[가-힣*＊]{{2,4}}(?:\s?고객)?님(?=께|의|이|을|은|도|에게)"
    r"|[A-Za-z]{2,20}(?:\s[A-Za-z]{2,20}){1,2}\s?(?:고객\s?)?님"
)
_UNIT_NUMBER = re.compile(r"^\W*(?:[가-힣]+(?:아파트|빌라|오피스텔)\s*)?\d+\s?동\s*\d+\s?호(?![가-힣])")
_ADDRESS_DETAIL = re.compile(r"\d+\s?동\s*\d+\s?호|(?:아파트|빌라|오피스텔|빌딩)\W*(?:\d.*)?$|^\W*\d{2,4}\s?-\s?\d{3,4}\W*$|^\W*\d{1,4}\s?[동호층]\W*$")

# --- 번호 ------------------------------------------------------------------------
_NUMBER_LABEL = re.compile(r"(?:주문|운송장|송장|배송|결제|등기|접수)\s?번[호흐]|주문\s?No\.?", re.IGNORECASE)
_NUMBER_TOKEN = re.compile(r"[#(\[]*(?:[A-Za-z]{0,4}[\dOIl][A-Za-z\d]*(?:[-—–_.][A-Za-z\d]+)*|[-—–_:：]|[가-힣]+번호)[)\]]*|복사(?:하기)?|[:：]")
_LONG_NUMBER = re.compile(r"(?<![\d-])\d{10,}(?!\d)")
# 긴 낱말을 글자마다 다시 훑지 않게 낱말의 처음에서만 찾는다. 바로 이어 붙은 메일 주소는 뒤쪽 반복이 같이 찾는다
_EMAIL = re.compile(r"(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+(?:[.+][\w.+-]*@[\w-]+(?:\.[\w-]+)+)*")

# --- 주문내역 캡처 주소에서만 찾는 것 ----------------------------------------------------
# 위 이름표보다 드문 말이다. 영수증 주소의 결과가 바뀌지 않게 따로 둔다
_ORDER_LABELS = re.compile(
    r"(?:(?:(?:배송|배달|상품|택배|선물|직접|대리)\s?)?(?:받(?:는|을|으실|으시는)\s?(?:분|사람|고객|이)|수령[인자]?)"
    r"|수신자|발신[인자]|송금인|보내는\s?이|(?:고객님?|회원)\s?(?:이름|성함|성명)"
    r"|(?:담당\s?)?(?:배송|배달|택배)\s?(?:기사|담당자?)님?(?!\s?(?:시\s?)?(?:요청|전달|메모|메시지|메세지))"
    r"|쿠팡\s?친구|선물하신\s?분|(?:환불|입금|가상|송금)\s?계좌|(?:개인\s?)?통관\s?(?:고유\s?)?(?:부호|번호)|(?:[가-힣]{2,4}\s?)?아이디|생년월일)"
    r"\s?(?:명|이름|성함|정보|번호)?(?=\s|[:：(]|$)"
)
# 아이디를 부르는 말 (gildong123님)
_ORDER_ID = re.compile(r"(?<![A-Za-z]\s)(?<![A-Za-z\d가-힣])[A-Za-z][A-Za-z\d_.*-]{2,29}(?=\s?님)")
_COURIER_NUMBER = re.compile(r"([가-힣A-Za-z]{1,8}(?:택배|통운))\s+(?=\d[\d-]{8,})")
# 칸 맨 앞에 있고 "번호"라는 말이 없는 주문번호와 송장번호 (주문ID 12345678, 송장 1234-5678-9012). 주문한 날은 번호로 보지 않는다
_BARE_NUMBER_LABEL = re.compile(
    rf"(?:^|(?<=\s\s))(?:주문|운송장|송장)\s?(?:ID|아이디|코드)?\s{{0,3}}[:：]?\s{{0,3}}(?!{_DAY}(?![-\d])|{_COMPACT_DAY}(?!-\d)|\d{{2}}-\d{{2}}-\d{{2}}(?![-\d]))(?=[A-Za-z]{{0,4}}-?\d[\d-]{{6,}}(?![\d,]*\s?원))",
    re.IGNORECASE,
)
# 날짜로 시작하는 주문번호 (20261224-0001234, ORD-20261224-0001234)
_DATED_NUMBER = re.compile(r"(?<![A-Za-z\d-])(?:[A-Za-z]{1,5}-?)?20\d{6}-\d{4,}(?!\d)")
# 이름표 아랫줄에 영문이 섞여 떨어진 주문번호 (20261224ABC123)
_MIXED_NUMBER = re.compile(rf"\W*(?!(?:{_DAY}|{_COMPACT_DAY})\W*$)(?=(?:\D*\d){{3}})[A-Za-z\d][A-Za-z\d_-]{{7,}}\W*")
_POSTAL_LABEL = re.compile(r"우편\s?번호(?=\W*\d{5}(?!\d))")
_POSTAL_LINE = re.compile(r"\s*[(\[]\s?\d{5}\s?[)\]]\s*")
# 이름표 없이 적힌 공동현관 비밀번호 (현관 1234 누르세요, 도어락 1234)
_ORDER_DOOR_CODE = re.compile(
    r"(?:현관|출입|정문|후문|입구|로비|도어\s?락|택배함|무인함)\s?문?\s?(?:비밀\s?번호|비밀|비번|번호|코드|암호)?(?:은|는)?\s*[:：]?\s*[#*＊]?\d{3,8}(?!\d)"
    r"|누르(?!미)"
)
# 이름을 부르는 말 (홍길동 님의 주문이, 홍길동 회원님)
_ORDER_CALLED = re.compile(rf"(?<![가-힣*＊])(?!{_NOT_PERSON}\s?님)[가-힣*＊]{{2,4}}\s?(?:고객\s?|회원\s?)?님(?=[\s,.!~]|$|의|께|이|을|은|도|에게)")
# 아파트라는 말 없이 상표 이름만 붙은 동과 호수 (사아자이 101동 1203호)
_ORDER_UNIT = re.compile(r"^\W*(?:[가-힣A-Za-z\d]+\s*)?\d{2,4}\s?동\s*\d{1,4}\s?호(?![가-힣])")
# 줄이 바뀐 주소의 아랫줄 (사아자이 101-1203, 235 사아시티 101동). 주소 줄 바로 아래에서만 본다
_ADDRESS_TAIL = re.compile(r"(?:^|\s)\d{1,4}\s?-\s?\d{2,4}\s?호?\W*$|\d{1,4}\s?[동호]\W*$")
# 국민은행. 재료인 "은행", "국산 은행", "깐은행"과 나눈다
_BANK = re.compile(r"[가-힣A-Za-z]*[가-힣A-Za-z](?<![깐생])은행\W*")
_BIRTHDAY = re.compile(r"생년월일\W*$")
_BIRTH_DATE = re.compile(r"\W*(?:19|20)\d{2}\s?[-./년]\s?\d{1,2}\s?[-./월]\s?\d{1,2}\s?일?\W*")

# 이름표 뒤로 이만큼 빼도 품목이 안 나오면 구역이 끝난 것으로 본다
_MAX_SECTION = 8


def _is_order_capture(text: str) -> bool:
    order = sum(bool(sign.search(text)) for sign in _ORDER_SIGNS)
    receipt = sum(bool(sign.search(text)) for sign in _RECEIPT_SIGNS)
    return order > 2 * receipt


def is_plain_receipt(text: str) -> bool:
    """영수증에만 있는 말이 있고 주문내역에 나오는 말은 하나도 없는지.

    영수증 규칙(app/receipt_rules/)을 써도 되는지 볼 때 쓴다 (#282). 규칙은 주문내역 캡처로 시험한 적이 없다.
    _is_order_capture와 달리 헷갈리면 아니라고 한다. drop_delivery_info를 거치기 전 글자로 봐야 한다. 거치고 나면
    주문내역에 나오는 말이 배송 정보 줄과 같이 빠진다.
    """
    return any(sign.search(text) for sign in _RECEIPT_SIGNS) and not any(sign.search(text) for sign in _ORDER_SIGNS)


def _is_item(text: str) -> bool:
    return bool(_PRICE.search(text) or _UNIT.search(text) or _TAIL.search(text) or _BUNDLE.search(text))


def _is_price_row(line: str) -> bool:
    """윗줄이 상품 이름일 때 오는 줄 (1,500원 / 300g, 2개 / 수량 1개 / 총 2개  5,980원).

    "총 결제금액 5,980원"은 상품 가격이 아니다. 그 윗줄은 이름이나 요청사항일 수 있다.
    """
    found = re.match(r"\W*(?:\d|수량|옵션|총\s?수량|총\s?\d+\s?[개건](?!\s*(?:상품|주문|결제))|가격|판매가)", line)
    return bool(found) and _is_item(line)


def _is_ingredient(line: str) -> bool:
    """사전에 있는 재료 이름으로 끝나는 줄인지 ("국내산 양파")."""
    words = line.split()
    # 한 글자 이름(무, 배)은 낱말이 똑같을 때만 본다
    return bool(words) and (words[-1] in default_units() or any(len(name) > 1 and line.rstrip().endswith(name) for name in default_units()))


def _label(cell: str) -> str:
    """칸 맨 앞의 이름표 종류. 없으면 빈 글자다."""
    # 가린 표시([전화번호])의 글자를 이름표로 보지 않는다
    cell = _DECORATION.sub("", cell.replace(PHONE, "").replace(ADDRESS, ""))
    for kind, pattern in (("request", _REQUEST), ("place", _PLACE), ("person", _PERSON), ("contact", _CONTACT)):
        found = pattern.match(cell)
        if not found:
            continue
        rest = cell[found.end():]
        if _NOT_LABEL.match(rest):
            return ""
        # "받는 분이 좋아하는 한우 세트", "구매 고객 특별 구성 계란 30구"처럼 이어지는 말이 길면 이름표가 아니다
        if kind == "person" and ((_PARTICLE.match(rest) and len(rest) > 8) or (len(rest) > 12 and _UNIT.search(rest))):
            return ""
        # 붙여 읽은 이름(수령인홍길동)은 짧다
        if kind == "person" and re.match(r"[가-힣]", rest) and len(re.sub(r"\W.*", "", rest)) > 5:
            return ""
        return kind
    letters = re.sub(r"\s", "", cell)
    for word in _FUZZY:
        head = letters[: len(word)]
        if len(head) == len(word) and sum(a != b for a, b in zip(head, word)) == 1 and not _is_item(cell):
            return "person" if word == "받는사람" else "request"
    # 한 상자로 읽혀서 앞말과 빈칸 하나로 이어진 이름표 (2026.12.24 주문 받는사람 홍길동)
    if re.search(r"\s(?:받는\s?사람|수령인|수취인|배송지\s?변경|배송\s?요청\s?사항|공동\s?현관)(?![가-힣])", cell):
        return "person"
    return ""


def _has_value(line: str) -> bool:
    """이름표 줄에 값도 같이 적혀 있는지. "받는사람 정보", "주문자  변경"은 값이 없다."""
    if ADDRESS in line or PHONE in line:
        return True
    for cell in _CELL.split(line):
        cell = _DECORATION.sub("", cell)
        for pattern in (_REQUEST, _PLACE, _PERSON, _CONTACT):
            found = pattern.match(cell)
            if found:
                cell = cell[found.end():]
                break
        if re.search(r"[가-힣A-Za-z\d]", cell) and not _BADGE_LINE.fullmatch(cell):
            return True
    return False


def _is_asking(line: str) -> bool:
    if _PRICE.search(line):
        return False
    if _ASKING.search(line):
        return True
    return bool(_AT_DOOR.search(line)) and not _STATUS.search(line) and not _is_item(line)


def _is_order_asking(line: str) -> bool:
    """주문내역 주소에서만 더 찾는 요청하는 말과 비밀번호. 영수증 주소가 빼는 말은 여기서도 모두 뺀다."""
    if _is_item(line):
        return False
    return any(pattern.search(line) for pattern in (_ORDER_DOOR_CODE, _CLEAR_ASKING, _ORDER_CALLED, _ORDER_UNIT))


def _is_door_code(line: str) -> bool:
    if len(re.findall(r"\d", line)) < 3 or re.search(r"\d{9,}|\d,\d{3}", line) or not _CODE_WORDS.search(line):
        return False
    return not re.search(r"[가-힣A-Za-z]", _CODE_WORDS.sub("", line))


def _is_name(line: str) -> bool:
    found = _NAME_LINE.fullmatch(_DECORATION.sub("", line).strip())
    if not found:
        return False
    name = found.group(1)
    return re.sub(r"\s", "", name) not in default_units() and not re.search(_STORE_WORD, name) and not _STOP.match(name)


def _what_to_keep(line: str) -> str:
    """빼는 줄에서 남길 칸. 산 날짜, 금액, 품목으로 보이는 칸이다."""
    kept = []
    for cell in _CELL.split(line):
        if _is_asking(cell):
            continue
        total = _TOTAL.search(cell)
        day = None if _NOT_ORDER_DATE.search(line) else _KEEP_DATE.search(cell)
        if total:
            kept.append(total.group(0))
        elif day:
            kept.append(day.group(0).strip())
        elif _PRICE.fullmatch(cell.strip()) or (_is_item(cell) and not _label(cell) and not _NAME_NIM.search(cell)):
            kept.append(cell)
    return "  ".join(kept)


def _strip_number(text: str) -> tuple[str, bool]:
    """맨 앞에 이어지는 번호 조각과 "복사" 버튼을 지운다. (남은 글자, 번호를 지웠는지)."""
    found = False
    while True:
        text = text.lstrip()
        token = text.split(maxsplit=1)[0] if text else ""
        if not token or re.match(_DAY + r"(?![-\d])", text) or not _NUMBER_TOKEN.fullmatch(token):
            return text, found
        found = found or bool(re.search(r"\d|번호", token))
        text = text[len(token):]


def _remove_numbers(lines: list[str], always: bool) -> list[str]:
    """주문번호와 운송장번호를 지운다. 번호가 이름표 아래로 떨어져도 세 줄까지 본다."""
    result = []
    waiting = 0
    for line in lines:
        original = line
        line = _EMAIL.sub("", line)
        if always:
            line = _DATED_NUMBER.sub("", line)
        label = _NUMBER_LABEL.search(line)
        if label:
            rest, found = _strip_number(line[label.end():])
            line = f"{line[: label.start()].rstrip()}  {rest}".strip()
            # 번호가 다음 줄로 이어지기도 한다
            waiting = 1 if found else 3
        elif waiting:
            waiting -= 1
            if always and _MIXED_NUMBER.fullmatch(line) and not _is_item(line):
                continue
            if not (always and re.match(r"\W*\d+\s?(?:ml|k?g)", line, re.IGNORECASE)) and re.match(r"\W*[A-Za-z]{0,4}\d[\d\s—–_-]{3,}(?![\d.,]*\s?(?:원|개))", line) and not re.match(
                rf"\W*(?:{_DAY}(?![-\d])|{_COMPACT_DAY})", line
            ):
                line, _ = _strip_number(line)
        # 이름표가 없어도 이렇게 긴 숫자는 품목을 읽는 데 쓰지 않는다. 맨 앞이 날짜면 날짜는 남긴다
        line = _LONG_NUMBER.sub("", line)
        if line == original or line.strip():
            result.append(line)
    return result


def drop_delivery_info(masked_text: str) -> str:
    """주문내역 캡처면 배송 정보와 주문번호를 뺀다. 아니면 배송 정보가 분명한 줄만 뺀다.

    masked_text는 mask_personal_info를 거친 글자여야 한다.
    """
    if not _is_order_capture(masked_text):
        return _drop_clear_lines(masked_text)
    return _drop(masked_text)


def drop_order_delivery_info(masked_text: str) -> str:
    """배송 정보와 주문번호를 항상 뺀다. 사용자가 주문내역 캡처라고 고른 사진에만 쓴다.

    화면이 잘려 주문내역으로 볼 말이 없거나 카드 전표가 같이 찍혀도 이름과 비밀번호가 남지 않는다.
    masked_text는 mask_personal_info를 거친 글자여야 한다.
    """
    lines = _remove_birth_dates([_mark_order_labels(line) for line in masked_text.split("\n")])
    return _drop("\n".join(lines), always=True)


def _remove_birth_dates(lines: list[str]) -> list[str]:
    """이름표 아래로 떨어진 생년월일을 지운다. 그대로 두면 주문한 날로 읽힌다. 세 줄까지 보고 첫 날짜만 지운다."""
    result = []
    waiting = 0
    for line in lines:
        if waiting and _BIRTH_DATE.fullmatch(line):
            waiting = 0
            continue
        if re.search(r"주문|결제", line) or re.fullmatch(r"\W*\d{6,8}\W*", line):
            waiting = 0  # 생년월일이 이미 나왔거나(900102) 다른 날짜의 이름표다
        waiting = 3 if _BIRTHDAY.search(line) else max(waiting - 1, 0)
        result.append(line)
    return result


def _mark_order_labels(line: str) -> str:
    """주문내역 주소에서만 찾는 이름표를 _drop이 아는 말로 바꾼다. 상품으로 보이는 칸은 건드리지 않는다."""
    line = _ORDER_ID.sub(MEMBER_NAME, line)
    line = _COURIER_NUMBER.sub(r"\1  운송장번호 ", line)
    line = _BARE_NUMBER_LABEL.sub("주문번호 ", line)
    line = _POSTAL_LABEL.sub("배송지", line)
    parts = re.split(r"(\s{2,}|\s*[|｜]\s*)", line)  # 짝수 번째가 칸, 홀수 번째가 칸 사이다
    for index in range(0, len(parts), 2):
        cell = _DECORATION.sub("", parts[index])
        found = _ORDER_LABELS.match(cell)
        if found and not _is_item(cell) and not _NOT_LABEL.match(cell[found.end():]):
            # 생년월일은 말을 남겨 둔다. 지우면 _what_to_keep이 주문 날짜로 본다
            birthday = " 생년월일" if found.group().startswith("생") else ""
            parts[index] = f"주문자{birthday}{cell[found.end():]}"
    return "".join(parts)


def _drop(masked_text: str, always: bool = False) -> str:
    """always는 주문내역 캡처 주소에서만 켠다. 영수증 주소의 결과가 바뀌지 않게, 더 넓게 빼는 규칙을 여기로 나눈다."""
    lines = _remove_numbers(masked_text.split("\n"), always)
    dropped = [False] * len(lines)
    contact = [False] * len(lines)

    left = 0  # 구역이 앞으로 몇 줄까지 이어질 수 있는지. 0이면 구역 밖이다
    waiting_name = False  # 이름표에 값이 없어서 다음 줄이 이름일 차례

    def is_product_above(following: str) -> bool:
        if not always:
            return _is_price_row(following)
        # "총 결제금액 5,980원"은 상품 가격이 아니다. 그 윗줄은 이름이나 요청사항일 수 있다. "총 2개  5,980원"은 상품 가격이다
        text = _DECORATION.sub("", following)
        if re.match(r"총\s?\d+\s?[개건](?!\s*(?:상품|주문|결제))|(?:옵션|수량)\s*[:：\d]", text):
            return True
        return _is_price_row(following) and not _STOP.match(text)

    for index, line in enumerate(lines):
        following = lines[index + 1] if index + 1 < len(lines) else ""
        labels = {_label(cell) for cell in _CELL.split(line)} - {""}
        marked = ADDRESS in line or PHONE in line
        if labels:
            dropped[index] = contact[index] = True
            if labels != {"contact"}:
                empty = not _has_value(line)
                waiting_name = "person" in labels and empty
                # 요청사항은 값이 있어도 아랫줄로 이어진다. 이름과 주소는 값이 없을 때만 아랫줄을 본다
                left = _MAX_SECTION if "request" in labels else 3 if empty else 0
            continue
        if marked:
            # 가게 이름과 전화번호가 같이 있는 줄은 가게 이름을 읽을 때 쓴다
            contact[index] = True
            dropped[index] = not re.search(_STORE_WORD, _HOME.sub("", line.replace(ADDRESS, ""))) and not _PRICE.search(line)
            continue
        if _is_asking(line) or _is_door_code(line) or _NAME_NIM.search(line) or _UNIT_NUMBER.match(line):
            dropped[index] = True
            continue
        if always and (_POSTAL_LINE.fullmatch(line) or _is_order_asking(line)):
            dropped[index] = True
            continue
        if index and dropped[index - 1] and _ONLY_NUMBER.fullmatch(line):
            dropped[index] = True
            continue
        if not left or not line.strip():
            continue
        name_here = waiting_name and _is_name(line)
        waiting_name = False
        is_product = _is_item(line) or is_product_above(following) or (_is_ingredient(line) and not (always and _BANK.fullmatch(line)))
        if not name_here and (is_product or _DATE.search(line) or _STOP.match(_DECORATION.sub("", line))):
            left = 0
            continue
        dropped[index] = True
        left -= 1

    # 이름표 없이 이름, 전화번호, 주소가 이어지는 화면. 연락처 줄의 바로 위와 아래만 본다
    for index in range(len(lines) - 1, -1, -1):
        line = lines[index]
        if dropped[index] or _is_item(line) or _DATE.search(line):
            continue
        above = index + 1 < len(lines) and contact[index + 1]
        below = index > 0 and contact[index - 1]
        following = lines[index + 1] if index + 1 < len(lines) else ""
        short = _SHORT_WORD.fullmatch(line)
        is_name = _is_name(line) and not (below and not above and is_product_above(following))
        if above and short and not is_name:
            # 이름은 전화번호 위에 온다. 흔하지 않은 성씨도 있어서 짧은 말이면 이름으로 본다
            is_name = not (_is_ingredient(line) or re.search(_STORE_WORD, line) or _STOP.match(short.group(1)))
        if always and is_name and index + 1 < len(lines) and dropped[index + 1]:
            # 전화번호와 주소가 잘려서 이름이 이름표 없는 요청사항 바로 위에 온 화면
            dropped[index] = True
        if (above or below) and (is_name or _BADGE_LINE.fullmatch(line) or _ADDRESS_DETAIL.search(line)):
            dropped[index] = contact[index] = True
    for index in range(1, len(lines)):
        if not contact[index - 1] or dropped[index] or _is_item(lines[index]):
            continue
        if _ADDRESS_DETAIL.search(lines[index]) or (always and _ADDRESS_TAIL.search(lines[index])):
            dropped[index] = contact[index] = True

    result = []
    for line, gone in zip(lines, dropped):
        kept = _what_to_keep(line) if gone else line
        if kept or not gone:
            result.append(kept)
    return "\n".join(result)


# --- 영수증처럼 보이는 글자 -----------------------------------------------------------
# 마트 영수증에는 나오지 않는 말만 본다. "주문번호 12", "비밀번호 입력", "구매자 보관용", "배달 문의"는 영수증에도 찍힌다
_ALWAYS_PERSON = re.compile(r"(?:^|\s)(?:받\s?[는으]|보[내낸]|수[령취하신]|배송|공동)")
_ALWAYS_REQUEST = re.compile(
    r"(?:(?:배송|배달|주문|기사님?|라이더|가게)\s?(?:시\s?)?)?(?:요청\s?사항|전달\s?사항|메모|메시지|메세지)|남기실\s?말씀|공[동용]|안심"
    r"|(?:현관|출입|정문)\s?(?:문\s?)?(?:비밀|비번|번호|방법|코드)"
)
_CLEAR_ASKING = re.compile(
    r"(?:문|현관|집)\s?앞.{0,12}(?:놔|놓|두[고세시]|부탁|주세요)|경비실(?!\s?옆)|초인종|(?<![가-힣])벨.{0,6}(?:누르|눌러)|부재\s?시|두드[려리]|세대\s?호출"
    r"|(?:현관|출입)(?:문)?\s?(?:비밀\s?번호|비번|번호)?\s*[:：]?\s*[#*＊]?\d{3,}|(?<![가-힣\d])종\s?\d{3,}|(?:누르|누른|눌러)\S*\s.*(?:들어|올라)오"
)
_NOTICE = re.compile(r"보관|확인용|부담|서명|문의|안내|불가|가능|이상|이하|입력|오류|분실|감사|필요|생략|님께|귀하")
_CODE_LINE = re.compile(r"\s*#\s?\d{3,8}[#*＊]?\s*")
# 요청사항 아래로 이어진 말. 상품 이름은 이렇게 끝나지 않는다
_SENTENCE = re.compile(r"(?:요|니다|세요|어서|아서|해서|니까|는데|이라|려고|까지)[\s.,!~^]*$|(?:요|니다)[.!~]")
_ORDER_NUMBER = re.compile(r"(?:주문|운송장|송장|배송)\s?번[호흐]|주문\s?No\.?", re.IGNORECASE)


def _is_receipt_cell(cell: str) -> bool:
    """이름표 옆에 있어도 남길 칸. 가게 이름, 승인번호, 품목 같은 것이다."""
    return bool(re.search(_STORE_WORD, _HOME.sub("", cell)) or any(sign.search(cell) for sign in _RECEIPT_SIGNS))


def _is_clear(line: str, following: str) -> bool:
    """이 줄 하나만 보고 배송 정보라고 할 수 있는지."""
    if _CLEAR_ASKING.search(line) and not _PRICE.search(line) and not _TAIL.search(line):
        return True
    if _NAME_NIM.search(line.replace(MEMBER_NAME, "")) and re.search(r"주문|배송|배달|도착", line) and not _is_item(line):
        return True
    cells = _CELL.split(line)
    for index, cell in enumerate(cells):
        kind = _label(cell)
        name = _DECORATION.sub("", cell)
        value = "  ".join(cells[index:])
        if kind == "person":
            if _ALWAYS_PERSON.search(name):
                return True
            # 이름, 성명, 예금주는 회원이나 가게 이야기일 수 있어서 이것만으로는 보지 않는다
            if re.match(r"주문|구매", name) and not _NOTICE.search(value) and (_has_value(value) or _is_name(following)):
                return True
        elif kind == "place" and not _NOTICE.search(value):
            return True
        elif kind == "request":
            if _TAIL.search(line) and not re.search(r"현관|출입|비밀|비번", line):
                continue  # "배송 메시지 카드  1  500"은 품목이다
            if _ALWAYS_REQUEST.match(name) or re.match(r"(?:비밀\s?번호|비번)\W*\d{3,}", name + value[len(cell):]):
                return True
            if not name.startswith("비") and not _NOTICE.search(value):
                return True
    return False


def _keep_cells(line: str) -> str:
    """빼는 줄에서 남길 칸. _what_to_keep이 남기는 것에 가게 이름과 승인번호 칸을 더한다."""
    kept = [
        cell if _is_receipt_cell(cell) and not _label(cell) and not _CLEAR_ASKING.search(cell) else _what_to_keep(cell)
        for cell in _CELL.split(line)
    ]
    return "  ".join(cell for cell in kept if cell)


def _remove_order_numbers(lines: list[str]) -> list[str]:
    """긴 주문번호와 운송장번호만 지운다. "주문번호 12"처럼 짧은 것은 가게에서 부르는 번호라 둔다."""
    result = []
    waiting = 0
    for line in lines:
        label = _ORDER_NUMBER.search(line)
        start = label.end() if label else 0
        if label or waiting:
            rest, _ = _strip_number(line[start:])
            number = line[start:][: len(line[start:].rstrip()) - len(rest.rstrip())]
            # 이름표만 있으면 번호는 아래에 있다. "주문일자" 같은 다른 이름표 한 줄은 건너뛴다
            waiting = (2 if not re.search(r"\d", number) and not rest else 0) if label else 0 if re.search(r"\d", line) else waiting - 1
            if len(re.findall(r"[A-Za-z\d]", number)) >= 8:
                line = f"{line[: label.start()].rstrip() if label else ''}  {rest}".strip()
                if not line:
                    continue
        result.append(line)
    return result


def _drop_clear_lines(masked_text: str) -> str:
    """영수증처럼 보이는 글자에서 배송 정보가 분명한 줄만 뺀다. 그런 줄이 없으면 그대로 돌려준다."""
    lines = _remove_order_numbers(masked_text.split("\n"))
    after = [*lines[1:], ""]
    dropped = [_is_clear(line, following) for line, following in zip(lines, after)]
    if not any(dropped):
        return "\n".join(lines)

    is_receipt = any(sign.search(masked_text) for sign in _RECEIPT_SIGNS)
    left = 0  # 아래로 몇 줄까지 더 볼지. 0이면 보지 않는다
    in_request = need_value = False
    for index, line in enumerate(lines):
        kinds = {_label(cell) for cell in _CELL.split(line)} - {"", "contact"}
        if dropped[index] or (kinds and not _NOTICE.search(line)):
            # 분명한 줄이 하나라도 있으면 이름, 성명 같은 약한 이름표도 뺀다
            dropped[index] = True
            if kinds:
                need_value, in_request = not _has_value(line), "request" in kinds
                left = _MAX_SECTION if in_request else 3 if need_value or "place" in kinds else 0
            continue
        # 이미 가린 회원 이름 줄은 영수증 것이라 둔다
        called = _NAME_NIM.search(line.replace(MEMBER_NAME, "")) and not _is_item(line)
        marked = ADDRESS in line or PHONE in line
        if marked and (index > 2 or not is_receipt):
            called = called or _is_name(_CONTACT.sub("", line.replace(ADDRESS, "").replace(PHONE, "")))
        one_number = index > 0 and dropped[index - 1] and len(re.findall(r"\d+", line)) == 1
        if called or _CODE_LINE.fullmatch(line) or _UNIT_NUMBER.match(line) or (
            one_number and (_ONLY_NUMBER.fullmatch(line) or _is_door_code(line))
        ):
            dropped[index] = True
            continue
        if not left or not line.strip():
            continue
        left -= 1
        following = lines[index + 1] if index + 1 < len(lines) else ""
        # 이름표만 있으면 다음 줄이 값이다. 배송지는 주소와 전화번호 사이에 이름이 끼기도 한다
        name_place = not in_request and (need_value or ADDRESS in following or PHONE in following)
        price_below = _is_price_row(following) and not _STOP.match(_DECORATION.sub("", following))
        # "신라면" 아래 "1,500  1  1,500"이 오면 이름이 아니라 품목이다
        is_name = name_place and (not price_below or "개" in following) and (_is_name(line) or bool(re.fullmatch(r"\W*[A-Za-z]{2,20}\W*", line)))
        is_request = in_request and not price_below and (_is_asking(line) or bool(_SENTENCE.search(line)))
        is_product = not is_name and not is_request and (_is_item(line) or price_below or _is_ingredient(line))
        if is_product or _is_receipt_cell(line) or _DATE.search(line) or _STOP.match(_DECORATION.sub("", line)):
            left = 0
        elif in_request:
            # 영수증은 아래에 품목이나 안내가 바로 이어진다. 값이 올 첫 줄과 말로 끝나는 줄만 뺀다
            dropped[index] = (need_value and bool(re.search(r"[가-힣]", line))) or is_request
            left = left if dropped[index] else 0
        elif marked or _label(line) == "contact":
            # 이름표만 먼저 줄줄이 나오고 값이 뒤에 오는 화면이 있다
            dropped[index] = True
            continue
        else:
            dropped[index] = is_name or bool(_ADDRESS_DETAIL.search(line)) or (name_place and bool(_SHORT_WORD.fullmatch(line)))
            left = left if dropped[index] else 0
        need_value = False

    # 이름, 전화번호, 주소가 이름표 없이 요청사항 바로 위에 있는 화면. 영수증 맨 위는 가게 이름이라 둔다
    for index in range(len(lines) - 2, 2 if is_receipt else -1, -1):
        line, below = lines[index], lines[index + 1]
        if dropped[index] or not dropped[index + 1] or _is_item(line) or _is_receipt_cell(line):
            continue
        marked = ADDRESS in line or PHONE in line
        # "신라면"처럼 이름 모양인 품목이 있어서, 영수증이면 바로 아래가 주소나 전화번호일 때만 이름으로 본다
        dropped[index] = marked or (_is_name(line) and (not is_receipt or ADDRESS in below or PHONE in below))

    result = []
    for line, gone in zip(lines, dropped):
        kept = _keep_cells(line) if gone else line
        if kept or not gone:
            result.append(kept)
    return "\n".join(result)
