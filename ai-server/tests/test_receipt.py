"""영수증 인식 흐름(AI-10, #128)과 LLM 부르기 시험. 진짜 LLM과 PaddleOCR은 부르지 않는다.

내 컴퓨터에 작은 HTTP 서버를 띄워 LLM인 척하고, 서버가 받은 요청을 그대로 확인한다.
사진 받기와 글자 상자는 지어낸 값을 넣는다. 번호, 주소, 가게 이름은 모두 가짜다.
실행: ai-server 폴더에서 python -m unittest discover -s tests
"""

import asyncio
import base64
import contextlib
import io
import json
import logging
import os
import subprocess
import sys
import threading
import time
import traceback
import unittest
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

os.environ.setdefault("AI_SERVER_SECRET", "x" * 40)
os.environ.setdefault("SUPABASE_URL", "https://abcdefgh.supabase.co")

import thread_worker  # noqa: E402  (환경 변수를 먼저 넣는다)

from app import llm, ocr, receipt, recognize, timeouts  # noqa: E402
from app.config import Settings, get_settings  # noqa: E402
from app.image_fetch import ImageFetchError  # noqa: E402
from app.llm import Image, LlmError, ModelConfig, generate_json  # noqa: E402
from app.main import app  # noqa: E402
from app.ocr import OcrBox  # noqa: E402
from app.receipt_prompt import ANSWER_SCHEMA, AnswerError, parse_answer  # noqa: E402

setUpModule = thread_worker.use_thread_worker

API_KEY = "FAKE-LLM-KEY-9876"
TOKEN = "SECRET-TOKEN-1234"

# 가려야 하는 값과 가린 뒤 남아야 하는 값
PRIVATE = ("010-1234-5678", "1234-5678-9012-3456", "다라로 12")
RECEIPT_ROWS = (
    ("가나다마트",),
    ("서울특별시 가나구 다라로 12",),
    ("TEL", "010-1234-5678"),
    ("2026-12-10", "14:23"),
    ("서울우유 1L", "2,900", "2", "5,800"),
    ("종량제봉투 20L", "490", "1", "490"),
    ("합계", "6,290"),
    ("카드번호", "1234-5678-9012-3456"),
)


def boxes(*rows: tuple[str, ...]) -> list[OcrBox]:
    return [
        OcrBox(text=text, score=0.99, box=((x, y), (x + 100, y), (x + 100, y + 20), (x, y + 20)))
        for y, row in ((index * 40, row) for index, row in enumerate(rows))
        for x, text in ((column * 150, text) for column, text in enumerate(row))
    ]


def answer_item(**changes) -> dict:
    return {
        "raw_name": "서울우유 1L", "is_food": True, "name": "우유", "quantity": 2, "pieces": None, "unit": "팩",
        "package_amount": 1000, "amount_unit": "ml", "line_amount": 5800, "discount": 0, "needs_review": False,
        **changes,
    }


BAG = answer_item(
    raw_name="종량제봉투 20L", is_food=False, name=None, quantity=1, unit=None,
    package_amount=None, amount_unit=None, line_amount=490,
)


def answer(*items: dict) -> str:
    return json.dumps(
        {"store_name": "가나다마트", "purchased_at": "2026-12-10", "total_price": 6290, "items": list(items)},
        ensure_ascii=False,
    )


def interaction(text: str, status: str = "completed") -> bytes:
    return json.dumps({
        "status": status,
        "steps": [
            {"type": "thought", "content": [{"type": "text", "text": "생각한 글자는 답이 아니다"}]},
            {"type": "model_output", "content": [{"type": "text", "text": text}]},
        ],
        "usage": {"total_input_tokens": 100, "total_output_tokens": 20, "total_thought_tokens": 3},
    }).encode()


class _Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        body = self.rfile.read(int(self.headers["Content-Length"]))
        self.server.requests.append((dict(self.headers), json.loads(body)))
        status, reply, delay = self.server.reply
        time.sleep(delay)
        with contextlib.suppress(OSError):  # 기다리다 끊은 쪽에는 못 보낸다
            self.send_response(status)
            if status == 302:
                self.send_header("Location", self.path)
            self.send_header("Content-Length", str(len(reply)))
            self.end_headers()
            if self.server.trickle:
                for byte in reply:
                    self.wfile.write(bytes([byte]))
                    time.sleep(0.05)
            else:
                self.wfile.write(reply)


class LlmServerCase(unittest.TestCase):
    def setUp(self):
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
        self.server.requests = []
        self.server.trickle = False
        self.reply(interaction(answer(answer_item(), BAG)))
        threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.patch(llm, "GEMINI_URL", f"http://127.0.0.1:{self.server.server_port}/v1beta/interactions")
        self.patch(timeouts, "LLM_RETRY_WAIT_SECONDS", 0)

    def patch(self, target, name, value):
        patcher = mock.patch.object(target, name, value)
        patcher.start()
        self.addCleanup(patcher.stop)

    def reply(self, body: bytes, status: int = 200, delay: float = 0):
        self.server.reply = (status, body, delay)


class GenerateJsonTest(LlmServerCase):
    CONFIG = ModelConfig("fake-model", thinking_level="low", temperature=0)
    SCHEMA = {"type": "object"}

    def setUp(self):
        super().setUp()
        self.patch(timeouts, "MIN_LLM_SECONDS", 0)  # 짧은 시간 제한으로 시험한다

    def call(self, config=CONFIG, api_key=API_KEY, **options):
        return asyncio.run(generate_json(config, "보낼 글자", self.SCHEMA, api_key=api_key, **options))

    def assertFails(self, message: str, **options):
        with self.assertRaises(LlmError) as caught:
            self.call(**options)
        self.assertIn(message, str(caught.exception))
        self.assertIsNone(caught.exception.__context__)
        printed = "".join(traceback.format_exception(caught.exception))
        for secret in (API_KEY, "보낼 글자", "받은 글자"):
            self.assertNotIn(secret, printed)

    def test_request_and_answer(self):
        self.reply(interaction('{"a": 1}'))
        result = self.call()
        self.assertEqual((result.text, result.input_tokens, result.output_tokens), ('{"a": 1}', 100, 23))
        headers, body = self.server.requests[0]
        self.assertEqual({key.lower(): value for key, value in headers.items()}["x-goog-api-key"], API_KEY)
        self.assertEqual(body, {
            "model": "fake-model",
            "input": "보낼 글자",
            "store": False,
            "response_format": {"type": "text", "mime_type": "application/json", "schema": self.SCHEMA},
            "generation_config": {"thinking_level": "low", "temperature": 0},
        })

    def test_image_goes_after_text_and_temperature_can_be_left_out(self):
        self.call(ModelConfig("fake-model", thinking_level="minimal"), image=Image(b"photo", "image/webp"))
        body = self.server.requests[0][1]
        self.assertEqual(body["input"], [
            {"type": "text", "text": "보낼 글자"},
            {"type": "image", "mime_type": "image/webp", "data": base64.b64encode(b"photo").decode()},
        ])
        self.assertEqual(body["generation_config"], {"thinking_level": "minimal"})

    def test_http_errors(self):
        for status in (302, 400, 429, 503):
            with self.subTest(status):
                self.reply('{"error": "받은 글자"}'.encode(), status=status)
                self.assertFails(f"{status} 오류")
        # 리다이렉트를 따라가지 않는다. 다시 부르는 것은 503뿐이다
        self.assertEqual(len(self.server.requests), 4 + timeouts.MAX_LLM_RETRIES)

    def test_broken_answers(self):
        cases = {
            "답을 끝내지 못했다 (incomplete)": interaction("받은 글자", status="incomplete"),
            "답을 끝내지 못했다 (모르는 상태)": interaction("x", status="받은 글자"),
            "비어 있다": interaction(" "),
            "모양이 다르다 (JSONDecodeError)": "받은 글자".encode(),
            "모양이 다르다 (KeyError)": b'{"status": "completed"}',
            "모양이 다르다 (AttributeError)": b"[]",
            "너무 크다": b"x" * (llm.MAX_ANSWER_BYTES + 1),
        }
        for message, body in cases.items():
            with self.subTest(message):
                self.reply(body)
                self.assertFails(message)

    def test_timeout(self):
        self.reply(interaction("{}"), delay=0.5)
        started = time.monotonic()
        self.assertFails("LLM", timeout=0.1)
        self.assertLess(time.monotonic() - started, 0.4)

    def test_answer_sent_byte_by_byte_is_cut(self):
        # 조금씩 오면 urllib의 시간 제한에는 걸리지 않는다. 부른 쪽과 스레드가 둘 다 제때 끝나야 한다
        self.server.trickle = True
        body = llm._body(self.CONFIG, "보낼 글자", self.SCHEMA, None)
        for name, call in {
            "부른 쪽": lambda: self.assertFails("너무 오래 걸린다", timeout=0.3),
            "스레드": lambda: self.assertEqual(
                llm._call(body, API_KEY, time.monotonic() + 0.3).problem, "LLM 답이 너무 오래 걸린다"
            ),
        }.items():
            with self.subTest(name):
                started = time.monotonic()
                call()
                self.assertLess(time.monotonic() - started, 1)

    def test_caller_does_not_wait_for_busy_threads(self):
        # 앞선 호출이 스레드를 다 쓰고 있어도 부른 쪽은 돌아온다. 줄에서 기다리던 것은 LLM을 부르지 않는다
        started = []
        release = threading.Event()
        self.addCleanup(release.set)

        def busy(*args):
            started.append(1)
            release.wait(30)
            return llm._Reply(problem="부른 쪽이 스레드가 끝날 때까지 기다렸다")

        async def call():
            return await asyncio.gather(
                *(generate_json(self.CONFIG, "보낼 글자", self.SCHEMA, api_key=API_KEY, timeout=0.1)
                  for _ in range(llm.MAX_CONCURRENT_CALLS + 4)),
                return_exceptions=True,
            )

        executor = ThreadPoolExecutor(max_workers=llm.MAX_CONCURRENT_CALLS)
        with mock.patch.object(llm, "_call_with_retry", busy), mock.patch.object(llm, "_executor", executor):
            results = asyncio.run(call())
            self.assertEqual({str(result) for result in results}, {"LLM 답이 너무 오래 걸린다"})
            release.set()
            executor.shutdown(wait=True)
        self.assertEqual(len(started), llm.MAX_CONCURRENT_CALLS)

    def test_cannot_connect(self):
        self.patch(llm, "GEMINI_URL", "http://127.0.0.1:1/")
        self.assertFails("연결하지 못했다")

    def test_missing_or_broken_key_is_not_sent(self):
        self.assertFails("키가 없다", api_key=None)
        # http.client는 틀린 헤더 값을 예외 문구에 그대로 적는다
        self.assertFails("ValueError", api_key=f"{API_KEY}\nx")
        self.assertFails("UnicodeEncodeError", api_key=f"{API_KEY}키")
        self.assertEqual(self.server.requests, [])


class ReceiptCase(LlmServerCase):
    """진짜 모드의 /recognize 주소에 요청을 보내는 준비와 도구. 시간 제한 시험(test_timeouts.py)도 쓴다."""

    IMAGE_URL = f"https://{get_settings().supabase_url.host}/storage/v1/object/sign/recognition-images/u/a.jpg?token={TOKEN}"

    def setUp(self):
        super().setUp()
        self.rows = RECEIPT_ROWS
        self.use_mode(mock_mode=False)
        self.patch(receipt, "fetch_image", mock.AsyncMock(return_value=b"photo"))
        self.patch(ocr, "read_boxes_sync", lambda image: boxes(*self.rows))

    def use_mode(self, mock_mode: bool):
        settings = Settings(
            ai_server_secret=get_settings().ai_server_secret,
            supabase_url=get_settings().supabase_url,
            mock_mode=mock_mode,
            llm_api_key=API_KEY,
            vlm_api_key=None,
        )
        self.patch(recognize, "get_settings", lambda: settings)
        self.patch(receipt, "get_settings", lambda: settings)

    def post(self, path: str = "/recognize/receipt", **body) -> tuple[int, dict]:
        """요청을 보내고 (상태, 본문)을 돌려준다. 그동안 나온 로그와 출력은 self.logged에 모은다."""
        payload = json.dumps({"image_url": self.IMAGE_URL, **body}).encode()
        secret = get_settings().ai_server_secret.encode()
        scope = {
            "type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": "POST", "scheme": "http",
            "path": path, "raw_path": path.encode(), "query_string": b"", "root_path": "",
            "headers": [(b"content-type", b"application/json"), (b"x-ai-server-secret", secret)],
            "client": ("127.0.0.1", 1), "server": ("127.0.0.1", 80),
        }
        sent = []

        async def receive():
            return {"type": "http.request", "body": payload, "more_body": False}

        async def send(message):
            sent.append(message)

        stream = io.StringIO()
        handler = logging.StreamHandler(stream)
        loggers = (logging.getLogger(), receipt._log)
        levels = [logger.level for logger in loggers]
        for logger in loggers:
            logger.addHandler(handler)
            logger.setLevel(logging.DEBUG)
        try:
            with contextlib.redirect_stdout(stream), contextlib.redirect_stderr(stream):
                asyncio.run(app(scope, receive, send))
        finally:
            for logger, level in zip(loggers, levels, strict=True):
                logger.removeHandler(handler)
                logger.setLevel(level)
        self.logged = stream.getvalue()
        status = next(message["status"] for message in sent if message["type"] == "http.response.start")
        return status, json.loads(b"".join(message.get("body", b"") for message in sent))

    def assertClean(self, *texts: str):
        for text in texts:
            for secret in (*PRIVATE, "서울우유", "가나다마트", TOKEN, API_KEY):
                self.assertNotIn(secret, text)

    def assertFailed(self, message: str):
        status, body = self.post()
        self.assertEqual(status, 500)
        self.assertIn(message, body["detail"])
        self.assertIn(message, self.logged)
        self.assertIn("영수증 인식 실패", self.logged)
        self.assertClean(body["detail"], self.logged)


class ReceiptApiTest(ReceiptCase):
    """진짜 모드의 /recognize 주소를 요청부터 응답까지 확인한다."""

    def test_normal(self):
        status, body = self.post()
        self.assertEqual(status, 200)
        self.assertEqual(
            {key: body[key] for key in ("source_type", "store_name", "purchased_at", "total_price")},
            {"source_type": "receipt", "store_name": "가나다마트", "purchased_at": "2026-12-10", "total_price": 6290},
        )
        milk, bag = body["items"]
        self.assertEqual(milk, {
            "raw_name": "서울우유 1L", "name": "우유", "unmatched": False, "is_food": True, "quantity": 2, "unit": "팩",
            "package_amount": 1000, "amount_unit": "ml", "price": 5800, "expires_at": None,
            "needs_review": False, "confidence": None,
        })
        self.assertFalse(bag["is_food"])
        self.assertIn("토큰 입력 100 출력 23, 품목 2", self.logged)
        self.assertClean(self.logged)

    def test_only_masked_text_goes_to_llm(self):
        self.post()
        (_, body), = self.server.requests
        self.assertEqual(body["model"], "gemini-3.8-flash")
        self.assertEqual(body["generation_config"], {"thinking_level": "low", "temperature": 0})
        self.assertIs(body["store"], False)
        self.assertEqual(body["response_format"]["schema"], ANSWER_SCHEMA)
        sent = json.dumps(body, ensure_ascii=False)
        self.assertIn("서울우유 1L  2,900  2  5,800", sent)
        self.assertIn("명태", sent)
        self.assertIn("어묵", sent)
        for secret in (*PRIVATE, TOKEN, API_KEY):
            self.assertNotIn(secret, sent)

    def test_one_broken_item_does_not_drop_the_rest(self):
        self.reply(interaction(answer(
            answer_item(raw_name=""),
            answer_item(raw_name="서울우유 1L", name="지어낸 이름", quantity=-1),
            BAG,
        )))
        status, body = self.post()
        self.assertEqual(status, 200)
        self.assertEqual([item["raw_name"] for item in body["items"]], ["서울우유 1L", "종량제봉투 20L"])
        broken = body["items"][0]
        self.assertEqual((broken["name"], broken["quantity"]), (None, None))
        self.assertTrue(broken["unmatched"] and broken["needs_review"])
        self.assertClean(self.logged)

    def test_no_text_does_not_call_llm(self):
        self.rows = ()
        status, body = self.post()
        self.assertEqual((status, body["items"], body["source_type"]), (200, [], "receipt"))
        self.assertEqual(self.server.requests, [])

    def test_unusable_answers(self):
        for message, text in {
            "JSON이 아니다": "서울우유 1L을 찾았습니다",
            "items 목록이 없다": '{"store_name": "가나다마트"}',
            "RecursionError": "[" * 200_000,
        }.items():
            with self.subTest(message):
                self.reply(interaction(text))
                self.assertFailed(message)

    def test_answer_error_does_not_hold_answer(self):
        with self.assertRaises(AnswerError) as caught:
            parse_answer("서울우유 1L을 찾았습니다", {})
        self.assertIsNone(caught.exception.__context__)

    def test_amount_too_big_for_db_is_left_empty(self):
        # 바코드를 금액 칸에 적은 답. 그대로 두면 DB의 int 칸에 들어가지 않아 영수증 전체가 실패한다
        reply = json.loads(answer(answer_item(line_amount=8801234567890), BAG))
        self.reply(interaction(json.dumps({**reply, "total_price": 8801234567890})))
        status, body = self.post()
        self.assertEqual((status, body["total_price"], len(body["items"])), (200, None, 2))
        self.assertEqual((body["items"][0]["price"], body["items"][0]["needs_review"]), (None, True))

    def test_two_digit_year_empties_only_the_date(self):
        reply = json.loads(answer(answer_item()))
        self.reply(interaction(json.dumps({**reply, "purchased_at": "0026-12-10"})))
        status, body = self.post()
        self.assertEqual((status, body["purchased_at"], len(body["items"])), (200, None, 1))

    def test_unexpected_parse_error_does_not_leak_answer(self):
        with mock.patch.object(receipt, "parse_answer", side_effect=ValueError("서울우유 1L")):
            self.assertFailed("오류가 났다 (ValueError)")

    def test_llm_call_fails(self):
        self.reply("서울우유".encode(), status=429)
        self.assertFailed("429 오류")
        self.assertEqual(len(self.server.requests), 1)

    def test_ocr_or_download_fails(self):
        def broken(image):
            raise RuntimeError("서울우유 010-1234-5678")

        with mock.patch.object(ocr, "read_boxes_sync", broken):
            self.assertFailed("RuntimeError")
        with mock.patch.object(receipt, "fetch_image", side_effect=ImageFetchError("사진이 비어 있다")):
            status, body = self.post()
        self.assertEqual((status, body["detail"]), (500, "사진을 받지 못했다: 사진이 비어 있다"))
        self.assertIn("사진 받기 실패: 사진이 비어 있다", self.logged)
        self.assertClean(self.logged)
        self.assertEqual(self.server.requests, [])

    def test_mock_scenario_is_rejected(self):
        self.assertEqual(self.post(mock_scenario="normal")[0], 400)
        self.assertEqual(self.server.requests, [])

    def test_mock_mode_is_unchanged(self):
        self.use_mode(mock_mode=True)
        self.patch(recognize, "MOCK_DELAY_SECONDS", (0, 0))
        for path, source_type in (("/recognize/receipt", "receipt"), ("/recognize/photo", "photo")):
            with self.subTest(path):
                status, body = self.post(path)
                self.assertEqual((status, body["source_type"]), (200, source_type))
                self.assertTrue(body["items"])
        self.assertEqual(self.post(mock_scenario="empty")[1]["items"], [])
        self.assertEqual(self.post(mock_scenario="error")[0], 500)
        self.assertEqual(self.server.requests, [])
        receipt.fetch_image.assert_not_awaited()


class StartTest(unittest.TestCase):
    def test_real_mode_needs_both_keys(self):
        for missing in ("LLM_API_KEY", "VLM_API_KEY"):
            with self.subTest(missing):
                env = {**os.environ, "MOCK_MODE": "false", "LLM_API_KEY": API_KEY, "VLM_API_KEY": API_KEY, missing: " "}
                result = subprocess.run(
                    [sys.executable, "-c", "from app.config import get_settings; get_settings()"],
                    cwd=Path(__file__).resolve().parent.parent, env=env, capture_output=True, encoding="utf-8",
                    errors="replace", timeout=60,
                )
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(missing, result.stderr)
                self.assertNotIn(API_KEY, result.stderr)

    def test_real_mode_loads_ocr_and_dictionary_before_first_request(self):
        code = (
            "from app import ocr\nocr.load = lambda: print('ocr')\nimport app.main\n"
            "from app.ingredients import default_units\nprint(default_units.cache_info().currsize)"
        )
        result = subprocess.run(
            [sys.executable, "-c", code], cwd=Path(__file__).resolve().parent.parent,
            env={**os.environ, "MOCK_MODE": "false", "LLM_API_KEY": API_KEY, "VLM_API_KEY": API_KEY},
            capture_output=True, text=True, timeout=60,
        )
        self.assertEqual(result.stdout.split(), ["ocr", "1"], result.stderr[-500:])


if __name__ == "__main__":
    unittest.main()
