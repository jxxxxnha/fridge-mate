"""주문내역 캡처 주소에서 개인정보와 배송 정보를 빼는 것(#250) 시험.

영수증 주소와 같이 쓰는 규칙은 test_delivery.py가 본다. 여기서는 주문내역처럼 보이지 않아도 늘 빼는지를 본다.
이름, 주소, 번호, 상품은 모두 지어낸 값이다. 화면은 쇼핑앱에 흔한 배치를 짐작한 것이고, 실제 화면을 옮긴 것이 아니다.
실행: ai-server 폴더에서 python -m unittest discover -s tests
"""

import asyncio
import traceback
import unittest
from unittest import mock

import test_delivery as shared
import thread_worker
from test_receipt_text import boxes

from app import delivery, ocr, receipt_text
from app.delivery import drop_delivery_info, drop_order_delivery_info
from app.ocr import OcrError
from app.privacy import mask_personal_info
from app.receipt_text import read_masked_order_capture, read_masked_receipt

setUpModule = thread_worker.use_thread_worker


def clean(text: str) -> str:
    """주문내역 캡처 주소가 LLM에 보내기 전에 하는 것과 같은 순서 (app/receipt_text.py)."""
    return drop_order_delivery_info(mask_personal_info(text))


ITEM, END = shared.ITEM, shared.END

# 영수증 주소에서는 찾지 않는 이름표
MORE_DROPPED = [
    "배송 받으실 분 홍길동",
    "배송받는 분  홍길동",
    "상품 받는 분: 홍길동",
    "받는 고객  홍길동",
    "수신자  홍길동",
    "수신자명 홍길동",
    "받을분 홍길동",
    "발신인 홍길동",
    "송금인 홍길동",
    "보내는이 홍길동",
    "대리수령인 홍길동",
    "직접 수령  홍길동",
    "선물 받는 분  홍길동",
    "고객님 성함 홍길동",
    "환불 계좌  가나은행 123-456-789012 홍길동",
    "가상계좌 가나은행 12345678901234",
    "개인통관고유부호  P123456789012",
    "네이버 아이디: gildong***",
    "gildong123님",
    "gildong님",
    "생년월일 2001-01-23",
    "배송기사 김가나",
    "담당 택배기사  김가나",
    "배송 담당자  김가나",
    "배송 담당 김가나",
    "쿠팡친구 김가나",
    "선물하신 분 홍길동",
    "홍길동 님의 주문이 완료되었어요",
    "홍길동 회원님, 주문이 완료되었습니다",
    "사아자이 101동 1203호",
    "우편번호 01234",
    "(01234)",
    # "번호"라는 말이 없는 번호
    "송장 1234-5678-9012",
    "주문ID 12345678",
    "ORD-20261224-0001234",
]
# 이름표 없이 적힌 공동현관 비밀번호. 앞의 넷은 영수증 주소도 뺀다
DOOR_CODES = [
    "현관 1234 누르세요",
    "현관문 #1234 입니다",
    "1층 현관 1234 이에요",
    "출입문 1234 입니다",
    "정문 1234 누르세요",
    "도어락 1234",
    "택배함 1234",
    "현관 비밀 1234",
]
# 이름표가 값과 다른 줄에 있거나, 바로 아래에 "총 결제금액"이 오는 화면. (빼기 전, 뺀 뒤)
MORE_SPLIT = [
    ("생년월일\n1990.01.02", ""),
    ("생년월일\n2001-03-04", ""),
    ("생년월일\n1990년 1월 2일", ""),
    ("이름\n생년월일\n홍길동\n2001.03.04", ""),
    ("주문번호\n20261220-0001234", ""),
    ("주문번호\n20261224ABC123", ""),
    ("주문번호\nB1XY00ABCD", ""),
    ("주문번호\n2026.12.24", "2026.12.24"),
    ("생년월일\n900102\n주문일\n2026.12.24", "주문일\n2026.12.24"),
    ("환불계좌\n국민은행\n123456-78-901234\n홍길동", ""),
    ("배송지\n국산 은행", "국산 은행"),
    # 줄이 바뀐 주소
    ("받는주소  서울특별시 가나구 다라로 12\n사아자이 101-1203", ""),
    ("받는주소  서울특별시 가나구 다라로\n235 사아시티 101동\n1203호", ""),
    ("주문번호 1234567890\n1000ml 우유", "1000ml 우유"),
    # 배송 정보 바로 아래에 온 상품 이름
    ("배송메모\n문 앞에 놔주세요\n비비고 왕교자\n총 2개  15,960원", "비비고 왕교자\n총 2개  15,960원"),
    ("배송메모  문 앞\n비비고 왕교자\n옵션: 매운맛\n수량 1개", "비비고 왕교자\n옵션: 매운맛\n수량 1개"),
    ("홍길동\n사아자이 101동 1203호\n현관 1234 누르세요", ""),
    ("배송 요청사항\n아이가 자요\n1층 로비 1234 입니다\n총 결제금액  5,980원", "총 결제금액  5,980원"),
    ("배송 요청사항\n현관 1234 누르세요\n총 상품금액  5,980원", "총 상품금액  5,980원"),
    ("배송 요청사항\n홍길동 집이에요\n총 결제금액  5,980원", "총 결제금액  5,980원"),
    # 주문 건수와 결제 금액을 같이 적은 줄도 상품 가격이 아니다. 떨어져 찍힌 칸은 빈칸 두 개로 이어진다
    ("배송 요청사항\n빨간 대문 옆 항아리\n총 1건 결제  5,980원", "총 1건 결제  5,980원"),
    ("010-1234-5678\n홍길동\n총 1건  결제금액  5,980원", "총 1건  결제금액  5,980원"),
    ("배송지\n홍길동\n총 5,980원", "총 5,980원"),
    ("홍길동\n문 앞에 놔주세요", ""),
    ("홍길동\n현관 1234 누르세요", ""),
    ("홍길동\n010-1234-5678\n서울특별시 가나구 다라로 12\n현관 1234 누르세요", ""),
]
MORE_KEPT = [
    "선물 받는 분이 좋아하는 한우 세트  50,000원",
    "선물 받는 분 추천 과일 바구니",
    "무통장입금  5,980원",
    "ABC주스 1L, 2개",
    "직접 만든 손두부 300g  2,000원",
    "주문 2026-12-24",
    "주문 20261224",
    "주문 26-12-24",
    "국산 은행 200g",
    "2026.12.24 주문",
    "총 12,340원",
]

# 앱마다 다른 배치를 짐작한 화면. (이름, 화면 글자, 남아야 하는 줄)
SCREENS = [
    (
        "이름과 가격이 다른 줄",
        """주문 상세
2026. 12. 24 주문
주문번호 1000123456789
배송완료 · 12/25(금) 도착
국내산 깐마늘, 300g, 2개
5,980 원 · 1개
장바구니 담기
교환, 반품 신청
취소완료
무항생제 특란, 30구, 1개
8,900 원 · 1개
받는사람 정보
받는사람  홍길동
연락처  010-1234-5678
받는주소  서울특별시 가나구 다라로 12, 101동 1203호
배송요청사항  문 앞 (공동현관 비밀번호: #2580*)
총 결제금액  5,980 원""",
        ["2026. 12. 24 주문", "국내산 깐마늘, 300g, 2개", "5,980 원 · 1개", "취소완료", "무항생제 특란, 30구, 1개", "총 결제금액  5,980 원"],
    ),
    (
        "가격 옆에 수량",
        """주문 내역 상세
주문번호 2351234567890
[가나농장] 친환경 애호박 2개입
3,980원  4,980원  3개
배송완료
[다라목장] 유기농 우유 900ml
4,250원  1개
결제금액  16,190원
주문자명  홍길동
보내는 분  홍길동
결제일시  2026-12-24 21:03:11
배송 정보
받는 분  김가나
핸드폰  010-1234-5678
주소  (01234) 서울특별시 가나구 다라로 12 (마바동, 사아아파트) 101동 1203호
공동현관 출입방법  공동현관 비밀번호 (2580#)""",
        ["[가나농장] 친환경 애호박 2개입", "3,980원  4,980원  3개", "[다라목장] 유기농 우유 900ml", "결제금액  16,190원", "결제일시  2026-12-24 21:03:11"],
    ),
    (
        "옵션과 추천 상품",
        """주문상세정보
2026.12.24. 21:03 주문
주문번호 2026122412345678
구매확정완료
가나상회 톡톡문의
햇 감자 3kg 특품
옵션: 중간크기 3kg 2박스
수량 1개
19,800원  15,900원
배송지
홍길동(우리집)
010-1234-5678
01234
서울특별시 가나구 다라로 12 사아아파트 101동 1203호
배송메모  부재 시 경비실에 맡겨 주세요
총 결제금액  15,900원
이 상품과 함께 구매한 상품
고구마 5kg  21,900원""",
        ["햇 감자 3kg 특품", "옵션: 중간크기 3kg 2박스", "수량 1개", "19,800원  15,900원", "이 상품과 함께 구매한 상품", "고구마 5kg  21,900원"],
    ),
    (
        "제목이 잘린 화면",
        """홍길동
서울특별시 가나구 다라로 12 101동 1203호
문 앞에 놔주세요
깐마늘 200g, 2개
5,980원""",
        ["깐마늘 200g, 2개", "5,980원"],
    ),
    (
        "카드 전표가 같이 찍힌 화면",
        """결제 상세
가나카드  승인번호 30012345
카드번호  9876-54**-****-3210
부가세  452원
사업자번호  123-45-67890
받는사람  홍길동
공동현관 비밀번호  #2580
휴대폰  010-1234-5678
두부 300g, 2개
3,000원""",
        ["두부 300g, 2개", "3,000원"],
    ),
    (
        "드문 이름표",
        """상품준비중
국산 콩나물 300g
1,280원  2개
배송 받으실 분 홍길동
HP 010-1234-5678
도로명  서울특별시 가나구 다라로 12
상세주소  101동 1203호
현관 비밀번호  2580
총 2,560원""",
        ["국산 콩나물 300g", "1,280원  2개", "총 2,560원"],
    ),
]
SECRETS = [
    "홍길동", "김가나", "010-1234", "5678", "다라로", "사아아파트", "마바동", "101동", "1203", "2580", "3210", "경비실", "(01234)",
    "1000123456789", "2351234567890", "2026122412345678",
]


class AlwaysDropTest(unittest.TestCase):
    def test_drops_without_any_order_word(self):
        # 앞뒤에 상품 줄만 있어 주문내역으로 볼 말이 없다
        for line in (*shared.DROPPED, *MORE_DROPPED, *DOOR_CODES):
            with self.subTest(line=line):
                self.assertEqual(clean(f"{ITEM}\n{line}\n{END}"), f"{ITEM}\n{END}")

    def test_keeps_items_prices_and_dates(self):
        for line in (*shared.KEPT, *MORE_KEPT):
            for before in ("", "주문자: 홍길동\n", "010-1234-5678\n", "문 앞에 놔주세요\n"):
                with self.subTest(line=line, before=before):
                    self.assertEqual(clean(f"{before}{line}\n{END}"), f"{line}\n{END}")

    def test_values_on_other_lines(self):
        for text, expected in (*shared.SPLIT, *MORE_SPLIT, ("배송 받으실 분\n홍길동", ""), ("환불 계좌\n가나은행 123-456-789012", "")):
            expected = f"{expected}\n" if expected else ""
            with self.subTest(text=text):
                self.assertEqual(clean(f"{text}\n{END}"), f"{expected}{END}")

    def test_keeps_every_ingredient(self):
        for shape in ("{}", "{} 200g", "국내산 {}", "{}\n1,500원", "[가나농장] {} 1kg, 2개", "{} 2개입, 3개"):
            lost = [name for name in shared.default_units() if shape.format(name) not in clean(f"수신자  홍길동\n{shape.format(name)}\n{END}")]
            with self.subTest(shape=shape):
                self.assertEqual(lost, [])

    def test_screens(self):
        for name, text, kept in SCREENS:
            with self.subTest(name):
                result = clean(text)
                for secret in SECRETS:
                    self.assertNotIn(secret, result)
                for line in kept:
                    self.assertIn(line, result.split("\n"))

    def test_same_as_receipt_address_when_it_looks_like_an_order(self):
        # 흔한 이름표만 있는 화면은 두 주소의 결과가 같다
        self.assertEqual(clean(shared.DETAIL), shared.DETAIL_CLEAN)

    def test_drops_everything_the_receipt_address_drops(self):
        # 영수증처럼 보여도 주문내역 주소가 영수증 주소보다 더 남기면 안 된다
        for text, expected in shared.MIXED:
            with self.subTest(text=text):
                for line in clean(text).split("\n"):
                    self.assertTrue(any(line in kept for kept in expected.split("\n")), line)

    def test_receipt_address_does_not_use_the_new_labels(self):
        for text in (*shared.RECEIPTS, *(f"가나마트\n{line}\n{END}\n승인번호 30012345" for line in MORE_DROPPED)):
            masked = mask_personal_info(text)
            with self.subTest(text=text), mock.patch.object(delivery, "_mark_order_labels", side_effect=AssertionError):
                self.assertEqual(drop_delivery_info(masked), masked)

    def test_empty_text(self):
        self.assertEqual(clean(""), "")
        self.assertEqual(clean("수신자 홍길동"), "")

    def test_long_lines_finish_quickly(self):
        for text in ["Ab " * 3000 + "1", "a." * 5000 + "@", "a" * 20000, "가" * 10000, "택배 " * 5000, " " * 20000 + "x", "받는 " * 3000, "현관 " * 4000, "주문  " * 3000, "송장 " * 3000, "20261224-" * 2000, "| " * 5000]:
            with self.subTest(text=text[:12]):
                started = shared.time.perf_counter()
                drop_order_delivery_info(text)
                self.assertLess(shared.time.perf_counter() - started, 2)


class ReadMaskedOrderCaptureTest(unittest.TestCase):
    """사진에서 글자를 읽는 곳부터. 영수증과 같은 틀(test_receipt_text.py)을 쓴다."""

    ROWS = boxes(("가나카드", "승인번호 30012345"), ("받는사람", "홍길동"), ("공동현관 비밀번호", "#2580"), ("깐마늘 200g, 2개", "5,980원"))

    def read(self, reader) -> str:
        with mock.patch.object(ocr, "read_boxes_sync", return_value=self.ROWS):
            return asyncio.run(reader(b"photo"))

    def test_order_address_always_drops(self):
        self.assertEqual(self.read(read_masked_order_capture), "가나카드  승인번호 30012345\n깐마늘 200g, 2개  5,980원")

    def test_receipt_address_still_decides_by_text(self):
        with mock.patch.object(receipt_text, "drop_order_delivery_info", side_effect=AssertionError):
            self.assertEqual(self.read(read_masked_receipt), drop_delivery_info(mask_personal_info(
                "가나카드  승인번호 30012345\n받는사람  홍길동\n공동현관 비밀번호  #2580\n깐마늘 200g, 2개  5,980원"
            )))

    def test_error_does_not_hold_text(self):
        # 변수 값까지 남기는 오류 수집 도구가 있어도 가리지 않은 글자가 보이지 않아야 한다
        with mock.patch.object(receipt_text, "drop_order_delivery_info", side_effect=lambda text: int(text)):
            try:
                self.read(read_masked_order_capture)
            except OcrError as error:
                self.assertIsNone(error.__context__)
                details = "".join(traceback.TracebackException.from_exception(error, capture_locals=True).format())
            else:
                self.fail("OcrError가 나야 한다")
        self.assertIn("ValueError", details)
        for secret in ("2580", "깐마늘"):
            self.assertNotIn(secret, details)


if __name__ == "__main__":
    unittest.main()
