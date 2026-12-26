"""가린 영수증 글자만 꺼내기(AI-9, #127) 시험.

PaddleOCR 모델은 부르지 않고, 글자 상자를 지어내서 넣는다. 번호, 주소, 가게 이름은 모두 지어낸 가짜다.
실제 영수증에서 베끼지 않는다.
실행: ai-server 폴더에서 python -m unittest discover -s tests
"""

import asyncio
import contextlib
import io
import logging
import traceback
import unittest
from unittest import mock

import thread_worker

from app import ocr, receipt_text
from app.ocr import OcrBox, OcrError
from app.receipt_text import read_masked_receipt


setUpModule = thread_worker.use_thread_worker


def boxes(*rows: tuple[str, ...]) -> list[OcrBox]:
    """줄마다 칸 글자를 받아 PaddleOCR이 준 것 같은 상자 목록을 만든다."""
    return [
        OcrBox(
            text=text,
            score=0.99,
            box=((x, y), (x + 100, y), (x + 100, y + 20), (x, y + 20)),
        )
        for y, row in ((index * 40, row) for index, row in enumerate(rows))
        for x, text in ((column * 150, text) for column, text in enumerate(row))
    ]


# (영수증 상자, 가린 뒤 기대 글자). 모양이 다른 가짜 영수증 세 장이다
MART = (
    boxes(
        ("다라마트 가나점",),
        ("사업자번호", "123-45-67890"),
        ("주소", "서울특별시 가나구", "다라로 12, 3층"),
        ("TEL", "02", "123", "4567"),
        ("2026-12-10", "14:23"),
        ("상품명", "단가", "수량", "금액"),
        ("서울우유 1L", "2,900", "2", "5,800"),
        ("8809876543210", "두부", "1", "1,500"),
        ("혼다시 우동", "4,500", "1", "4,500"),
        ("행사할인", "-1,000"),
        ("합계", "10,800"),
        ("신용카드", "1234", "56**", "****", "7890"),
        ("승인번호", "30012345"),
        ("회원번호", "1234", "5678", "9012"),
        ("포인트 적립", "68점"),
    ),
    """다라마트 가나점
사업자번호  123-45-67890
주소  [주소]
TEL  [전화번호]
2026-12-10  14:23
상품명  단가  수량  금액
서울우유 1L  2,900  2  5,800
8809876543210  두부  1  1,500
혼다시 우동  4,500  1  4,500
행사할인  -1,000
합계  10,800
신용카드  [카드번호]
승인번호  30012345
회원번호  [회원번호]
포인트 적립  68점""",
)
CONVENIENCE_STORE = (
    boxes(
        ("바사편의점 아자점", "031-987-6543"),
        ("경기도 마바시", "사아구 자차로 345", "(카타동)"),
        ("삼각김밥", "1", "1200"),
        ("바나나우유", "2", "3400"),
        ("컵라면", "1", "1500"),
        ("카드번호:", "123456", "******", "7890"),
        ("멤버십", "9350", "****", "****", "1234"),
        ("고객센터", "1588", "1234"),
    ),
    """바사편의점 아자점  [전화번호]
[주소]
삼각김밥  1  1200
바나나우유  2  3400
컵라면  1  1500
카드번호:  [카드번호]
멤버십  [회원번호]
고객센터  [전화번호]""",
)
# 사진이 기울어 이름표와 값이 다른 줄로 나뉜 영수증
TILTED = (
    boxes(
        ("주소:",),
        ("가나시 다라구 마바로 45",),
        ("2층 201호",),
        ("전화번호",),
        ("010-1234-5678",),
        ("달걀 30구",),
        ("7,990", "1", "7,990"),
        ("회원번호",),
        ("1234567890",),
        ("카드번호",),
        ("1234567812345678",),
    ),
    """주소:
[주소]
[주소]
전화번호
[전화번호]
달걀 30구
7,990  1  7,990
회원번호
[회원번호]
카드번호
[카드번호]""",
)

# 영수증 대신 올린 쇼핑앱 주문내역 캡처 (#250)
ORDER_CAPTURE = (
    boxes(
        ("2026.12.24 주문",),
        ("주문번호", "9876543210123"),
        ("깐마늘 200g, 2개",),
        ("5,980원", "장바구니 담기"),
        ("받는사람", "홍길동"),
        ("연락처", "010-1234-5678"),
        ("받는주소", "서울특별시 가나구 다라로 12"),
        ("배송요청사항", "문 앞 (공동현관 #2580*)"),
        ("총 결제금액", "5,980원"),
    ),
    """2026.12.24 주문
깐마늘 200g, 2개
5,980원  장바구니 담기
총 결제금액  5,980원""",
)

# 밖으로 나가면 안 되는 값. 위 가짜 영수증에 넣은 번호와 주소의 조각이다
SECRETS = [
    "1234567812345678", "56**", "123  4567", "987-6543", "010-1234", "1234  5678", "1234567890",
    "9350", "1588", "다라로", "자차로", "마바로", "201호", "홍길동", "2580", "9876543210123",
]


def read(found: list[OcrBox]) -> str:
    with mock.patch.object(ocr, "read_boxes_sync", return_value=found):
        return asyncio.run(read_masked_receipt(b"photo"))


class ReadMaskedReceiptTest(unittest.TestCase):
    def test_masks_several_receipts_and_keeps_items(self):
        for name, (found, expected) in {
            "마트": MART, "편의점": CONVENIENCE_STORE, "기운 사진": TILTED, "주문내역 캡처": ORDER_CAPTURE,
        }.items():
            with self.subTest(name):
                self.assertEqual(read(found), expected)

    def test_no_text_is_empty(self):
        self.assertEqual(read([]), "")


class NothingLeaksTest(unittest.TestCase):
    """가리기 전 글자가 로그, 화면 출력, 예외로 나가지 않는다."""

    def setUp(self):
        # 모든 로거의 모든 단계를 모은다
        self.output = io.StringIO()
        handler = logging.StreamHandler(self.output)
        handler.setLevel(logging.NOTSET)
        root = logging.getLogger()
        old_level = root.level
        root.addHandler(handler)
        root.setLevel(logging.NOTSET)
        self.addCleanup(root.setLevel, old_level)
        self.addCleanup(root.removeHandler, handler)
        # uvicorn 로거는 서버가 켜지면 위로 넘기지 않아서 따로 붙인다
        for name in ("uvicorn", "uvicorn.error", "uvicorn.access"):
            logger = logging.getLogger(name)
            self.addCleanup(logger.setLevel, logger.level)
            self.addCleanup(setattr, logger, "propagate", logger.propagate)
            logger.setLevel(logging.NOTSET)
            logger.propagate = True

    def assert_no_secrets(self, text: str) -> None:
        for secret in SECRETS:
            self.assertNotIn(secret, text)

    def test_success_logs_nothing_private(self):
        with contextlib.redirect_stdout(self.output), contextlib.redirect_stderr(self.output):
            for found, _ in (MART, CONVENIENCE_STORE, TILTED, ORDER_CAPTURE):
                self.assert_no_secrets(read(found))
        self.assert_no_secrets(self.output.getvalue())

    def test_unexpected_error_hides_receipt_text(self):
        def leak(value):
            raise ValueError(f"이 글자를 처리하지 못했다: {value}")

        broken = {
            "줄 묶기": mock.patch.object(ocr, "group_lines", side_effect=leak),
            "가리기": mock.patch.object(receipt_text, "mask_personal_info", side_effect=leak),
            "배송 정보 빼기": mock.patch.object(receipt_text, "drop_delivery_info", side_effect=leak),
        }
        for name, patch in broken.items():
            with self.subTest(name), patch:
                with contextlib.redirect_stdout(self.output), contextlib.redirect_stderr(self.output):
                    with self.assertRaises(OcrError) as caught:
                        read(TILTED[0])
                    error = caught.exception
                    # 부르는 쪽이 예외를 그대로 로그에 남겨도 가리지 않은 글자가 없어야 한다
                    logging.getLogger("uvicorn.error").error("인식 실패", exc_info=error)
                self.assertIn("ValueError", str(error))
                self.assertIsNone(error.__cause__)
                self.assertIsNone(error.__context__)
                logged = self.output.getvalue()
                self.assertIn("인식 실패", logged)
                self.assert_no_secrets(logged)

    def test_error_traceback_does_not_hold_receipt_text(self):
        # assertRaises는 예외의 지역 변수를 지워서, 여기서는 직접 잡아 변수 값까지 본다
        with (
            mock.patch.object(ocr, "read_boxes_sync", return_value=TILTED[0]),
            mock.patch.object(receipt_text, "mask_personal_info", side_effect=ValueError("고장")),
        ):
            try:
                asyncio.run(read_masked_receipt(b"photo"))
            except OcrError as error:
                details = "".join(traceback.TracebackException.from_exception(error, capture_locals=True).format())
            else:
                self.fail("OcrError가 나야 한다")
        self.assertIn("read_masked_receipt", details)
        self.assert_no_secrets(details)

    def test_ocr_error_passes_through(self):
        with mock.patch.object(ocr, "read_boxes_sync", side_effect=OcrError("사진을 열지 못했다")):
            with self.assertRaises(OcrError) as caught:
                asyncio.run(read_masked_receipt(b"photo"))
        self.assertEqual(str(caught.exception), "사진을 열지 못했다")
        self.assertIsNone(caught.exception.__context__)


if __name__ == "__main__":
    unittest.main()
