"""주문내역 캡처 주소(#250) 시험. 진짜 LLM과 PaddleOCR은 부르지 않는다.

영수증 시험(test_receipt.py)의 가짜 LLM 서버와 요청 도구를 같이 쓴다.
이름, 주소, 번호, 상품은 모두 지어낸 값이다. 화면 배치는 추측이고 특정 앱을 옮긴 것이 아니다.
실행: ai-server 폴더에서 python -m unittest discover -s tests
"""

import asyncio
import json
import unittest
from pathlib import Path
from unittest import mock

import test_receipt as shared
import thread_worker

from app import mock as mock_answers
from app import ocr, order_capture, receipt_prompt, recognize
from app.image_fetch import ImageFetchError
from app.order_prompt import ANSWER_SCHEMA
from app.schemas import RecognitionResult

setUpModule = thread_worker.use_thread_worker

PATH = "/recognize/order_capture"

ORDER_ROWS = (
    ("주문 상세",),
    ("2026. 12. 24 주문",),
    ("주문번호", "9876543210123"),
    ("배송완료",),
    ("국내산 깐마늘, 300g, 2개",),
    ("5,980원", "1개"),
    ("취소완료",),
    ("친환경 애호박 2개입",),
    ("2,900원", "1개"),
    ("받는사람", "홍길동"),
    ("연락처", "010-1234-5678"),
    ("받는주소", "서울특별시 가나구 다라로 12"),
    ("배송요청사항", "문 앞 (공동현관 #2580*)"),
    ("총 결제금액", "5,980원"),
)
# 주문내역으로 볼 말이 없는 잘린 화면. 카드 전표가 같이 찍혀 영수증처럼 보인다
CROPPED_ROWS = (
    ("가나카드", "승인번호 30012345"),
    ("부가세", "452원"),
    ("배송 받으실 분", "홍길동"),
    ("010-1234-5678",),
    ("서울특별시 가나구 다라로 12",),
    ("공동현관 비밀번호", "#2580"),
    ("국내산 깐마늘, 300g, 2개",),
    ("5,980원", "1개"),
)
PRIVATE = ("홍길동", "010-1234", "5678", "다라로", "2580", "9876543210123")


def order_item(**changes) -> dict:
    return {
        "raw_name": "국내산 깐마늘, 300g, 2개", "canceled": False, "is_food": True, "name": "마늘", "quantity": 1,
        "option_count": 2, "pieces": None, "unit": None, "package_amount": 300, "amount_unit": "g",
        "line_amount": 5980, "amount_basis": "total", "discount": 0, "needs_review": False, **changes,
    }


CANCELED = order_item(raw_name="친환경 애호박 2개입", canceled=True, name="애호박", option_count=None, pieces=2)


def answer(*items: dict, **header) -> str:
    base = {"store_name": "가짜장보기", "order_dates": ["2026-12-24"], "arrived_dates": [], "total_price": 5980}
    return json.dumps({**base, **header, "items": list(items)}, ensure_ascii=False)


class OrderCaptureApiTest(shared.ReceiptCase):
    """진짜 모드의 주소를 요청부터 응답까지 확인한다."""

    def setUp(self):
        super().setUp()
        self.rows = ORDER_ROWS
        self.reply(shared.interaction(answer(order_item(), CANCELED)))

    def post(self, path: str = PATH, **body) -> tuple[int, dict]:
        return super().post(path, **body)

    def assertClean(self, *texts: str):
        super().assertClean(*texts)
        for text in texts:
            for secret in (*PRIVATE, "깐마늘", "가짜장보기"):
                self.assertNotIn(secret, text)

    def assertFailed(self, message: str):
        status, body = self.post()
        self.assertEqual(status, 500)
        self.assertIn(message, body["detail"])
        self.assertTrue(body["detail"].startswith("주문내역 캡처 인식 실패"))
        self.assertIn(message, self.logged)
        self.assertClean(body["detail"], self.logged)

    def test_normal(self):
        status, body = self.post()
        self.assertEqual(status, 200)
        self.assertEqual(body, {
            "source_type": "order_capture", "store_name": "가짜장보기", "purchased_at": "2026-12-24", "total_price": 5980,
            "items": [{
                "raw_name": "국내산 깐마늘, 300g, 2개", "name": "마늘", "unmatched": False, "is_food": True,
                "quantity": 2, "unit": "g", "package_amount": 300, "amount_unit": "g", "price": 5980,
                "expires_at": None, "needs_review": False, "confidence": None,
            }],
        })
        self.assertIn("주문내역 캡처 인식: ", self.logged)
        self.assertIn("토큰 입력 100 출력 23, 품목 1", self.logged)
        self.assertClean(self.logged)

    def test_only_cleaned_text_goes_to_llm(self):
        for name, rows in {"주문 상세": ORDER_ROWS, "잘린 화면": CROPPED_ROWS}.items():
            with self.subTest(name):
                self.server.requests.clear()
                self.rows = rows
                self.assertEqual(self.post()[0], 200)
                (_, body), = self.server.requests
                self.assertEqual(body["model"], "gemini-3.8-flash")
                self.assertIs(body["store"], False)
                self.assertEqual(body["response_format"]["schema"], ANSWER_SCHEMA)
                self.assertIn("쇼핑앱의 주문내역 화면", body["input"])
                self.assertIn("국내산 깐마늘, 300g, 2개\n5,980원  1개", body["input"])
                for name in ("명태", "어묵"):  # 식재료 사전
                    self.assertIn(f", {name}, ", body["input"])
                sent = json.dumps(body, ensure_ascii=False)
                for secret in (*PRIVATE, shared.TOKEN, shared.API_KEY):
                    self.assertNotIn(secret, sent)

    def test_only_private_text_does_not_call_llm(self):
        for rows in ((), (("받는사람", "홍길동"), ("010-1234-5678",))):
            with self.subTest(rows):
                self.rows = rows
                status, body = self.post()
                self.assertEqual((status, body["items"], body["source_type"]), (200, [], "order_capture"))
        self.assertEqual(self.server.requests, [])

    def test_failures(self):
        for message, text in {"JSON이 아니다": "깐마늘을 찾았습니다", "items 목록이 없다": '{"store_name": "가짜장보기"}'}.items():
            with self.subTest(message):
                self.reply(shared.interaction(text))
                self.assertFailed(message)
        with mock.patch.object(order_capture, "parse_answer", side_effect=ValueError("깐마늘")):
            self.assertFailed("오류가 났다 (ValueError)")
        self.reply("깐마늘".encode(), status=429)
        self.assertFailed("429 오류")
        with mock.patch.object(ocr, "read_boxes_sync", side_effect=RuntimeError("깐마늘 홍길동 010-1234-5678")):
            self.assertFailed("RuntimeError")
        with mock.patch.object(shared.receipt, "fetch_image", side_effect=ImageFetchError("사진이 비어 있다")):
            self.assertEqual(self.post()[0], 500)

    def test_time_limits_are_the_same(self):
        self.patch(shared.timeouts, "RECOGNITION_TIMEOUT_SECONDS", 1.0)
        self.patch(shared.timeouts, "MIN_LLM_SECONDS", 0.2)
        self.patch(shared.timeouts, "MIN_OCR_SECONDS", 0.1)
        self.patch(shared.timeouts, "LLM_TIMEOUT_SECONDS", 0.3)
        self.reply(shared.interaction(answer()), delay=0.8)
        self.assertFailed("너무 오래 걸린다")

    def test_mock_scenario_is_rejected_in_real_mode(self):
        self.assertEqual(self.post(mock_scenario="normal")[0], 400)
        self.assertEqual(self.server.requests, [])

    def test_mock_mode(self):
        self.use_mode(mock_mode=True)
        self.patch(recognize, "MOCK_DELAY_SECONDS", (0, 0))
        self.patch(recognize, "MOCK_TIMEOUT_SECONDS", 0)
        for scenario in (None, "normal", "timeout"):
            with self.subTest(scenario):
                status, body = self.post(**({"mock_scenario": scenario} if scenario else {}))
                self.assertEqual((status, body["source_type"]), (200, "order_capture"))
                self.assertTrue(body["items"])
        self.assertEqual(self.post(mock_scenario="empty")[1], {
            "source_type": "order_capture", "store_name": None, "purchased_at": None, "total_price": None, "items": [],
        })
        no_food = self.post(mock_scenario="no_food")[1]
        self.assertEqual(no_food["source_type"], "order_capture")
        self.assertEqual({item["is_food"] for item in no_food["items"]}, {False})
        self.assertEqual(self.post(mock_scenario="error")[0], 500)
        self.assertEqual(self.server.requests, [])
        shared.receipt.fetch_image.assert_not_awaited()

    def test_secret_is_required(self):
        # 비밀 값은 본문을 읽기 전에 확인한다. 새 주소도 저절로 막혀야 한다
        async def status(headers) -> int:
            sent = []

            async def receive():
                self.fail("본문을 읽었다")

            async def send(message):
                sent.append(message)

            await shared.app({
                "type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": "POST", "scheme": "http",
                "path": PATH, "raw_path": PATH.encode(), "query_string": b"", "root_path": "", "headers": headers,
                "client": ("127.0.0.1", 1), "server": ("127.0.0.1", 80),
            }, receive, send)
            return sent[0]["status"]

        for headers in ([], [(b"x-ai-server-secret", b"y" * 40)]):
            with self.subTest(headers):
                self.assertEqual(asyncio.run(status(headers)), 401)


class ReceiptIsUnchangedTest(shared.ReceiptCase):
    """영수증 주소는 주문내역 캡처를 넣어도 영수증 지시문을 쓴다. 자동으로 넘기지 않는다."""

    def test_receipt_address_uses_receipt_prompt(self):
        for rows in (shared.RECEIPT_ROWS, ORDER_ROWS):
            with self.subTest(rows[0]):
                self.server.requests.clear()
                self.rows = rows
                status, body = self.post()
                self.assertEqual((status, body["source_type"]), (200, "receipt"))
                (_, sent), = self.server.requests
                template = receipt_prompt._TEMPLATE_PATH.read_text(encoding="utf-8")
                self.assertTrue(sent["input"].startswith(template.split("{{", 1)[0]))
                self.assertEqual(sent["response_format"]["schema"], receipt_prompt.ANSWER_SCHEMA)


class MockFileTest(unittest.TestCase):
    def test_example_uses_values_the_server_can_return(self):
        result = mock_answers.load_example("order_capture")
        self.assertEqual(result.source_type, "order_capture")
        self.assertEqual(sum(item.price for item in result.items), result.total_price)
        names = {item.name for item in result.items} - {None}
        self.assertLessEqual(names, set(shared.receipt.default_units()))
        path = Path(mock_answers.__file__).with_name("order_capture.json")
        # 파일에 적힌 값이 규칙 때문에 바뀌지 않는다
        self.assertEqual(json.loads(path.read_text(encoding="utf-8")), RecognitionResult.model_dump(result))


if __name__ == "__main__":
    unittest.main()
