"""영수증 LLM이 실패했을 때의 예비 결과(#282) 시험. 진짜 LLM과 PaddleOCR은 부르지 않는다.

가짜 LLM 서버와 요청 보내는 방법은 영수증 시험(test_receipt.py)의 것을 같이 쓴다. 영수증 글자는 모두 지어낸 것이다.
실행: ai-server 폴더에서 python -m unittest discover -s tests
"""

import json
import time
import unittest
from unittest import mock

# 이름을 바로 가져오면 영수증 시험이 여기서 한 번 더 돈다
import test_receipt as shared
import thread_worker

from app import ocr, receipt, timeouts
from app.schemas import RecognitionResult
from app.timeouts import Deadline

setUpModule = thread_worker.use_thread_worker

ROWS = (
    ("가나다마트",),
    ("서울특별시 가나구 다라로 12",),
    ("TEL", "010-1234-5678"),
    ("2026-12-10", "14:23"),
    ("상품명", "단가", "수량", "금액"),
    ("서울우유 1L", "2,900", "2", "5,800"),
    ("종량제봉투 20L", "490", "1", "490"),
    ("합계", "6,290"),
    ("카드번호", "1234-5678-9012-3456"),
    ("승인번호", "00000000"),
)
ORDER_ROWS = (
    ("주문상세",),
    ("2026.12.10 주문",),
    ("배송완료",),
    ("서울우유 1L, 2개", "5,800원"),
    ("받는사람", "홍길동"),
    ("장바구니 담기",),
)
# 주문내역의 말이 배송 정보 줄에만 있는 캡처. 줄을 빼고 나면 마트 영수증과 구분되지 않는다
DELIVERY_ROWS = (
    ("받는사람", "홍길동"),
    ("배송지", "서울특별시 가나구 다라로 12"),
    ("배송 요청사항", "문 앞에 놓아 주세요"),
    ("서울우유 1L", "2,900", "2", "5,800"),
    ("승인번호", "00000000"),
)


class FallbackCase(shared.ReceiptCase):
    def setUp(self):
        super().setUp()
        self.rows = ROWS

    def assertFallback(self, reason: str):
        status, body = self.post()
        self.assertEqual(status, 200)
        self.assertIs(body["fallback"], True)
        self.assertEqual(
            {key: body[key] for key in ("source_type", "store_name", "purchased_at", "total_price")},
            {"source_type": "receipt", "store_name": None, "purchased_at": "2026-12-10", "total_price": 6290},
        )
        milk, bag = body["items"]
        self.assertEqual(milk, {
            "raw_name": "서울우유 1L", "name": "우유", "unmatched": False, "is_food": True, "quantity": 2, "unit": "ml",
            "package_amount": 1000, "amount_unit": "ml", "price": 5800, "expires_at": None,
            "needs_review": True, "confidence": None,
        })
        self.assertEqual((bag["is_food"], bag["needs_review"]), (False, True))
        # 실패한 까닭은 남고 영수증 글자는 남지 않는다
        self.assertIn(f"영수증 LLM 실패: {reason}", self.logged)
        self.assertRegex(self.logged, r"영수증 예비 결과: 규칙 \d\.\d\d초, 품목 2")
        self.assertClean(self.logged)
        self.assertNotIn("종량제봉투", self.logged)


class FallbackTest(FallbackCase):
    def test_llm_errors(self):
        for reason, body, status in (
            ("LLM이 429 오류로 답했다", b"", 429),
            ("LLM이 503 오류로 답했다", b"", 503),
            ("LLM이 답을 끝내지 못했다 (incomplete)", shared.interaction("x", status="incomplete"), 200),
        ):
            with self.subTest(reason):
                self.reply(body, status=status)
                self.assertFallback(reason)

    def test_unusable_answers(self):
        for reason, text in {
            "LLM 답이 JSON이 아니다": "서울우유 1L을 찾았습니다",
            "LLM 답에 items 목록이 없다": '{"store_name": "가나다마트"}',
            "LLM 답을 정리하다가 오류가 났다 (RecursionError)": "[" * 200_000,
        }.items():
            with self.subTest(reason):
                self.reply(shared.interaction(text))
                self.assertFallback(reason)

    def test_llm_success_has_no_new_field(self):
        status, body = self.post()
        self.assertEqual(status, 200)
        self.assertEqual(list(body), ["source_type", "store_name", "purchased_at", "total_price", "items"])
        self.assertEqual((body["store_name"], body["items"][0]["needs_review"]), ("가나다마트", False))
        self.assertNotIn("예비 결과", self.logged)
        self.assertEqual(
            RecognitionResult(source_type="receipt", items=[]).model_dump_json(),
            '{"source_type":"receipt","store_name":null,"purchased_at":null,"total_price":null,"items":[]}',
        )

    def test_empty_answer_from_llm_is_not_a_failure(self):
        self.reply(shared.interaction(shared.answer()))
        status, body = self.post()
        self.assertEqual((status, body["items"]), (200, []))
        self.assertNotIn("fallback", body)

    def test_no_food_and_order_capture_still_fail(self):
        no_food = tuple(row for row in ROWS if "우유" not in row[0])
        self.reply(b"", status=429)
        for name, rows in {
            "음식 없음": no_food,
            "주문내역 캡처": ORDER_ROWS,
            "승인번호가 같이 찍힌 주문내역": (*ORDER_ROWS, ("승인번호", "00000000")),
            "배송 정보만 있는 주문내역": DELIVERY_ROWS,
            "영수증인지 알 수 없는 글자": ROWS[5:8],
        }.items():
            with self.subTest(name):
                self.rows = rows
                self.assertFailed("429 오류")
                self.assertIn("영수증 예비 결과 없음", self.logged)

    def test_broken_rules_fail_with_the_first_reason(self):
        self.reply(b"", status=429)
        with mock.patch.object(receipt, "fallback_result", side_effect=ValueError("서울우유 1L")):
            self.assertFailed("429 오류")
        self.assertIn("규칙이 오류를 냈다 (ValueError)", self.logged)

    def test_rules_get_only_masked_text(self):
        self.reply(b"", status=429)
        with mock.patch.object(receipt, "fallback_result", return_value=None) as rules:
            self.post()
        (text,), _ = rules.call_args
        self.assertIn("서울우유 1L  2,900  2  5,800", text)
        for secret in shared.PRIVATE:
            self.assertNotIn(secret, text)

    def test_photo_never_has_the_field(self):
        photo = RecognitionResult(source_type="photo", items=[], fallback=True)
        self.assertNotIn("fallback", json.loads(photo.model_dump_json()))


class FallbackTimeTest(FallbackCase):
    """LLM이 끝까지 답하지 않아도 전체 시간 안에 예비 결과가 나온다."""

    LIMIT = 2.0

    def setUp(self):
        super().setUp()
        self.patch(timeouts, "RECOGNITION_TIMEOUT_SECONDS", self.LIMIT)
        self.patch(timeouts, "MIN_LLM_SECONDS", 0.3)
        self.patch(timeouts, "MIN_OCR_SECONDS", 0.2)
        self.patch(receipt, "RULES_SECONDS", 0.5)

    def test_llm_uses_the_rest_of_the_time(self):
        # 글자를 늦게 읽어 남은 시간이 LLM 제한보다 짧다. 남기지 않으면 LLM이 마감까지 써서 규칙이 돌지 못한다
        read = ocr.read_boxes_sync

        def slow(image):
            time.sleep(0.8)
            return read(image)

        self.patch(ocr, "read_boxes_sync", slow)
        self.reply(shared.interaction("{}"), delay=5)
        started = time.monotonic()
        self.assertFallback("LLM 답이 너무 오래 걸린다")
        self.assertLess(time.monotonic() - started, self.LIMIT)
        self.assertEqual(len(self.server.requests), 1)

    def test_slow_rules_are_cut_at_the_deadline(self):
        self.reply(b"", status=429)
        with mock.patch.object(receipt, "fallback_result", lambda text: time.sleep(self.LIMIT + 1)):
            started = time.monotonic()
            status, body = self.post()
        # asyncio.run이 스레드가 끝나기를 기다리는 시간도 들어가서, 답이 나온 시각은 오류 문구로 본다
        self.assertEqual((status, body["detail"]), (500, "영수증 인식 실패: 인식이 너무 오래 걸렸다"))
        self.assertLess(time.monotonic() - started, self.LIMIT + 2)


class KeepTimeTest(unittest.TestCase):
    """실제 시간 값으로 LLM이 쓰는 시간을 본다."""

    def llm_timeout(self, used: float) -> tuple[float, float]:
        """(영수증 LLM 시간, 남기지 않았을 때의 시간). used는 사진 받기와 글자 읽기에 쓴 시간(초)이다."""
        with mock.patch.object(timeouts.time, "monotonic", return_value=1000.0):
            deadline = Deadline()
        with mock.patch.object(timeouts.time, "monotonic", return_value=1000.0 + used):
            return deadline.llm_timeout(keep=timeouts.RULES_SECONDS), deadline.llm_timeout()

    def test_usual_receipts_wait_for_llm_as_long_as_before(self):
        for used in (0, 5, 13, 14):
            with self.subTest(used):
                self.assertEqual(self.llm_timeout(used), (timeouts.LLM_TIMEOUT_SECONDS,) * 2)

    def test_late_receipts_lose_only_the_time_for_rules(self):
        for used in (15, 25, 36):
            with self.subTest(used):
                kept, before = self.llm_timeout(used)
                self.assertAlmostEqual(before - kept, timeouts.RULES_SECONDS)
                self.assertLessEqual(used + kept + timeouts.RULES_SECONDS, timeouts.RECOGNITION_TIMEOUT_SECONDS)


if __name__ == "__main__":
    unittest.main()
