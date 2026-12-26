"""이름, 번호, 가게 이름의 모양을 자동으로 섞어 보는 개인정보 가리기 시험 (#241).

예시를 하나씩 막다 보면 비슷한 모양에서 다시 샌다. 그래서 이름표, 이름, 번호, 끊긴 자리를 섞은 줄을 만들어 본다.

- 번호: 새 규칙을 넣기 전의 코드(6e6a467)가 줄마다 남기던 글자 수를 privacy_shapes_baseline.txt에 적어 두었다.
  한 줄이라도 그보다 숫자나 이름이 더 남으면 실패한다. 파일은 줄 하나에 글자 하나다 (0-9, a-z, 36 이상은 z).
- 깨진 번호: 영수증이 가운데를 가린 카드번호와 현금영수증 번호가 깨져 읽힌 모양이다. 숫자가 하나라도 남으면 실패한다.
- 가게 이름: 인식 결과(store_name)에 쓰니 가려지면 실패한다.

이름과 번호는 모두 지어낸 값이다. 아래 목록이나 STEP을 바꾸면 기준 파일도 같은 순서로 다시 만들어야 한다.
"""

import itertools
import re
import unittest
from collections.abc import Iterator
from pathlib import Path

from app.privacy import mask_personal_info

BASELINE = Path(__file__).with_name("privacy_shapes_baseline.txt")
CODES = "0123456789abcdefghijklmnopqrstuvwxyz"
# 모두 돌리면 오래 걸려서 고르게 건너뛴다. 묶음 크기와 나누어떨어지지 않는 수여야 한쪽으로 쏠리지 않는다
STEP = 17

LABELS = [
    "고객: ", "고 객 : ", "고객명: ", "고객님: ", "회원: ", "회원명: ", "성명: ", "[고객정보]  ", "[회원정보]  ",
    "받은포인트:  ", "포인트: ", "고객  ", "",
]
NAMES = ["가나다", "가나*", "가*다", "가나0", "가**라", "가나다님", "가나*님", "가나다 님"]
JOINS = ["({})", "{}", " {}", "  {}", ":{}", ": {}", " ({})", "({}"]
NUMBER_LABELS = [
    "카드번호: ", "신용카드\n", "회원번호\n", "회원번호: ", "현금영수증 ", "TEL ", "전화번호\n", "신한카드  ", "멤버십 ", "",
]
NUMBERS = [
    "12345678", "1234-5678", "1234567890", "1234-56-789", "123-45-67890", "1234-5678-9000", "12345***",
    "010-1234-5678", "01012345678", "010-****-5678", "02-123-4567",
    "1234-56**-****-7890", "1234-5678-9012-3456", "123456******7890", "567812**-7890",
]


def broken(number: str) -> Iterator[str]:
    """OCR이 번호를 두 칸으로 나누거나 -와 *를 다른 글자로 읽은 모양."""
    yield number
    marks = [index for index, char in enumerate(number) if char in "-*"]
    for index in [*marks[:3], len(number) // 2]:
        for gap in ("  ", " "):
            yield number[:index] + gap + number[index:]
            yield number[: index + 1] + gap + number[index + 1:]
    if "-" in number:
        last = number.rfind("-")
        for char in "._~":
            yield number.replace("-", char, 1)
            yield number[:last] + char + number[last + 1:]
    if "*" in number:
        yield number.replace("*", "X")
        yield number.replace("*", "×")


def shapes() -> Iterator[str]:
    numbers = [shape for number in NUMBERS for shape in broken(number)]
    named = itertools.product(LABELS, NAMES, JOINS, numbers)
    for label, name, join, number in itertools.islice(named, 0, None, STEP):
        yield label + name + join.format(number)
    for label, number in itertools.product(NUMBER_LABELS, numbers):
        yield label + number


def left_over(masked: str) -> int:
    """표시를 뺀 글자에 남은 숫자와 이름 글자 수."""
    return len(re.findall(r"\d|[가나다라]", re.sub(r"\[[가-힣]+\]", "", masked)))


CARD_LABELS = ["신용카드 ", "체크카드  ", "카드번호: ", "4DA체크카드  "]
CARD_HEADS = ["5678-12", "5678-1234", "567-12"]
CARD_FILLS = ["#--", "--", "-*-", "-  _", "**-****-", "  __  -", "##-####-", "~**", "_ _", "-#*-*"]
CARD_TAILS = ["3456", "567*", "567*8", "567* 70", "345678", "567※ 89"]
CASH_LABELS = ["현금(소득공제): ", "현금소득공제):", "현금영수증(소득공제)  : ", "식별번호: ", "식별정보:[자진발급]  "]
CASH_NUMBERS = ["0101234", "01012345", "010123", "010*1234", "010#1234", "010-**-1234", "1234567", "1234**5678"]


def broken_numbers() -> Iterator[str]:
    """가운데를 가린 번호가 깨져 읽힌 모양."""
    for label, head, fill, tail in itertools.product(CARD_LABELS, CARD_HEADS, CARD_FILLS, CARD_TAILS):
        yield label + head + fill + tail
    # 카드라는 말이 없으면 앞 네 자리가 다 있을 때만 본다
    for head, fill, tail in itertools.product(CARD_HEADS[:2], CARD_FILLS, CARD_TAILS):
        yield "다  " + head + fill + tail
    for label, number in itertools.product(["[카드번호]", "[카드번호]  ", "[카드 번호] : "], ["567812", "56781234", "5678-12", "5678-1234"]):
        yield label + number
    for label, number in itertools.product(CASH_LABELS, CASH_NUMBERS):
        yield label + number
    # 번호가 빈칸으로 나뉜 것
    for label, gap, fill in itertools.product(PRINTED_CARD_LABELS, GAPS, ["", "**", "##", "＊＊", "__"]):
        yield label + gap + "5678" + gap + "12" + fill
        if fill:
            yield label + gap + "5678" + gap + "12" + fill + gap + fill * 2 + gap + "3456"
    for label, gap, parts in itertools.product(
        CASH_LABELS, GAPS, [("010", "1234"), ("010", "12", "345678"), ("01012", "345678"), ("010", "1234", "5678"), ("0101234", "5678")]
    ):
        yield label + gap.join(parts)


GAPS = [" ", "  ", "   "]
PRINTED_CARD_LABELS = ["[카드번호]", "[카드번호] :", "[ 카드번호 ]", "[카드 번호]", "<카드번호>", "카드번호", "카드번호:"]


def prices() -> Iterator[tuple[str, str]]:
    """카드라는 말이 있는 줄의 가격과 할인. (줄, 남아야 하는 금액)"""
    words = ["카드할인", "카드행사", "카드쿠폰", "카드적립", "카드 청구할인", "신용카드 할인", "가나카드 즉시할인", "두부  카드할인", "신용카드 두부", "카드", "신용카드"]
    amounts = ["4500-450", "3980-398", "5900-1180", "3980 -398", "3980 - 398", "4500--450", "4500–450"]
    for word, gap, amount, after in itertools.product(words, GAPS, amounts, ["", "  4,050", "  3582"]):
        yield word + gap + amount + after, amount + after


def next_columns() -> Iterator[tuple[str, str]]:
    """번호 옆 칸의 승인번호, 금액, 구매일. (줄, 남아야 하는 옆 칸)"""
    numbers = ["[카드번호]  5678  12", "[카드번호]  5678-12**-****-3456", "신용카드  5678-12", "신용카드  5678-12#--"]
    numbers += ["현금(소득공제): 010  1234", "현금영수증  01012  345678", "현금영수증  010-****-5678", "현금영수증  0101234"]
    for number, after in itertools.product(numbers, ["30012345", "12,000", "23500", "2026-12-10"]):
        yield number + "  " + after, after


STORES = [
    "이마트", "강남점", "노원점", "신촌점", "홈플러스", "노브랜드", "코스트코", "다이소", "하나로마트", "한살림", "초록마을",
    "가나마트", "가나마켓", "가나유통", "가나상회", "다라정육점", "다라베이커리", "다라식자재", "다라생협", "가나반찬", "가나떡집",
    "김가네", "장보고", "고향집", "우리집", "현대몰", "서울식당", "이마트 강남점",
]
STORE_LINES = [
    "{}",
    "상호: {} 전화번호:02-123-4567",
    "상호:{}  TEL:02-123-4567",
    "매장: {} 전화번호: 02-123-4567",
    "점포:{} 전화번호:02-123-4567",
    "{}  TEL:02-123-4567",
    "{} TEL:",
    "{}  02-123-4567",
    "2026-12-10 14:23  {}",
    "2026-12-10 14:23:05  {}  NO:1234",
    "2026-12-10  {}",
    "123-45-67890 {}",
    "123-45-67890 {} 02-123-4567",
    "123-45-67890 {}  TEL:02-123-4567",
    "{}  123-45-67890  대표자:김가나",
    "대표자:{} 김가나",
    "{} 대표자 김가나",
    "신한 123-4567-89012({})",
]


class PrivacyShapesTest(unittest.TestCase):
    def test_leaves_no_more_than_before(self):
        baseline = "".join(BASELINE.read_text(encoding="utf-8").split())
        lines = list(shapes())
        self.assertEqual(len(lines), len(baseline), "모양 목록이 바뀌면 기준 파일도 다시 만들어야 한다")
        worse = []
        for line, code in zip(lines, baseline):
            masked = mask_personal_info(line)
            if left_over(masked) > CODES.index(code):
                worse.append(f"{line!r} -> {masked!r}")
        self.assertEqual(worse[:10], [], f"전보다 더 남는 줄 {len(worse)}개")

    def test_leaves_nothing_of_broken_numbers(self):
        for text in broken_numbers():
            with self.subTest(text=text):
                masked = re.sub(r"\[[가-힣 ]+\]|^4DA", "", mask_personal_info(text))
                self.assertNotRegex(masked, r"\d")

    def test_keeps_prices_and_next_columns(self):
        for text, kept in itertools.chain(prices(), next_columns()):
            with self.subTest(text=text):
                self.assertTrue(mask_personal_info(text).endswith(kept), mask_personal_info(text))

    def test_keeps_store_names(self):
        for store, line in itertools.product(STORES, STORE_LINES):
            text = line.format(store)
            with self.subTest(text=text):
                self.assertIn(store, mask_personal_info(text))


if __name__ == "__main__":
    unittest.main()
