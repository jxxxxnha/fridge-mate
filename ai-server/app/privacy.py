"""영수증 글자의 개인정보 가리기 (#78, #127).

PaddleOCR이 읽은 영수증 글자를 LLM에 보내기 전에 카드번호, 전화번호, 회원번호, 회원 이름, 주소와
가게 대표자·계산원 이름, 계좌번호를 가린다
(설계 문서 4장 개인정보와 사진 보관). 가린 자리에는 무엇을 가렸는지 남겨서,
LLM이 그 줄을 품목으로 착각하지 않게 한다.

품목 이름, 수량, 가격, 가게 이름, 구매일은 인식에 필요하니 건드리지 않는다.
그래서 숫자만 보고 가리지 않고, 모양이 분명하거나 같은 줄에 "카드번호", "TEL" 같은 말이 있을 때만 가린다.
예를 들어 바코드(13자리)나 사업자번호(123-45-67890), 승인번호는 그대로 둔다.

OCR(app/ocr.py)은 같은 줄의 칸을 빈칸 두 개로 잇는다. 번호 하나가 상자 여러 개로 나뉘면 번호 가운데에도
빈칸 두 개가 들어간다. 그래서 번호 안의 이음매는 빈칸 두 개까지 본다.

줄 단위로 보되, OCR에서 나뉜 주소와 회원 이름·번호, 이름표("카드번호")와 값이 따로 떨어진 줄은 이웃 줄도 확인한다.

규칙은 두 번에 나눠 돈다. 번호 전체를 찾는 규칙(_mask_line)이 먼저 돌고, 남은 이름과 번호 조각을 찾는
규칙(_mask_rest)이 그 결과에 덧붙여 가린다. 순서를 바꾸면 번호 앞부분만 먼저 가려져 뒷자리가 남는다.
"""

import re
from collections.abc import Callable

CARD = "[카드번호]"
PHONE = "[전화번호]"
MEMBER = "[회원번호]"
MEMBER_NAME = "[회원이름]"
ADDRESS = "[주소]"
# 가게 쪽 사람(대표자, 계산원)의 이름과 가게 계좌번호
STAFF_NAME = "[이름]"
ACCOUNT = "[계좌번호]"

# 숫자 앞뒤에 다른 영문·숫자가 붙어 있으면 더 긴 번호(바코드 등)의 일부로 본다.
# 한글은 OCR이 빈칸을 빼먹고 붙여 읽을 때가 많아서("카드번호1234-…") 막지 않는다
_START = r"(?<![A-Za-z\d*＊∗])"
_END = r"(?![A-Za-z\d*＊∗])"
# 영수증에는 가운데 자리가 * 나 X로 가려져 나오는 번호가 많다
_D = r"[\d*＊∗xX×]"
# OCR은 -를 _로 읽기도 한다
_DASH = r"[-‐‑‒–—−_]"
_MASK = re.compile(r"[*＊∗]")
# X는 "바코드x2"(수량)와 헷갈리지 않게 두 개 이상 이어질 때만 가림 글자로 본다
_CARD_MASK = re.compile(r"[*＊∗]|[xX×]{2}")
# 번호 안의 이음매. "1500 -500"(가격과 할인)을 번호로 보지 않게, 앞에만 빈칸이 있는 -는 넣지 않는다
_TIGHT_DASH = rf"(?:{_DASH}\s{{0,2}}|\s{{1,2}}{_DASH}\s{{1,2}})"

# 번호를 찾다가 만나면 건너뛸 것: 구매일, 사업자번호, 쉼표가 있는 금액
_DATE = r"(?:20)?\d{2}[-./](?:0?[1-9]|1[0-2])[-./](?:0?[1-9]|[12]\d|3[01])"
_TIME = r"\d{1,2}:\d{2}(?::\d{2})?"
# 날짜와 시각은 붙여 읽힐 때도 있다 (2026-12-1014:23)
_KEEP = rf"(?:{_DATE}(?:\s*{_TIME}|(?![-\d]))|\d{{3}}-\d{{2}}-\d{{5}}(?!\d)|\d{{1,3}}(?:,\d{{3}})+(?!\d))"

# 붙여 쓴 날짜와 시각 (20261210, 20261210142355)
_COMPACT_DATE = re.compile(r"20\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?:\d{4}|\d{6})?")


def _spaced(word: str) -> str:
    """글자 사이를 벌려 쓴 이름표도 찾는다 ("카 드 번 호", "전  화")."""
    return r"\s{0,2}".join(word)


# --- 회원번호 ------------------------------------------------------------------
# 이 말이 있는 줄의 긴 번호는 회원번호로 본다. 포인트 카드 번호도 카드 모양이라 카드번호보다 먼저 본다
_MEMBER_NUMBER_LABEL = (
    rf"(?:{_spaced('회원')}|조합원|{_spaced('고객')}|멤버[십쉽]|{_spaced('포인트')}|{_spaced('적립')})\s{{0,2}}(?:카드\s{{0,2}})?"
    rf"(?:{_spaced('번호')}|코드|ID|No\.?)"
)
_MEMBER_WORDS = (
    _MEMBER_NUMBER_LABEL
    + rf"|{_spaced('회원')}\s{{0,2}}(?:카드|[:：])|객\s{{0,3}}[:：]|멤버[십쉽]|포인트\s{{0,2}}카드|적립\s{{0,2}}카드"
    r"|엘\s?포인트|GS\s?&?\s?POINT|OK\s{0,2}캐[쉬시]백|L\.?\s{0,2}POINT|CJ\s{0,2}ONE|해피\s{0,2}포인트|신세계\s{0,2}포인트"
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
# 사업자번호와 모양이 같아도 이름표 바로 뒤에 오면 회원번호다
_MEMBER_LABELED_DASHED = re.compile(
    rf"({_MEMBER_NUMBER_LABEL}\s*[:：.]?\s*)\d{{3}}-\d{{2}}-\d{{5}}(?!\d)", re.IGNORECASE
)
_MEMBER_NUMBER_WORD = re.compile(rf"{_spaced('번호')}|카드|코드|ID|No", re.IGNORECASE)
_MEMBER_NAME_LABEL = re.compile(
    rf"((?:{_spaced('회원')}|{_spaced('고객')})\s*(?:이름|성명|명)(?:\s*[:：]\s*|\s+))[A-Za-z가-힣*＊∗]+"
)

# "고 객 : 가나다(12345678)". OCR이 "고"를 다른 글자로 읽을 때가 많아서 "객"만 보고 찾는다
_CUSTOMER_NAME = re.compile(
    r"((?:객|회\s{0,2}원|성\s{0,2}명)\s{0,2}님?\s{0,3}[:：;]\s*)(?=[*＊∗]*[A-Za-z가-힣])[A-Za-z가-힣*＊∗]{2,}(?![\d*＊∗])"
)
# 쌍점이 안 읽혔으면 뒤에 괄호 속 번호가 있을 때만 이름으로 본다
_CUSTOMER_NAME_NO_COLON = re.compile(r"(객\s{1,3})[가-힣*＊∗]{2,5}(?=\s*\(\s*\d{6,})")
_NUMBER_AFTER_NAME = re.compile(rf"({re.escape(MEMBER_NAME)}\s*\(\s*)[A-Za-z\d*＊∗](?:{_M}|{_DASH}|\s(?!\s*\d+,)){{3,}}")
# 이름과 일부 가린 회원번호만 있는 줄 (Ga**Na (1234-56**-**7890)). OCR이 번호 가운데를 빼먹기도 하고
# 이름과 번호를 잘게 나누거나 -를 쉼표로 읽기도 한다 (Ga**  Na  (1234-  -56**-**  ,  7890)). 쉼표 뒤 세 자리는 금액이다
_MEMBER_NAME_NUMBER_LINE = re.compile(
    r"^(\s*)(?!.*카드)(?:[A-Za-z가-힣\d*＊∗]{2,}|(?=[A-Za-z\s]*[*＊∗])(?=[^(]*\([^)]*[-‐‑‒–—−_])[A-Za-z*＊∗]{1,8}(?:\s{1,2}[A-Za-z*＊∗]{1,8}){1,3})"
    r"(\s*\()(?=[^)]*[*＊∗])(?:[\d*＊∗xX×~‐‑‒–—−_\s-]|,(?!\d{3}(?!\d))|(?<=\s)\.(?=\s)){8,}(\)?\s*)$"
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
_CARD_PREFIX_WITH_APPROVAL = re.compile(_START + r"\d{4}[*＊∗](?:\s{0,2}[*＊∗]){1,11}(?=\s*\(\d{6,10}\))")
# 일부 포인트 영수증은 회원 이름과 괄호 속 회원번호를 적립포인트 바로 위에 인쇄한다.
_MEMBER_POINT_LINE = re.compile(rf"^(\s*)([A-Za-z가-힣\d*＊∗]+)(\s*\()({_OCR_CARD_NUMBER})(\))")
# 붙여 쓴 13~19자리. 바코드와 길이가 같아서 *가 있거나 카드라는 말이 있는 줄에서만 본다
_CARD_RUN = re.compile(_START + rf"{_D}{{13,19}}" + _END)
# 숫자 묶음이 이어진 덩어리. 이 안에서 카드번호가 되는 구간을 찾는다 (_mask_card_groups).
# OCR은 -를 _, ~, . 같은 글자로 읽기도 한다
_CARD_GAP = r"(?:\s{0,2}[-‐‑‒–—−_~=.·]\s{0,2}|\s{1,2})"
_CARD_CHAIN = re.compile(
    rf"(?P<keep>(?<!\d){_KEEP})|{_START}{_D}+(?:{_CARD_GAP}(?!{_KEEP}){_D}+)+{_END}"
)
_CARD_GROUP = re.compile(rf"{_D}+")
# "카드번호" 바로 뒤에 오는 번호는 일부만 읽혔어도 가린다
_CARD_LABELED = re.compile(rf"({_CARD_LABEL}\s*[:：.]?\s*)(?!{_KEEP}){_D}(?:{_D}|{_DASH}){{5,}}(?:\s{{0,3}}{_DASH}\s{{0,3}}\d{{3,4}}(?<!00)(?![\d,.*＊∗×«»※±]))?")

# "카드번호" 바로 뒤에서 빈칸으로 나뉜 앞자리 (카드번호: 5678  12, 카드번호: 5678  1234). 옆 칸의 승인번호는 8자리가 넘는다
_CARD_LABELED_SPLIT = re.compile(
    rf"({_CARD_LABEL}\s*[:：.]?\s*)(?!{_KEEP})(\d{{4}}(?:\s{{1,3}}\d{{2,4}}(?![\d,.:/]|{_DASH})){{0,3}})(?![\d,.:/]|{_DASH})"
)
# "카드번호" 뒤에서 빈칸이 넓게 벌어져 뒤쪽만 가려지고 남은 앞 네 자리 (카드번호:   5670   [카드번호])
_CARD_LABELED_LEAD = re.compile(rf"({_CARD_LABEL}\s*[:：.]?\s*)\d{{4}}(?:\s|{_DASH}){{1,4}}(?={re.escape(CARD)})")
# 인쇄된 이름표가 [카드번호]인 줄은 가림 표시(CARD)와 똑같이 생겨서, 이미 가린 번호로 보고 지나치게 된다.
# 그래서 가리는 동안에는 "카드번호:"로 바꿔 두고 끝나면 되돌린다 (mask_personal_info)
_CARD_PRINTED = re.compile(rf"[\[(<{{]?\s?{_CARD_LABEL}\s{{0,2}}[\])>}}](?:\s{{0,3}}[:：.])?")
_CARD_PRINTED_AS = "\ue000카드번호:"

# --- 전화번호 ------------------------------------------------------------------
_PHONE_KEYWORDS = re.compile(
    rf"(?<![A-Za-z])TEL|(?<![A-Za-z.])T\s?[.:](?!\s?[A-Za-z])|☎|{_spaced('전화')}|연락처|(?<![A-Za-z])H\.?\s?P(?![A-Za-z])|휴대폰|핸드폰|FAX|(?<![A-Za-z.])F\s?[.:](?!\s?[A-Za-z])|고객\s{{0,2}}센터|콜\s{{0,2}}센터|대표|문의",
    re.IGNORECASE,
)
# "TEL02-123-4567"처럼 이름표에 붙은 번호는 영문 뒤에 와도 전화번호다
_PHONE_START = rf"(?:{_START}|(?i:(?<=TEL)|(?<=FAX)|(?<=HP)|(?<=\bT)|(?<=\bF)))"
# 전화번호 안의 이음매. 첫 번째는 "01  -500"(줄 번호와 할인)과 헷갈리지 않게 좁게 본다
_PHONE_SEP = rf"(?:[-‐‑‒–—−_~.)]\s{{0,2}}|\s{{1,2}}{_DASH}\s{{1,2}})"
_PHONE_SEP_NEXT = r"\s{0,2}[-‐‑‒–—−_~.…·]\s{0,2}"
_PHONE_SEP_LOOSE = r"\s{0,2}[-‐‑‒–—−_~.)]?\s{0,2}"
# OCR은 맨 앞 0을 O로, 1을 I나 l로 읽기도 한다
_MOBILE_PREFIX = r"\(?[0Oo][1Il][016789]"
_AREA_PREFIX = r"\(?[0Oo](?:5\d{2}|\d{1,2})"
# 휴대폰은 모양이 분명해서 어느 줄에서나 가린다 (010-1234-5678, 010 12** 5678, (010)1234-5678).
# 구분자 없이 붙여 쓴 것은 상품 코드와 헷갈려서 지금 쓰는 010 + 8자리만 본다 (01012345678, 010****5678)
_MOBILE = re.compile(
    _PHONE_START
    + rf"(?:{_MOBILE_PREFIX}(?:{_PHONE_SEP}|\s){_D}{{3,4}}{_PHONE_SEP_LOOSE}{_D}{{4}}"
    rf"|010\s{{1,2}}{_D}{{4}}{_PHONE_SEP_LOOSE}{_D}{{4}}"
    # 88:01012345678은 88이 떨어져 읽힌 바코드다
    rf"|(?<!88[:.;])010{_D}{{8}}|010\d{{0,2}}[*＊∗xX×]{{2,7}}\d{{0,2}}\d{{4}})"
    + _END
    # 010  1234  2026-12-10의 2026은 옆 칸의 구매일이다
    + r"(?!(?<=\s20\d{2})[-./]\d{1,2}[-./]\d)"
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
# 전화라는 말이 없어도 실제 지역번호 뒤에 -가 있으면 한쪽이 다른 칸이어도 전화번호다 (02-123  4567, 02  123-4567)
_AREA_SPLIT = re.compile(
    _PHONE_START
    + rf"0(?:2|[3-6][1-5]|[78]0)(?:{_DASH}{_D}{{3,4}}\s{{1,2}}|\s{{1,2}}{_D}{{3,4}}{_DASH}){_D}{{4}}"
    + _END
)
# 대표번호 (1588-1234 등). "1500  -  1500"(단가, 할인 없음, 금액)과 헷갈려서 빈칸이 있으면 전화라는 말이 있을 때만 본다
_SERVICE_STRICT = re.compile(_PHONE_START + rf"1[5-9]\d{{2}}{_DASH}\d{{4}}" + _END)
_SERVICE_LOOSE = re.compile(_PHONE_START + rf"1[5-9]\d{{2}}{_PHONE_SEP_LOOSE}\d{{4}}" + _END)
_PHONE_LABEL_BEFORE = re.compile(r"(?:TEL|전화|센터|문의|번호)[\s:：.)]*$", re.IGNORECASE)
# 지역번호가 빠진 번호 (TEL 123-4567). 이름표 바로 뒤에 올 때만 본다
_LOCAL_LABELED = re.compile(
    rf"((?:TEL|FAX|☎|\bT\s?[.:]|\bF\s?[.:]|{_spaced('전화')}(?:\s{{0,2}}{_spaced('번호')})?|연락처)[\s:：.)]*)"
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
# 동·읍·면·리 뒤의 번지. "우동 1", "젤리 50g", "우동  980  1  980"의 수량, 무게, 가격은 번지로 보지 않는다
_LOT = (
    r"(?:동|읍|면|리|가)\s*(?:\d+\s*-\s*\d|\d+\s*번지"
    r"|\d\s*가\s*\d|\d+\s*,?\s*(?:지하\s*)?\d+\s*[층호]"
    r"|\d{2,}(?![\d.]|\s+\d{1,3}\s+[\d,.]+\s*$|\s?(?:k?g|m?l|cc|cm|개|입|봉|팩|매|구|인|알|병|캔|종|%)))"
)
_ROAD = r"(?:로|길)\s*(?:지하\s*)?\d"
# 세종처럼 시·군·구 없이 바로 도로명이 오는 주소
_ADDRESS_SIDO_ROAD = re.compile(_ADDRESS_START + _SIDO + rf"\s+[가-힣0-9]+{_ROAD}.*")
# 시·도 없이 구·군부터 쓴 주소. "대구"는 생선 이름이기도 해서, 한 글자 + 구는 중구·동구·서구·남구·북구만 본다
_ADDRESS_NO_SIDO = re.compile(
    _ADDRESS_START
    + r"(?:[가-힣]{2,}(?:구|군|시)|[중동서남북]구)\s+(?:[가-힣]+(?:구|군|시|읍|면)\s+)*"
    + rf"[가-힣0-9]+(?:{_ROAD}|{_LOT}).*",
    re.IGNORECASE,
)
# OCR이 빈칸을 빼먹고 붙여 읽은 주소 (서울특별시가나구다라로12, 가나구다라로12)
_ADDRESS_GLUED = re.compile(
    _ADDRESS_START
    + rf"(?:{_SIDO}\s*(?:[가-힣]{{1,5}}(?:시|군|구)\s*){{1,2}}[가-힣0-9]{{1,12}}(?:{_ROAD}|{_LOT}).*"
    r"|[가-힣]{2,}(?:구|군|시)[가-힣]{1,8}(?:동|읍|면|리|가)\s?\d{1,4}\s*-\s*\d.*"
    r"|[가-힣]{2,}(?:구|군)[가-힣]{1,8}(?:로|길)\s?\d+(?:\s*번?길|\s*-\s*\d|\s*[,(]|\s+(?:지하\s*)?\d+층|\s*$).*)"
)
# 시·도, 구, 도로 이름이 깨져 읽힌 주소. "시"와 "구"가 같이 있거나 앞에 시·도까지 있으면 도로명이나 동 이름이 깨져도 주소로 본다
# 주소가 가게 이름에 붙어 있으면 가게 이름은 남긴다 (다라마트마바로12)
_ADDRESS_SHOP = r"(?:마트|마켓|슈퍼|상회|점)"
_ADDRESS_START_AFTER_SHOP = (
    rf"(?:{_ADDRESS_START}|(?<=마트)|(?<=마켓)|(?<=슈퍼)|(?<=상회)|(?<=점))(?![가-힣0-9]{{0,12}}{_ADDRESS_SHOP})"
)
_BROKEN_SIDO = r"(?:[가-힣]{2,3}[북남]도\s{0,2})?"
_ADDRESS_BROKEN = re.compile(
    _ADDRESS_START_AFTER_SHOP
    # 가나시다라구마바로1층, 가나시다라구마바보123, 경기 가나시 다라구 마바둥 123-4. "다시 우동구이 4"의 구이는 구가 아니다
    + rf"(?:{_BROKEN_SIDO}(?:{_SIDO}\s{{0,2}})?[가-힣]{{2,6}}시\s{{0,2}}[가-힣]{{1,4}}구(?!이|운|매|입|성)\s{{0,2}}"
    r"[가-힣0-9]{1,12}?(?:(?:로|길)\s?\d.*|\s?\d{1,4}(?:\s?-\s?\d{1,4})?\s*(?:번지?|[(,].*)?$)"
    # 경기도 가나시 다라부 마바로12번 (구가 깨진 것)
    r"|[가-힣]{2,4}도\s{1,2}[가-힣]{2,4}[시군]\s{1,2}[가-힣]{2,4}\s{1,2}[가-힣0-9]{1,8}(?:로|길)\s?\d.*"
    # 가나시  다라  12  마바대도123 (대로가 깨진 것)
    r"|[가-힣]{2,4}시\s{0,2}[가-힣][가-힣\d\s]{0,16}[가-힣](?<![그이제맘음뜻각말는은향분서멋절반])대[로도]\s?\d{2,4}\s*$"
    # 가나특별자지도 다시 라동 12
    r"|[가-힣]{2}특별(?:자[가-힣])?[시도]\s{1,2}[가-힣]{1,4}[시군구]\s{1,2}[가-힣].*\d.*)"
)
# 큰길 이름과 번호만 남은 줄 (가나다라 마바대로12). "그대로 100"은 도로 이름이 아니다
_ADDRESS_MAIN_ROAD_LINE = re.compile(
    _ADDRESS_START_AFTER_SHOP
    + rf"(?:(?![가-힣]{{0,8}}{_ADDRESS_SHOP})[가-힣]{{2,8}}\s{{1,2}}){{0,2}}(?![가-힣]{{0,8}}{_ADDRESS_SHOP})[가-힣]{{2,6}}(?<![그이제맘음뜻각말는은향분서멋절반])대로\s?\d{{2,4}}\s*$"
)
# 전화번호 바로 앞에 도로명만 있는 주소 (다라마트 마바로 12  TEL). 전화번호를 가린 뒤에 본다
_ADDRESS_BEFORE_PHONE = re.compile(
    _ADDRESS_START_AFTER_SHOP
    + r"[가-힣0-9]{1,12}(?:로|길)\s?\d{1,4}(?:\s?-\s?\d{1,4}|번길\s?\d{1,4})?"
    r"(?=\s{0,3}(?:(?i:TEL)|T\s?[.:)](?!\s?[A-Za-z])|☎|전화|\[전화번호\]))"
)
# 줄 끝이 쉼표 있는 금액이면 품목 줄이다
_ITEM_TAIL = re.compile(r"\s[-−]?\d{1,3}(?:[,.]\d{3})+\s*원?\s*$")

# 주소가 여러 줄로 나뉜 경우
# 도로명 주소의 '…번'에서 줄이 잘리면 다음 줄에 '길 12'만 남기도 한다.
_ADDRESS_UNFINISHED = re.compile(r"\d+\s*번\s*$")
# '길'이 안 읽히고 번호만 남을 때도 있다 (12,1)
_ADDRESS_CONTINUATION = re.compile(r"^\s*[가-힣]?\s*\d{1,4}(?:\s?[,-]\s?\d{1,2})?\s*층?\s*$")
# 괄호를 열고 줄이 잘린 주소의 다음 줄 (다라동)1층)
_ADDRESS_OPEN_PAREN = re.compile(r"[(（]\s*$")
_ADDRESS_CLOSE_PAREN = re.compile(r"^\s*[가-힣A-Za-z0-9\s,]{1,20}\).{0,10}$")
# 도로명이나 번지까지 나왔으면 주소의 뼈대는 끝난 것이다
_ADDRESS_NUMBERED = re.compile(rf"[가-힣0-9](?:{_ROAD}|(?:동|읍|면|리|가)\s*\d)")
# 뼈대가 끝나지 않은 주소의 다음 줄 (서울특별시 가나구 / 다라로 12)
_ADDRESS_REST = re.compile(
    r"^\s*(?:[가-힣]+(?:시|군|구|읍|면)\s+)*[가-힣0-9]+"
    rf"(?:{_ROAD}|{_LOT}|(?:로|길|동|읍|면|리|가)\s.*\d\s*(?:동|층|호|번지))"
)
# 동 이름이나 도로 이름에서 줄이 끝난 주소의 다음 줄 (123-45, 67번지)
_ADDRESS_NAME_END = re.compile(r"[가-힣0-9](?:로|길|동|읍|면|리|가)\s*$")
_ADDRESS_LOT_LINE = re.compile(r"^\s*(?:\d{1,4}\s*-\s*\d{1,4}(?!\d)|\d{1,4}\s*번)")
# 도로 이름에서 끝났으면 건물 번호만 있는 줄도 본다 (12, 12, 3층)
_ADDRESS_ROAD_END = re.compile(r"[가-힣0-9](?:로|길)\s*$")
_ADDRESS_BUILDING_LINE = re.compile(
    r"^\s*(?:지하\s*)?\d{1,4}(?:\s*$|\s*,(?!\d{3})|\s*\(|\s+(?:지하\s*)?\d+\s*[층호])"
)
# 주소 다음 줄의 상세 주소 (3층 101호, 101동 1203호, (다라동), 1층 101호 (마바동, 사아빌딩))
_ADDRESS_UNIT = r"(?:지하\s*)?[\dA-Za-z]{1,5}\s*[층호동]"
_ADDRESS_DETAIL = re.compile(
    rf"^\s*(?:\([가-힣0-9]+(?:동|읍|면|리|가)(?![가-힣]).*"
    rf"|(?:[가-힣A-Za-z0-9]+\s)?{_ADDRESS_UNIT}(?:[\s,]*{_ADDRESS_UNIT})*[\s,]*(?:\(.*)?"
    # 건물 이름과 괄호 속 동 이름 (가나기숙사 (다라동) 1층). "만두(냉동)"은 품목이다
    rf"|[가-힣A-Za-z0-9]{{2,20}}\s?\((?!냉동|자동|수동|공동)[가-힣0-9]{{2,6}}(?:동|읍|면|리)\)(?:[\s,]*{_ADDRESS_UNIT}){{1,3}}\s*)$"
)
# 시·군·구에서 줄이 끝난 주소. 다음 줄이 도로명일 때만 주소로 본다
_ADDRESS_REGION_ONLY = re.compile(
    _ADDRESS_START + rf"(?:{_SIDO}(?:\s+[가-힣]+(?:시|군|구))+|[가-힣]{{2,}}시\s+[가-힣]+구)\s*$"
)

# --- 이름표만 있는 줄 ------------------------------------------------------------
# 사진이 기울면 이름표와 값이 다른 줄로 나뉜다. 값은 이름표 바로 아래나 위에 온다
_LABEL_END = r"\s*[:：.]?\s*$"
_CARD_LABEL_ONLY = re.compile(rf"(?:{_CARD_LABEL}|신용\s?카드|체크\s?카드){_LABEL_END}")
_MEMBER_NUMBER_LABEL_ONLY = re.compile(_MEMBER_NUMBER_LABEL + _LABEL_END, re.IGNORECASE)
_MEMBER_LABEL_ONLY = re.compile(rf"(?:{_MEMBER_WORDS}){_LABEL_END}", re.IGNORECASE)
_PHONE_LABEL_ONLY = re.compile(
    rf"(?:TEL|FAX|☎|{_spaced('전화')}(?:\s{{0,2}}{_spaced('번호')})?|연락처){_LABEL_END}", re.IGNORECASE
)
_ADDRESS_LABEL_ONLY = re.compile(_ADDRESS_START + rf"(?:[가-힣]{{2,3}}\s?)?{_ADDRESS_WORD}{_LABEL_END}")
_NUMBER_ONLY = re.compile(rf"\s*[(+]?(?:[A-Za-z]{{1,3}}(?=\d))?{_D}(?:{_D}|[-‐‑‒–—−_.()~\s])*")


# --- 덧붙여 가리기 ---------------------------------------------------------------
# 여기부터는 위 규칙이 모두 끝난 줄에 쓴다 (_mask_rest). 표시([회원번호] 등)를 더하기만 하고 되돌리지 않는다
_MARKED_NUMBER = r"\[(?:회원|카드|전화)번호\]"
# OCR은 *를 ×, «, ※, ± 같은 글자로 읽기도 한다
_OCR_MASK = r"[*＊∗×«»※±]"

# 앞자리와 뒷자리 몇 개만 남은 카드번호. 카드번호는 3~9로 시작해서 2026-12-10 같은 날짜와 겹치지 않는다
_CARD_PIECE = re.compile(
    rf"(?<![A-Za-z\d*＊∗\-])(?:"
    # 5678-12--345, 5678-12-*-3456, 5678-1234-  567*8. 4500-1000*2, 4500-20*3은 금액과 할인이다
    rf"(?!\d{{3}}0{_DASH}\d{{1,2}}00(?!\d)|\d{{2}}00{_DASH}\d0[*＊∗]\d{{1,2}}(?![\d*＊∗\-]))[3-9]\d{{3}}{_DASH}\d{{2,4}}"
    rf"(?=[^\s,(]*(?:{_OCR_MASK}|{_DASH}{_DASH})|{_DASH}\s{{1,2}}\d+[*＊∗])"
    rf"(?:\d|{_OCR_MASK}|{_DASH}(?:\s{{1,2}}(?=\d+[*＊∗]|\d{{3,4}}(?![\d,.])))?)+"
    # 5678-1234  567*8
    rf"|(?!\d{{3}}0{_DASH}\d{{1,2}}00(?!\d))[3-9]\d{{3}}{_DASH}\d{{4}}\s{{1,2}}\d{{2,4}}[*＊∗]\d{{1,4}}"
    # 5678-12(승인번호)
    rf"|[3-9]\d{{3}}{_DASH}\d{{2}}(?=\s?\(\d{{6,10}}\))"
    # 567812***, 567812***-3456. 다섯 자리 금액에 별표가 붙은 35000**은 아니다
    rf"|(?!\d{{3}}00{_OCR_MASK})[3-9]\d{{4,8}}{_DASH}?{_OCR_MASK}{{2,}}(?:\d|{_OCR_MASK}|[xX]{{2,}}|[-_~.](?=[\d*＊∗xX×]))*"
    # 앞자리가 영문으로 읽힌 것. 뒤에 승인번호가 있을 때만 본다: C678×***(승인번호). 190ML×24는 용량과 개수, KF94*50은 마스크다
    rf"|(?!\d+(?:ML?|KG|G|L|EA|P){_OCR_MASK}|KF)(?=[A-Z\d]*\d[A-Z\d]*\d)[A-Z\d]{{4,6}}{_OCR_MASK}+[A-Z\d]{{0,4}}(?=\s?\(\d{{6,10}}\))"
    # 567812345×678s/승인번호
    rf"|[3-9]\d{{3}}(?=[^\s,/()]*(?:{_OCR_MASK}|[}}{{]))[^\s,/()가-힣]{{2,14}}(?=/\d{{8}}(?!\d))"
    r")"
)
# 카드라는 말이 있는 줄에서 옆 칸으로 떨어진 뒷자리 (신한카드 567812***  3456). 00으로 끝나면 금액일 수 있다
_CARD_TAIL = re.compile(rf"({re.escape(CARD)})\s{{1,2}}(?!{_DATE})\d{{4}}(?<!00)(?![\d,.])")
# 가운데 가린 자리가 #, _, ~, 이어진 -로 읽힌 카드번호 (5678-12#--345678, 5678-1234-  _567*8). 이런 기호가 둘 이상 이어질 때만 본다.
# 앞의 규칙은 빈칸이 끼거나 #이 있으면 번호를 놓친다
_CARD_FILL = rf"(?:{_OCR_MASK}|{_DASH}|[#~=.·])"
# 가격과 할인 (4500-450, 5900-1180). 가격은 0으로 끝난다. 카드번호는 앞자리가 4-2나 4-4로 나뉘어서 이 모양이 드물다
_PRICE_AND_DISCOUNT = rf"\d{{3}}0{_DASH}(?:\d{{3}}|\d{{3}}0)(?!\d)"
# 옆 칸의 금액과 승인번호를 같이 가리지 않게, 빈칸 뒤의 끝자리는 네 자리까지만 보고 00으로 끝나면 둔다.
# 가린 글자 네 개 뒤의 네 자리는 카드번호의 마지막 묶음이다
_CARD_BROKEN_TAIL = (
    rf"(?:\d{{2,12}}|\s{{1,4}}(?!{_DATE})\d{{2,4}}(?:(?<!00)|(?={_OCR_MASK}))|(?<=[*＊∗#]{{4}})\s{{1,4}}(?!{_DATE})\d{{4}})(?:{_OCR_MASK}{{1,3}}\d{{0,3}})?(?![\d,.])"
)
_CARD_BROKEN_FILL = rf"(?:\s{{0,4}}{_CARD_FILL}){{2,12}}"
_CARD_BROKEN = re.compile(
    rf"(?<![A-Za-z\d*＊∗\-])(?!\d{{3}}0{_DASH}\d{{1,2}}00(?!\d)|{_PRICE_AND_DISCOUNT}(?:\s{{0,4}}(?:{_DASH}|[~=.·])){{2,12}}\s{{0,4}}\d)"
    # 끝자리를 못 붙였으면 가린 글자(#, *)가 있을 때만 앞자리를 가린다
    rf"[3-9]\d{{3}}{_DASH}\d{{2,4}}(?:{_CARD_BROKEN_FILL}{_CARD_BROKEN_TAIL}|(?=[^\d]{{0,12}}(?:{_OCR_MASK}|#)){_CARD_BROKEN_FILL})"
)
# 카드라는 말이 있는 줄에서는 첫 자리와 자릿수가 틀리게 읽혔어도 가린다 (신용카드 123-11--4567, 1234 56## #### 7890).
# 123-45--67890은 사업자번호이고, 12000##과 123580## 350은 면세 표시가 붙은 금액이다
_CARD_BROKEN_LABELED = re.compile(
    rf"(?<![A-Za-z\d*＊∗\-,.])(?!{_KEEP}|\d{{3}}{_DASH}\d{{2}}{_DASH}{{1,2}}\d{{5}}(?!\d)"
    rf"|{_PRICE_AND_DISCOUNT}(?:\s{{0,4}}(?:{_DASH}|[~=.·])){{2,12}}\s{{0,4}}\d"
    rf"|\d{{4,8}}(?<=0)\s?(?:{_OCR_MASK}|#){{1,2}}(?=\s|$))"
    rf"(?:\d{{3,4}}{_DASH}\d{{2,4}}|\d{{4}}\s{{0,3}}\d{{2,4}}(?=(?:\s{{0,2}}{_DASH})?\s{{0,2}}(?:{_OCR_MASK}|#){{2}}|{_DASH}{{2}}))"
    rf"{_CARD_BROKEN_FILL}(?:{_CARD_BROKEN_TAIL})?"
)
# 카드라는 말이 있는 줄에 앞자리만 남은 것 (신용카드 5678-12). 가격과 할인도 모양이 같아서 _mask_card_start에서 가려낸다
_CARD_START_ONLY = re.compile(rf"(?<![A-Za-z\d*＊∗\-,.])(?!{_KEEP})([3-9]\d{{3}}){_DASH}(\d{{2,4}})(?![\d,.]|{_DASH})")
# 카드 이름 바로 뒤에서 빈칸으로 나뉜 앞자리 (신용카드  5678  12). 0으로 끝나는 숫자는 금액일 수 있다
_CARD_START_SPLIT = re.compile(
    r"([가-힣A-Za-z]\s?카드\s{0,3}[:：]?\s{0,3})[3-9]\d{2}[1-9]\s{1,3}\d{2,4}(?<!0)(?=\s*$|\s{1,3}(?:[가-힣(]|\d{8}))"
)
_CARD_NAME_BEFORE = re.compile(rf"(?:[가-힣A-Za-z]\s?카드|{_CARD_LABEL}|card)\s{{0,3}}[:：.]?\s{{0,3}}$", re.IGNORECASE)
_DISCOUNT = re.compile(
    r"할\s{0,2}인|행\s{0,2}사|쿠\s{0,2}폰|적\s{0,2}립|청\s{0,2}구|에누리|이벤트|캐[시쉬]\s?백|특가|세일|차감|증정|혜택|프로모션|포인트|D\s?/?\s?C(?![A-Za-z])"
)
_AMOUNT = re.compile(r"(?<![\d,.])(?:\d{1,3}(?:,\d{3})+|\d{3,7})(?![\d,.])")
# 카드번호를 가린 뒤에 가린 자리의 기호를 사이에 두고 남은 끝자리 ([카드번호]  __  -567*). " -450"은 할인이다
_CARD_REST = re.compile(
    rf"({re.escape(CARD)})(?!\s{{0,4}}{_DASH}\s{{0,4}}\d*00(?!\d)|\s{{1,4}}{_DASH}\s{{0,4}}\d{{2,3}}(?!\d|{_OCR_MASK}))"
    rf"(?:\s{{0,4}}{_CARD_FILL}){{1,12}}(?:\d{{2,6}}|\s{{1,4}}(?!{_DATE})\d{{2,4}}(?:(?<!00)|(?={_OCR_MASK})))(?:{_OCR_MASK}{{1,3}}\d{{0,3}})?(?![\d,.])"
)
# 그 뒤에 두세 자리만 떨어져 남은 것 ([카드번호] 70, [카드번호]※ 70). 세 자리가 0으로 끝나면 금액일 수 있다
_CARD_REST_END = re.compile(
    rf"({re.escape(CARD)}){_OCR_MASK}?\s{{0,2}}(?:\d{{2}}|\d{{2}}[1-9])(?=\s*$|\s{{1,3}}[가-힣])"
)
# 뒤쪽만 카드번호로 가려져 -로 이어진 채 남은 앞자리 (5678-[카드번호])
_CARD_LEAD = re.compile(rf"(?<![A-Za-z\d*＊∗\-,.])\d{{2,6}}(?:{_DASH}\d{{2,6}}){{0,2}}{_DASH}{{1,2}}(?={re.escape(CARD)})")

# 010-*-1234, 010*1234 (OCR이 가운데 별표를 하나로 읽은 것), (031)1234567, 031-234-5678*1
_PHONE_PIECE = re.compile(
    _PHONE_START
    + rf"(?:{_MOBILE_PREFIX}(?:{_DASH}\s{{0,2}})?(?:{_OCR_MASK}|[xX]){{1,3}}\s{{0,2}}{_DASH}?\s{{0,2}}\d{{4}}{_END}"
    rf"|{_AREA_PREFIX}{_PHONE_SEP}{_D}{{3,4}}{_PHONE_SEP_NEXT}{_D}{{4}}[*＊∗]\d(?!\d))"
    rf"|(?<!\d)\(0(?:2|[3-6][1-5]|[78]0|10)\)\s?\d{{7,8}}(?!\d)"
)

# 대표번호의 앞 네 자리. 8자리 승인번호나 상품 코드와 헷갈리는 자리에서는 실제로 쓰는 것만 본다
_SERVICE_PREFIX = r"1(?:5(?:22|33|44|55|66|77|88|99)|6(?:00|11|22|33|44|55|60|61|66|68|70|77|80|88|99)|8(?:00|11|33|55|66|70|77|99))"
_AREA_CODE = r"0(?:2|[3-6][1-5]|70|50\d)"
# 가림 표시 [전화번호]는 이름표가 아니다. "문의  5980-598"은 가격과 할인일 수 있어서 이름표로 보지 않는다
_PHONE_WORD = (
    r"(?:(?<![A-Za-z])TEL|(?<![A-Za-z\d])[TI17]e[l1IbD|](?![A-Za-z])|FAX|☎|(?<!\[)전\s{0,2}화(?:\s{0,2}번\s{0,2}호)?|연락처|대표\s{0,2}번호"
    r"|(?:문의|센터)(?![\s:：.)}\]]{0,6}(?!1[568])\d{2,3}0[-‐‑‒–—−_]\d{2,4}(?!\d|\s{0,2}[-‐‑‒–—−_])))"
    rf"[\s:：.)}}\]]{{0,6}}(?!{_KEEP})"
)
_PHONE_BROKEN = re.compile(
    # 가게 이름 바로 뒤에 붙여 쓴 번호로 끝나는 줄 (다라점  0311234567, 다라점  15771234)
    rf"((?:(?<!가맹)점|마트|마켓|슈퍼|상회)\s{{1,3}})(?:{_AREA_CODE}\d{{7,8}}|{_SERVICE_PREFIX}\d{{4}})(?=\s*$)"
    # 1577--1234. 1600--7000은 금액일 수 있다
    rf"|((?<![A-Za-z\d*＊∗,.\-]))(?!\d{{3}}0{_DASH}+\d{{3}}0){_SERVICE_PREFIX}{_DASH}{{2}}\d{{4}}{_END}"
    # 전화 이름표 바로 뒤: 빈칸과 괄호가 뒤섞이거나 한 자리가 빠진 번호 (Tel)  (031  23  )4  5678, 031 23 5678)
    rf"|({_PHONE_WORD})\(?\s?0\d{{1,2}}[\s()\-‐‑‒–—−_.…·~]{{1,6}}(?:\d[\s()\-‐‑‒–—−_.…·~]{{0,6}}){{5,7}}\d(?![\d,])"
    # 맨 앞 0이나 끝자리가 빠진 번호 ((31)234-5678, 1577-123, 123-45  -). 123-45-67890은 사업자번호다
    rf"|({_PHONE_WORD})(?:\(?(?:2|[3-6][1-5]|70)\)\s{{0,2}}\d{{3,4}}\s{{0,2}}{_DASH}\s{{0,2}}\d{{4}}{_END}"
    rf"|{_SERVICE_PREFIX}\s{{0,2}}{_DASH}{{1,2}}\s{{0,2}}\d{{2,4}}(?![\d,.]|{_DASH})"
    r")"
    rf"|({_PHONE_WORD})\d{{3,4}}{_DASH}\d{{2,4}}(?:\s{{0,2}}{_DASH}(?:\s{{0,2}}\d{{1,4}})?)?(?![\d,.]|\s{{0,2}}{_DASH})",
    re.IGNORECASE,
)

# 이름 뒤에 번호가 오는 줄 (가나다님:12345). "고객님:1588-1234"의 고객은 이름이 아니다
_NAME_NIM = re.compile(
    r"(?<![A-Za-z가-힣*＊∗])(?!(?:고객|회원|손|사장|선생|점주|점장|대표)\s?님)[A-Za-z가-힣*＊∗]{2,}0?"
    rf"(?=\s?님(?:\s{{0,2}}[:：;(]{{1,2}}\s*(?:[\d*＊∗]|{_MARKED_NUMBER})|\s{{1,2}}\d{{4,}}[1-9]\s*$))"
)
# "[고객정보] 가나*12345678", "성명: 가나*12345678", "회원: 가나*[회원번호]"
_NAME_BEFORE_NUMBER = re.compile(
    rf"((?:(?:{_spaced('고객')}|{_spaced('회원')})\s{{0,2}}정보\s{{0,2}}[\])]?\s{{0,2}}[:：;]?"
    rf"|(?:객|{_spaced('회원')}|{_spaced('성명')})\s{{0,2}}님?\s{{0,3}}[:：;])\s{{0,4}})"
    r"(?:[가-힣][A-Za-z가-힣]*(?:[*＊∗]+[가-힣]*)?0?|[A-Za-z]{3,})"
    # 끝 별표가 0으로 읽힌 이름은 뒤에 번호가 없어도 본다 (고객: 가나0)
    rf"(?:(?=(?:{_DASH}|\s*\(?)(?:[\d*＊∗]{{3}}|{_MARKED_NUMBER}))|(?<=[가-힣]0)(?=\s*(?:\(|$)))"
)
# 번호 없이 별표가 든 이름만 있는 고객정보 줄 ([고객정보] 가나*)
_CUSTOMER_INFO_NAME = re.compile(
    rf"((?:{_spaced('고객')}|{_spaced('회원')})\s{{0,2}}정보\s{{0,2}}[\])]?\s{{0,2}}[:：;]?\s{{0,4}})[가-힣]{{1,3}}[*＊∗]+[가-힣]*"
)
# 줄이 밀려 포인트 이름표 뒤에 찍힌 이름 (받은포인트: 가나*). "포인트 두부*2"의 두부는 이름이 아니다
_POINT_NAME = re.compile(
    rf"({_spaced('포인트')}(?:\s*[:：]\s*|\s{{1,2}}))[가-힣]{{1,4}}[*＊∗]{{1,3}}[가-힣]?(?![가-힣*＊∗]|\d{{1,3}}(?!\d))"
)
# 가운데를 가린 이름만 있는 줄 (가*나). "두부*"는 면세 품목일 수 있어서 "님"이 있을 때만 본다
_MASKED_NAME_LINE = re.compile(
    r"^(\s*)(?:[가-힣][*＊∗]{1,3}[가-힣]|[가-힣]{1,3}[*＊∗]{1,2}(?=\s?님))(\s?님)?"
    rf"(?=\s*$|\s{{1,2}}(?:\d{{6,}}|{_MARKED_NUMBER})\s*$)"
)
# 별표가 든 이름이나 끝 별표가 0으로 읽힌 이름과 괄호 속 번호만 있는 줄 (가나*(12345678), 가나0(1234-56-789))
_NAME_PAREN_LINE = re.compile(
    r"^(\s*)(?!.*카드\D)(?:[가-힣]{1,3}[*＊∗]{1,3}[가-힣]{0,2}|[A-Za-z가-힣]{2,4}0)"
    rf"(?=\s*\((?:{_MARKED_NUMBER}|(?!{_KEEP})(?:[^\d)]*\d){{6}}[^)]*(?:\)|$)))"
)
# 이름이 덜 가려져 남은 끝 글자 ([회원이름]다12345678, [회원이름]0)
_NAME_REST = re.compile(
    rf"({re.escape(MEMBER_NAME)})(?!\s?님)(?:[A-Za-z가-힣*＊∗]{{1,2}}0?(?=\s*(?:\(|{_MARKED_NUMBER}|$))"
    rf"|[A-Za-z가-힣*＊∗]{{1,2}}(?=[\d*＊∗]{{2}})|0(?=\s*(?:\(|{_MARKED_NUMBER}|$)))"
)
# 이름 뒤 괄호 속에 남은 번호. 닫는 괄호까지 통째로 본다 ([회원이름]님(1234  5678))
_NUMBER_IN_PAREN = re.compile(
    rf"({re.escape(MEMBER_NAME)}(?:\s?님)?\s*\(\s*)(?!{_DATE}\s*\))(?=(?:[^\d)]*\d){{3}})[^)가-힣,\[]*[^)가-힣,\[\s]"
)
# 이름 뒤에 남은 번호. 날짜와 금액은 그대로 둔다. 이름에 바로 붙은 번호는 사업자번호와 모양이 같아도 가린다
_NAME_NUMBER = rf"[\d*＊∗](?:[\d*＊∗xX×~]|{_DASH}|\.(?=\d{{4}})|\s{{1,2}}(?=[\d*＊∗]{{3,}}(?![,.\d]))(?!\d+0(?!\d)))"
_NUMBER_AFTER_MASKED_NAME = re.compile(
    rf"({re.escape(MEMBER_NAME)})(?!{_DATE}){_NAME_NUMBER}{{2,}}(?![,.\d])"
    rf"|({re.escape(MEMBER_NAME)}(?:\s?님)?(?:\s{{0,2}}[:：;(]{{1,2}}\s*|{_DASH}))(?!{_KEEP}){_NAME_NUMBER}{{2,}}(?![,.\d])"
    rf"|({re.escape(MEMBER_NAME)}(?:\s?님)?\s{{1,2}})(?!{_KEEP})(?:\d{{5,}}(?<!0)|(?=\S*[*＊∗×]){_NAME_NUMBER}{{3,}})(?![,.\d])"
)
# 이름 뒤 번호를 가렸는데 옆 칸으로 떨어져 남은 뒷자리. 00으로 끝나면 금액일 수 있다
_NUMBER_TAIL_AFTER_NAME = re.compile(
    rf"({re.escape(MEMBER_NAME)}(?:\s?님)?[\s:：;(]{{0,5}}{_MARKED_NUMBER})(?:\s{{1,2}}{_DASH}?|{_DASH})[\d*＊∗xX×]{{3,5}}(?<!00)(?![,.\d])"
)

# 손님 정보가 찍히는 줄. 다른 규칙을 다 지나고도 남은 번호를 한 번 더 본다 (_mask_leftover)
_CUSTOMER_LINE = re.compile(
    r"고\s?객|회\s?원(?!산|\s?특가)|포\s?인\s?트|적\s?립|성\s?명|멤버[십쉽]|현금\s?영수증|식별\s?정보"
)
# 현금영수증 번호를 이미 가린 줄. 옆 칸에 남은 번호는 승인번호다 (현금영수증  [전화번호]  30012345)
_CASH_RECEIPT_MASKED = re.compile(r"(?:영\s?수\s?증|공\s?제|식\s?별)[^\[]{0,16}(?:\[자진\s?발급\]\s*)?\[(?:전화|회원)번호\]")
# 카드로 적립하거나 할인한 줄의 가격과 할인은 회원번호가 아니다 (카드적립  5900-1180). "적립카드 5900-1180"은 카드 번호다
_CARD_REWARD = re.compile(r"카드\s{0,2}(?:적\s{0,2}립|포\s{0,2}인\s{0,2}트)(?!\s{0,2}(?:카드|번호))")
_NOT_CUSTOMER_NUMBER = re.compile(r"승인|사업자|상품|거래|영수증\s?번호|전표|바코드")
_LEFTOVER = re.compile(
    rf"(?P<keep>(?<!\d)(?:20\d{{2}}[-./]\d{{1,2}}[-./]\d{{1,2}}[-\d]*|{_KEEP}))"
    rf"|(?<![A-Za-z\d*＊∗.,])(?:\d|{_OCR_MASK})(?:\d|{_OCR_MASK}|[xX]{{2,}}|{_DASH}(?=[\d*＊∗]))+(?![,.\d])"
)
_BARCODE = re.compile(r"[*＊∗]?(?:88\d{11}|2\d{12})")
# 쉼표 없는 품목 줄의 끝: 수량과 금액 (1  1500)
_ITEM_TAIL_NO_COMMA = re.compile(r"\s\d{1,2}\s+\d{2,6}\s*$")

# 현금영수증을 받을 때 쓴 번호. OCR이 가운데 별표를 빼먹으면 전화번호 모양이 아니다 (현금(소득공제): 0101234).
# 번호가 두 칸 이상으로 나뉘기도 해서(010  12  345678) 숫자 묶음을 모두 찾고, 어디까지가 번호인지는
# _mask_cash_receipt_id에서 정한다. 이름표와 번호 사이에 "승인번호" 같은 다른 말이 오면 보지 않는다
_CASH_PART = rf"(?:\d|{_OCR_MASK}|#)(?:\d|{_OCR_MASK}|[#xX]|{_DASH}{{1,2}}(?=[\d*＊∗#])|~(?=\d{{4}}(?!\d))){{0,24}}(?![\d,.:%/원A-Za-z])"
_CASH_GAP = rf"{_DASH}{{0,2}}\s{{1,3}}(?:(?:{_DASH}{{1,2}}|\.)\s{{0,2}})?"
_CASH_RECEIPT_ID = re.compile(
    rf"((?P<label>소\s{{0,2}}득\s{{0,2}}공\s{{0,2}}제용?|식별\s{{0,2}}(?:정보|번호)|신분\s{{0,2}}확인(?:\s{{0,2}}번호)?)"
    r"|현금\s{0,2}영수증(?:\s{0,2}(?:발급\s?)?번호)?)"
    r"(?P<gap>[\s:：;.)\]]{1,8}(?:[\[(]자진\s?발급[\])]\s{0,3})?)"
    rf"(?P<number>{_CASH_PART}(?:{_CASH_GAP}{_CASH_PART}){{0,5}})"
)

# --- 가게 사람 이름과 계좌번호 ---------------------------------------------------
# 가게 이름(store_name)은 인식 결과에 쓰니 지우지 않는다. 가게로 보이는 말이 있으면 사람 이름으로 보지 않는다.
# 이름에도 흔한 글자(김점순)는 낱말 끝에 올 때만 가게로 본다
_STORE_WORD = (
    r"마트|마켓|점(?![가-힣])|상회|슈퍼|식품|유통|푸드|정육|청과|수산|축산|농산|농원|농협|수협|축협|생협|상사|시장|상가|약국|카페|백화|센터"
    r"|본사|매장|살림|하나로|주차|플러스|브랜드|마을|반찬|떡집|빵집|제과|베이커리|프레시|식자재|식당|클럽|가게|할인|도매"
    r"|코스트코|다이소|올리브영|이디야|성심당|신세계|장보고|(?<![가-힣])현대|(?:가네|집|몰)(?![가-힣])|조합|법인|회사"
)
_NOT_STORE = rf"(?![가-힣]*(?:{_STORE_WORD}))"
_SURNAME = "[김이박최정강조윤장임한오서신권황안송류전홍고문양손배백허유남심노하곽성차주우구민진엄채원천방공현함변염여추도소석선설마길연]"
# 이름표가 없거나 약한 자리에서는 성씨로 시작하는 두세 글자만 이름으로 본다. OCR이 이를 0이나 1로 읽기도 한다 (0가나, 이1가나)
_PERSON = rf"{_NOT_STORE}(?:{_SURNAME}1?[가-힣€]{{1,2}}|[01]{{1,2}}[가-힣][가-힣€])(?![가-힣])"
_BEFORE_PHONE = r"(?:TEL|T\s?[.:]|☎|전화|\[전화번호\])"
# 이름표 뒤의 이름. 한글이 하나는 있어야 한다. OCR이 *를 다른 글자로 읽기도 한다 (김*민, 김00, 김×민)
_STAFF_CHAR = r"[가-힣*＊∗0×«»※±]"
_STAFF = (
    rf"(?={_STAFF_CHAR}*[가-힣]){_STAFF_CHAR}{{1,12}}?(?=전화|사업|대표|외\s?\d|(?!{_STAFF_CHAR}).|$)"
)
_LATIN_STAFF = r"[A-Z][A-Za-z.]{0,20}(?:\s[A-Z][A-Za-z.]{0,20}){0,3}(?![A-Za-z\d])"
# "계산원:관리자", "계산원  합계"는 이름이 아니다
_NOT_STAFF = r"(?!관리자|매장|안내|본사|고객|번호|전화|주식회사|합계|총|결제|구매|영수|포스|셀프|무인|TOTAL|NO)"
_CASHIER = re.compile(
    # 이름표와 이름 사이에 점과 빈칸이 여러 번 끼기도 한다 (계산원  ..  (C)  김*나)
    r"((?:계\s?[산신]\s?원명?|캐[셔서]|CASHIER|판매\s?원|책임자)[\s:：;.∴…·]{1,20}"
    r"|담\s?[당담]\s?자?\s*[:：;]\s*)"
    rf"((?:\([A-Z\d]{{1,4}}\)\s*)?(?:\d+\s?)?(?:(?:점장|매니저|사원|주임|대리|과장|부장|실장)\s)?){_NOT_STAFF}(?:{_STAFF}|{_LATIN_STAFF})",
    re.IGNORECASE,
)
_OWNER_LABEL = r"(?:대\s{0,3}표\s{0,3}(?:[자지]명?|이사)?|예금주)\s*[:：;]\s*"
# "대표자: 가나생활협동조합 김가나"처럼 단체나 가게 이름이 앞에 오면 그 이름은 남긴다
_OWNER = re.compile(
    rf"({_OWNER_LABEL}(?:주식회사\s?)?(?:(?:[가-힣]{{2,20}}\s){{0,2}}(?=[가-힣]{{0,20}}(?:{_STORE_WORD}))[가-힣]{{2,20}}\s{{1,3}})?)"
    rf"{_NOT_STAFF}{_NOT_STORE}(?![가-힣]{{2,20}}\s[가-힣]{{0,20}}(?:조합|법인|회사))"
    # 성과 이름이 떨어져 읽히기도 한다 (김 가나)
    rf"(?:{_SURNAME}\s(?=[가-힣]{{1,2}}(?![가-힣])))?(?:{_STAFF}(?:\s?,\s?[가-힣]{{2,4}})*|{_LATIN_STAFF})"
)
# 쌍점이 없는 "대표자 김가나", "대표 김가나 TEL". "대표 김치" 같은 품목과 헷갈려서 자리를 좁게 본다
_OWNER_NO_COLON = re.compile(
    rf"((?<![가-힣])대표(?:자|이사)\s{{1,2}}){_PERSON}(?=\s*(?:$|{_BEFORE_PHONE}))"
    rf"|((?<![가-힣])대표\s{{1,2}}){_PERSON}(?=\s*{_BEFORE_PHONE})"
    rf"|({re.escape(PHONE)}.{{0,40}}\s대표\s{{1,2}})[가-힣]{{2,4}}(?=\s*$)"
)
# "대표자"가 깨져 읽힌 줄 (B  자:김가나, 내:김가나 전화번호:). "상호:이마트 전화번호:"는 가게 이름이다
_OWNER_BROKEN = re.compile(
    rf"^(\s*(?:대\s{{0,3}})?[^\s가-힣\d]\s{{0,3}}[자지]\s*[:：]\s*){_PERSON}(?=\s*$)"
    rf"|^(\s*(?!상호|매장|점포|점명|지점|본점|가게|문의|배송)[가-힣]{{1,2}}\s*[:：]\s*){_NOT_STORE}{_SURNAME}[가-힣]{{1,2}}(?=\s*전화\s?번호)"
)
# 사업자번호 바로 뒤의 대표자 이름 (123-45-67890 김가나)
_OWNER_AFTER_BUSINESS_NUMBER = re.compile(
    rf"((?<![\d-])\d{{2,4}}\s?{_DASH}{{1,2}}\s?\d{{2}}\s?{_DASH}\s?\d{{5}}\s*){_PERSON}(?:,\s?[가-힣]{{2,4}})*(?=\s*(?:\[|$|{_BEFORE_PHONE}))"
)
# 사업자번호가 깨져 읽힌 줄의 이름 (123-45-  6:7890  김가나, 23-45·67890  김가나).
# -가 하나도 안 읽혔으면 영문 가게 이름으로 시작하는 줄에서만 본다 (DARA  123 45 67 8B 김가나)
_OWNER_AFTER_BROKEN_NUMBER = re.compile(
    rf"((?<![\d\-/.:])(?!{_DATE})\d{{2,4}}\s{{0,2}}(?:{_DASH}|[·.:]){{1,2}}\s{{0,2}}\d{{2}}\s{{0,2}}(?:{_DASH}|[·.:]){{1,2}}\s{{0,2}}\d(?:[:.]?\d){{3,4}}\s{{0,2}})"
    rf"{_PERSON}(?=\s*(?:\[|$|{_BEFORE_PHONE}))"
    rf"|(^\s*[A-Za-z]{{4,}}\s{{1,2}}\d{{2,3}}\s{{1,2}}\d{{2}}\s{{1,2}}\d[\dA-Z:\s]{{3,7}}\s{{1,2}}){_PERSON}(?=\s*$)"
)
# 이름 뒤에 - 없이 붙여 쓴 사업자번호가 오는 줄 (김  가나  1234567891). 번호의 끝자리(검사 숫자)가 맞을 때만 본다
_OWNER_BEFORE_BUSINESS_NUMBER = re.compile(
    rf"^(\s*)(?:{_PERSON}|{_SURNAME}\s{{1,2}}[가-힣]{{1,2}})(?=\s{{1,3}}(\d{{10}})\s*$)"
)
# 이름표 없이 전화번호 앞에 찍힌 이름 (김가나 TEL:)
_NAME_BEFORE_TEL = re.compile(
    rf"^(\s*)(?!고객|문의|주문|배달){_NOT_STORE}{_SURNAME}[가-힣]{{2}}(?=\s{{0,2}}TEL)", re.IGNORECASE
)
# 구매일 줄에 찍힌 계산원 이름 (2026-12-10  김*나  NO:12345, 2026-12-10:001:0001  김가나)
# "2026-12-10  고등어"와 헷갈려서, 별표가 없는 이름은 시각이나 거래번호가 같이 있을 때만 본다
_NAME_AFTER_DATE = re.compile(
    rf"^(\s*{_DATE}(?:\s?\(?[월화수목금토일](?![가-힣])\)?)?(?P<serial>\s{{0,3}}:?\d{{1,6}}:\d[\d:]{{0,20}})?[\s\d:()?]{{0,20}})"
    r"(?:[가-힣][*＊∗][가-힣]{1,2}"
    r"|(?!구매|구입|선결|주문|정상|전표|신용|현금|안내|신규|조회|배송|고객|전자|한정|임시|조정|유효|유통|성인)"
    rf"{_NOT_STORE}{_SURNAME}[가-힣]{{2}}(?=(?P<number>\s+N[O0o]\s?[:：.])?)(?(serial)|(?(number)|(?!))))(?=\s*$|\s+N[O0o]\s?[:：.])"
)
# 구매일과 거래번호만 있는 줄의 다음 줄에 이름만 떨어진 것 (2026-12-10목:001:0001 / 김가나 / 상품명 단가 수량).
# "고등어"처럼 이름 같은 품목과 헷갈리지 않게, 그다음 줄이 품목 표의 머리글일 때만 본다
_DATE_SERIAL_LINE = re.compile(rf"^\s*{_DATE}(?:\s?\(?[월화수목금토일]\)?)?\s{{0,3}}:\d{{1,6}}:\d{{1,8}}\s*$")
_NAME_LINE = re.compile(rf"^(\s*){_NOT_STORE}{_SURNAME}[가-힣]{{2}}\s*$")
_ITEM_HEADER = re.compile(r"상\s?품|품\s?명|단\s?가|수\s?량|금\s?액")
_BANK_NAME = r"(?:신한|농협|국민|신협|우리|하나|기업|수협|새마을(?:금고)?|우체국|카카오|토스|케이|씨티|산업|대구|부산|광주|전북|경남|제주|KB|NH|IBK|SC)"
_BANK = rf"\(?{_BANK_NAME}\s?(?:은행|뱅크)?\)?"
_ACCOUNT_TAIL = r"(?:\s{1,2}\d{3,6}(?<!00)(?![\d,.:]))?"
# 은행 이름이나 "계좌" 뒤의 번호. 은행 이름만 있으면 사업자번호(3-2-5)와 날짜 모양은 둔다
_ACCOUNT = re.compile(
    rf"({_BANK}\s{{0,4}}[:：]?\s{{0,4}})(?!\d{{3}}{_DASH}\d{{2}}{_DASH}\d{{5}}(?!\d)|{_DATE})"
    rf"\d{{2,6}}{_DASH}\d{{2,6}}{_DASH}\d{{2,8}}(?:{_DASH}\d{{1,6}})?(?![\d:]){_ACCOUNT_TAIL}"
    rf"|({_BANK_NAME}\s?(?:은행|뱅크)\)?\s{{0,4}}[:：]?\s{{0,4}})(?!20\d{{6}})\d{{10,14}}(?!\d)"
    rf"|(계\s?좌\s?(?:번\s?호)?\s{{0,4}}(?:{_BANK})?\s{{0,4}}[:：]?\s{{0,4}}(?:{_BANK}\s{{0,4}}[:：]?\s{{0,4}})?)(?!{_DATE}|20\d{{6}}(?!\d))"
    rf"\d(?:[\d*＊∗]|{_DASH}|\s{{1,2}}(?=\d{{3,}}(?![\d,.:]))(?!\d*00(?!\d))){{7,}}"
)
# 은행 이름이 깨졌어도 괄호 속에 예금주인 가게 이름이 있으면 계좌번호다 (신만 123-4567-89012(다라마트))
_ACCOUNT_WITH_HOLDER = re.compile(
    rf"(^\s*[가-힣]{{2,4}}\s?(?:은행)?\s{{0,3}}[:：]?\s{{0,2}})(?!\d{{3}}{_DASH}\d{{2}}{_DASH}\d{{5}}(?!\d)|{_DATE})"
    rf"\d{{2,6}}{_DASH}\d{{2,6}}{_DASH}\d{{2,8}}(?:{_DASH}\d{{1,6}})?(?=\s?\([가-힣]{{0,12}}(?:{_STORE_WORD}))"
)


def _are_amounts(groups: list[str]) -> bool:
    """쉼표가 안 읽힌 금액만 늘어선 것인지. 금액은 거의 다 00으로 끝난다 (1500  3000)."""
    return all(re.fullmatch(r"\d+00", group) for group in groups)


def _count(pattern: str, text: str) -> int:
    return len(re.findall(pattern, text))


def _mask_member(line: str) -> str:
    def replace(match: re.Match[str]) -> str:
        token = match.group(0)
        if match.group("keep"):
            return token
        groups = token.split()
        # "멤버십 할인  1500  3000"처럼 번호라는 말이 없는 줄의 짧은 숫자 두 개는 금액일 수 있다
        unlabeled = not _MEMBER_NUMBER_WORD.search(line)
        if len(groups) == 2 and not _MASK.search(token) and (unlabeled or _are_amounts(groups)):
            return re.sub(r"\S+", lambda m: mask_if_number(m.group(0)), token)
        return mask_if_number(token)

    def mask_if_number(token: str) -> str:
        compact = re.sub(rf"{_DASH}|\s", "", token)
        # 짧은 숫자(적립 포인트 68 등)나 낱말은 두고, 번호처럼 보이는 것만 가린다
        if len(compact) >= 6 and _count(r"[\d*＊∗]", compact) >= 4:
            return MEMBER
        return token

    line = _MEMBER_LABELED_DASHED.sub(r"\g<1>" + MEMBER, line)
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


def _card_span(groups: list[str], joined: list[bool], loose: bool) -> tuple[int, int] | None:
    """숫자 묶음 중 카드번호가 되는 구간 (첫 묶음, 끝 묶음 + 1). 없으면 None.

    joined[i]는 i번째 묶음이 앞 묶음과 빈칸이 아니라 -로 이어졌는지다. 옆 칸의 승인번호나 금액을
    같이 묶지 않게, 카드번호 길이(16, 15, 14자리)가 되는 구간을 먼저 고른다.
    """

    def is_card(start: int, end: int) -> bool:
        part = groups[start:end]
        if any(_COMPACT_DATE.fullmatch(group) for group in part):
            return False
        text = "".join(part)
        digits = _count(r"\d", text)
        if len(text) - digits >= 4 and digits >= 4:
            return True
        # 가린 글자가 없으면 카드라는 말이 있고 4자리씩(또는 8자리씩) 나뉜 16자리만 본다
        sizes = {len(group) for group in part}
        return loose and len(text) == 16 and (sizes == {4} or sizes == {8}) and not _are_amounts(part)

    # -로 이어진 묶음은 중간에서 자르지 않는다. 잘라서 길이를 맞추면 번호 일부가 남는다
    edges = {i for i in range(len(groups) + 1) if i == len(groups) or not joined[i]}
    spans = [
        (start, end, sum(map(len, groups[start:end])))
        for start in range(len(groups))
        for end in range(start + 1, min(len(groups), start + 8) + 1)
        if start in edges and end in edges
    ]
    spans = [span for span in spans if 12 <= span[2] <= 22 and is_card(span[0], span[1])]

    def order(span: tuple[int, int, int]) -> tuple[bool, bool, int]:
        start, end, total = span
        whole = all(joined[start + 1:end])
        usual = total in (14, 15, 16)
        # -로 다 이어진 긴 번호, 카드번호 길이, -로 이어진 짧은 번호, 나머지 순서. 같으면 긴 것
        return (whole and total >= 14, usual, total if usual or not whole else total + 100)

    return max(spans, key=order)[:2] if spans else None


def _mask_card_groups(line: str, loose: bool) -> str:
    def replace(match: re.Match[str]) -> str:
        chain = match.group(0)
        if match.group("keep"):
            return chain
        found = list(_CARD_GROUP.finditer(chain))
        gaps = [chain[a.end():b.start()] for a, b in zip(found, found[1:])]
        span = _card_span([g.group(0) for g in found], [False] + [bool(gap.strip()) for gap in gaps], loose)
        if span is None:
            return chain
        return chain[: found[span[0]].start()] + CARD + chain[found[span[1] - 1].end():]

    return _CARD_CHAIN.sub(replace, line)


def _mask_card_split(match: re.Match[str]) -> str:
    groups = match.group(2).split()
    # 이름표 옆 칸에 금액이 오기도 한다 (카드번호  3980, 카드번호  1500  3000)
    if _are_amounts(groups) or (len(groups) == 1 and groups[0].endswith("0")):
        return match.group(0)
    return match.group(1) + CARD


def _mask_card(line: str) -> str:
    loose = bool(_CARD_KEYWORDS.search(line))

    def replace_if_card(match: re.Match[str]) -> str:
        token = match.group(0)
        # 별표만 있는 줄은 꾸밈줄이다
        if not re.search(r"\d", token):
            return token
        # *8801234567890은 면세 표시(*)가 붙은 바코드다
        if not loose and _BARCODE.fullmatch(token):
            return token
        return CARD if loose or _CARD_MASK.search(token) else token

    line = _mask_card_groups(line, loose)
    line = _CARD_OCR_DASHED.sub(replace_if_card, line)
    line = _CARD_DASHED.sub(CARD, line)
    line = _CARD_PREFIX_WITH_APPROVAL.sub(CARD, line)
    line = _CARD_RUN.sub(replace_if_card, line)
    return _CARD_LABELED.sub(r"\g<1>" + CARD, line)


def _mask_mobile(match: re.Match[str]) -> str:
    groups = match.group(0).split()
    # "010  2500  5000"은 줄 번호와 금액일 수 있다
    return match.group(0) if len(groups) == 3 and _are_amounts(groups[1:]) else PHONE


def _mask_service(match: re.Match[str]) -> str:
    # "대표 김치  1500  4500"은 단가와 금액이다. 전화 이름표 바로 뒤에 오면 번호로 본다
    if _are_amounts(match.group(0).split()) and not _PHONE_LABEL_BEFORE.search(match.string[: match.start()]):
        return match.group(0)
    return PHONE


def _mask_phone(line: str) -> str:
    line = _INTERNATIONAL.sub(PHONE, line)
    line = _AREA_STRICT.sub(PHONE, line)
    line = _AREA_SPLIT.sub(PHONE, line)
    line = _MOBILE.sub(_mask_mobile, line)
    if _PHONE_KEYWORDS.search(line):
        line = _AREA_LOOSE.sub(PHONE, line)
        line = _SERVICE_LOOSE.sub(_mask_service, line)
        return _LOCAL_LABELED.sub(r"\g<1>" + PHONE, line)
    return _SERVICE_STRICT.sub(PHONE, line)


def _mask_address(line: str) -> str:
    for label in (_ADDRESS_LABEL, _ADDRESS_LABEL_NO_COLON):
        labeled = label.search(line)
        if labeled:
            return line[: labeled.start()] + labeled.group(1) + ADDRESS
    patterns = [_ADDRESS_WITH_SIDO, _ADDRESS_SIDO_ROAD]
    if not _ITEM_TAIL.search(line):
        patterns += [_ADDRESS_NO_SIDO, _ADDRESS_GLUED, _ADDRESS_BROKEN, _ADDRESS_MAIN_ROAD_LINE]
    for pattern in patterns:
        found = pattern.search(line)
        if found:
            return line[: found.start()] + ADDRESS
    return line


def _mask_line(line: str, next_line: str) -> str:
    line = _mask_address(line)
    # 휴대폰 번호는 옆 칸의 금액이나 승인번호와 묶여 카드번호로 가려지기 전에 먼저 본다
    line = _CASH_RECEIPT_ID.sub(lambda m: _mask_cash_receipt_id(m) if m.group("number").startswith("01") else m.group(0), line)
    line = _MEMBER_NAME_LABEL.sub(r"\g<1>" + MEMBER_NAME, line)
    line = _CUSTOMER_NAME.sub(r"\g<1>" + MEMBER_NAME, line)
    line = _CUSTOMER_NAME_NO_COLON.sub(r"\g<1>" + MEMBER_NAME, line)
    line = _NUMBER_AFTER_NAME.sub(r"\g<1>" + MEMBER, line)
    line = _mask_member_point_line(line, next_line)
    line = _MEMBER_NAME_NUMBER_LINE.sub(rf"\g<1>{MEMBER_NAME}\g<2>{MEMBER}\g<3>", line)
    if _MEMBER_KEYWORDS.search(line):
        line = _mask_member(line)
    line = _mask_card(line)
    return _mask_phone(line)


def _is_barcode(token: str) -> bool:
    """13자리 바코드인지. 수입품처럼 88이나 2로 시작하지 않으면 끝자리(검사 숫자)가 맞는지 본다."""
    if _BARCODE.fullmatch(token):
        return True
    if not re.fullmatch(r"\d{13}", token):
        return False
    return sum(int(digit) * (3 if index % 2 else 1) for index, digit in enumerate(token)) % 10 == 0


def _add(marker: str) -> Callable[[re.Match[str]], str]:
    """맞은 갈래의 이름표는 남기고 그 뒤를 표시로 바꾼다."""
    return lambda match: next((group for group in match.groups() if group is not None), "") + marker


def _mask_customer(line: str) -> str:
    """앞의 규칙이 못 본 손님 이름과, 이름 뒤에 남은 번호를 가린다."""
    line = _NAME_NIM.sub(MEMBER_NAME, line)
    line = _NAME_BEFORE_NUMBER.sub(_add(MEMBER_NAME), line)
    line = _CUSTOMER_INFO_NAME.sub(_add(MEMBER_NAME), line)
    line = _POINT_NAME.sub(_add(MEMBER_NAME), line)
    line = _MASKED_NAME_LINE.sub(lambda m: m.group(1) + MEMBER_NAME + (m.group(2) or ""), line)
    line = _NAME_PAREN_LINE.sub(_add(MEMBER_NAME), line)
    line = _NAME_REST.sub(r"\g<1>", line)
    line = _NUMBER_IN_PAREN.sub(_add(MEMBER), line)
    line = _NUMBER_AFTER_MASKED_NAME.sub(_add(MEMBER), line)
    return _NUMBER_TAIL_AFTER_NAME.sub(r"\g<1>", line)


def _mask_cash_receipt_id(match: re.Match[str]) -> str:
    text = match.group("number")
    parts = list(re.finditer(_CASH_PART, text))
    number, end = "", 0
    for part in parts:
        token = part.group(0)
        compact = re.sub(rf"{_DASH}|~", "", token)
        if re.fullmatch(_KEEP, token) or _COMPACT_DATE.fullmatch(token) or _is_barcode(token):
            break
        size = len(number) + len(compact)
        if number:
            # 휴대폰 번호는 11자리다. 01로 시작하지 않으면 카드번호일 수 있어서 19자리까지 본다
            mobile = number.startswith("01")
            if size > (11 if mobile else 19):
                break
            # 옆 칸의 승인번호와 금액. 01012  341200처럼 11자리가 꼭 맞거나 010  1200처럼 010만 있었으면 번호다
            whole = mobile and (size == 11 or (len(number) == 3 and len(compact) == 4))
            if not whole and re.fullmatch(r"\d{8,}|\d{2,}0", compact):
                break
        number, end = number + compact, part.end()
    digits = _count(r"\d", number)
    # 금액은 0으로 시작하지 않고 0으로 끝난다. 뒤에 면세 표시가 붙기도 한다 (12000*)
    amount = re.fullmatch(r"[1-9]\d*0[*＊∗#]{0,2}", number)
    is_id = (
        (number.startswith("0") and digits >= 5)
        or (digits >= 4 and digits < len(number) and not amount)
        or digits >= 8
        or (match.group("label") and digits >= 6 and not amount)
    )
    if not is_id:
        return match.group(0)
    return match.group(1) + match.group("gap") + (PHONE if number.startswith("01") else MEMBER) + text[end:]


def _mask_leftover(line: str) -> str:
    """손님 정보가 찍히는 줄에 남은 긴 번호와 별표 섞인 번호를 가린다. 모양을 몰라도 가리는 마지막 확인이다."""
    if not _CUSTOMER_LINE.search(line):
        return line
    # 금액으로 끝나는 품목 줄이나 승인번호 줄에서는 별표로 가린 번호만 본다
    masked_only = bool(
        _NOT_CUSTOMER_NUMBER.search(line)
        or _CASH_RECEIPT_MASKED.search(line)
        or _ITEM_TAIL.search(line)
        or _ITEM_TAIL_NO_COMMA.search(line)
    )

    card_reward = bool(_CARD_REWARD.search(line))

    def replace(match: re.Match[str]) -> str:
        token = match.group(0)
        if match.group("keep") or _is_barcode(token) or _COMPACT_DATE.fullmatch(token):
            return token
        if card_reward and re.fullmatch(_PRICE_AND_DISCOUNT, token):
            return token
        digits = _count(r"\d", token)
        if digits >= 4 and _count(rf"{_OCR_MASK}|[xX]", token) >= 2:
            return MEMBER
        return MEMBER if digits >= 8 and not masked_only and not _are_amounts([token]) else token

    return _LEFTOVER.sub(replace, line)


def _is_business_number(digits: str) -> bool:
    """사업자번호 10자리의 끝자리(검사 숫자)가 맞는지."""
    numbers = [int(digit) for digit in digits]
    total = sum(number * weight for number, weight in zip(numbers, (1, 3, 7, 1, 3, 7, 1, 3, 5)))
    return (total + numbers[8] * 5 // 10 + numbers[9]) % 10 == 0


def _mask_staff(line: str) -> str:
    """가게 대표자와 계산원의 이름을 가린다."""
    line = _CASHIER.sub(rf"\g<1>\g<2>{STAFF_NAME}", line)
    for pattern in (_OWNER, _OWNER_NO_COLON, _OWNER_BROKEN, _OWNER_AFTER_BUSINESS_NUMBER, _OWNER_AFTER_BROKEN_NUMBER, _NAME_BEFORE_TEL):
        line = pattern.sub(_add(STAFF_NAME), line)
    line = _OWNER_BEFORE_BUSINESS_NUMBER.sub(
        lambda m: m.group(1) + STAFF_NAME if _is_business_number(m.group(2)) else m.group(0), line
    )
    return _NAME_AFTER_DATE.sub(r"\g<1>" + STAFF_NAME, line)


def _mask_card_start(line: str) -> str:
    """카드라는 말이 있는 줄에 앞자리만 남은 카드번호를 가린다. 가격과 할인(4500-450)은 둔다."""
    discount = bool(_DISCOUNT.search(line))

    def replace(match: re.Match[str]) -> str:
        first, second = match.groups()
        like_price = first.endswith("0")
        named = bool(_CARD_NAME_BEFORE.search(line[max(0, match.start() - 20) : match.start()]))
        # 카드번호 앞자리는 4-2나 4-4로 나뉜다. 카드 이름 바로 뒤의 4-4는 할인이 10원 단위일 때만 가격으로 본다
        like_discount = len(second) == 3 or (len(second) == 4 and (second.endswith("0") or not named))
        if like_price and like_discount and int(second) < int(first):
            return match.group(0)
        if discount:
            # 할인 줄에서는 카드 이름 바로 뒤에 오고 가격일 수 없는 것만 본다
            card = named and not like_price
        else:
            card = not (like_price and _AMOUNT.search(line[match.end():]))
        return CARD if card else match.group(0)

    line = _CARD_START_ONLY.sub(replace, line)
    return line if discount else _CARD_START_SPLIT.sub(r"\g<1>" + CARD, line)


def _mask_rest(line: str) -> str:
    """앞의 규칙이 모두 끝난 줄에서 남은 이름과 번호 조각을 덧붙여 가린다."""
    line = _CARD_PIECE.sub(CARD, line)
    line = _CARD_BROKEN.sub(CARD, line)
    if _CARD_KEYWORDS.search(line.replace(CARD, "")):
        line = _CARD_BROKEN_LABELED.sub(CARD, line)
        line = _CARD_LABELED_LEAD.sub(r"\g<1>", line)
        line = _CARD_LABELED_SPLIT.sub(_mask_card_split, line)
        line = _mask_card_start(line)
        line = _CARD_TAIL.sub(r"\g<1>", line)
    line = _CARD_REST.sub(r"\g<1>", line)
    if not _DISCOUNT.search(line):
        line = _CARD_REST_END.sub(r"\g<1>", line)
    line = _CARD_LEAD.sub("", line)
    line = _PHONE_PIECE.sub(PHONE, line)
    line = _PHONE_BROKEN.sub(_add(PHONE), line)
    line = _ADDRESS_BEFORE_PHONE.sub(ADDRESS, line)
    line = _CASH_RECEIPT_ID.sub(_mask_cash_receipt_id, line)
    line = _mask_customer(line)
    line = _ACCOUNT.sub(_add(ACCOUNT), line)
    line = _ACCOUNT_WITH_HOLDER.sub(_add(ACCOUNT), line)
    return _mask_staff(_mask_leftover(line))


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
                or (_ADDRESS_OPEN_PAREN.search(before) and _ADDRESS_CLOSE_PAREN.match(line))
                or (rest and not _ADDRESS_NUMBERED.search(before))
                or (_ADDRESS_NAME_END.search(before) and _ADDRESS_LOT_LINE.match(line))
                or (_ADDRESS_ROAD_END.search(before) and _ADDRESS_BUILDING_LINE.match(line))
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


def _mask_split_staff(lines: list[str], masked: list[str]) -> None:
    """구매일 줄에서 떨어진 계산원 이름을 가린다. masked를 바로 고친다."""
    for index in range(1, len(lines) - 1):
        before, after = lines[index - 1], lines[index + 1]
        if masked[index] == lines[index] and _DATE_SERIAL_LINE.search(before) and _ITEM_HEADER.search(after):
            masked[index] = _NAME_LINE.sub(r"\g<1>" + STAFF_NAME, lines[index])


def _mask_split_number(lines: list[str], masked: list[str]) -> None:
    """이름표만 있는 줄의 바로 아래(없으면 위) 줄에 있는 번호를 가린다. masked를 바로 고친다."""

    def is_card(value: str) -> bool:
        return _count(_D, value) >= 12 and _mask_card("카드번호 " + value) == "카드번호 " + CARD

    def is_member(value: str) -> bool:
        # "1500  2  3000"이나 "1.200  2  2.400" 같은 금액 줄과 헷갈리지 않게, 묶음이 고르게 긴 것만 본다
        groups = re.split(rf"{_DASH}|\s+", value)
        if "." in value or min(map(len, groups)) < 4 or sum(map(len, groups)) < 8:
            return False
        return len(groups) != 2 or bool(_MASK.search(value))

    def is_labeled_member(value: str) -> bool:
        # "회원번호"라고 분명히 적혀 있으면 짧아도 본다. 0으로 끝나는 숫자는 쉼표 없는 금액일 수 있어 둔다
        groups = value.split()
        if is_member(value):
            return True
        if "." in value or min(map(len, groups)) < 4 or all(re.fullmatch(r"\d{1,7}0", group) for group in groups):
            return False
        return _mask_member("회원번호 " + value) == "회원번호 " + MEMBER

    def is_phone(value: str) -> bool:
        return _mask_phone("TEL " + value) == "TEL " + PHONE

    kinds = (
        (_MEMBER_NUMBER_LABEL_ONLY, MEMBER, is_labeled_member),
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
                value = lines[near].strip()
                if not _NUMBER_ONLY.fullmatch(value) or re.search(_KEEP, value) or _COMPACT_DATE.fullmatch(value):
                    continue
                if matches(value):
                    masked[near] = _indent(lines[near]) + marker
                    break
            break


def mask_personal_info(text: str) -> str:
    """영수증 글자에서 카드번호, 전화번호, 회원번호, 회원 이름, 주소와
    가게 대표자·계산원 이름, 계좌번호를 표시로 바꾼다.

    줄바꿈과 나머지 글자는 그대로 둔다.
    """
    raw_lines = text.splitlines(keepends=True)
    originals = [raw_line.rstrip("\r\n") for raw_line in raw_lines]
    printed = [_CARD_PRINTED.search(line) for line in originals]
    lines = [_CARD_PRINTED.sub(_CARD_PRINTED_AS, line, count=1) for line in originals]
    masked = [_mask_line(line, next_line) for line, next_line in zip(lines, lines[1:] + [""])]
    _mask_split_address(lines, masked)
    _mask_split_number(lines, masked)
    _mask_split_staff(lines, masked)
    masked = [_mask_rest(line) for line in masked]
    masked = [
        line.replace(_CARD_PRINTED_AS, label.group(0), 1).replace("\ue000", "") if label else line
        for line, label in zip(masked, printed)
    ]
    return "".join(
        new_line + raw_line[len(line):] for new_line, line, raw_line in zip(masked, originals, raw_lines)
    )
