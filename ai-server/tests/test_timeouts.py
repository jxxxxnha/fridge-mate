"""시간 제한, 다시 부르기, 호출 로그(AI-12, #130) 시험. 진짜 LLM과 PaddleOCR은 부르지 않는다.

가짜 LLM 서버와 요청 보내는 방법은 영수증 시험(test_receipt.py)의 것을 같이 쓴다.
기다리는 시간은 짧게 바꿔서 돌린다. web과의 순서는 web/tests/recognition-timeouts.test.mjs가 확인한다.
실행: ai-server 폴더에서 python -m unittest discover -s tests
"""

import asyncio
import multiprocessing
import os
import threading
import time
import unittest
from unittest import mock

# 이름을 바로 가져오면 영수증 시험이 여기서 한 번 더 돈다
import test_photo
import test_receipt as shared
import thread_worker

from app import llm, ocr, photo, receipt, recognize, timeouts
from app.llm import LlmError, ModelConfig, generate_json
from app.ocr import OcrError
from app.timeouts import RecognitionTimeout

setUpModule = thread_worker.use_thread_worker

MAX_CALLS = 1 + timeouts.MAX_LLM_RETRIES


class RetryTest(shared.LlmServerCase):
    def call(self, **options):
        config = ModelConfig("fake-model", thinking_level="low")
        with self.assertLogs("uvicorn.error", "INFO") as logs:
            try:
                return asyncio.run(generate_json(config, "보낼 글자", {}, api_key=shared.API_KEY, **options))
            except LlmError as error:
                return str(error)
            finally:
                self.lines = [record.getMessage() for record in logs.records]

    def test_server_error_is_called_again_up_to_the_limit(self):
        for status in (500, 503):
            with self.subTest(status):
                self.server.requests.clear()
                self.reply("받은 글자".encode(), status=status)
                self.assertIn(f"{status} 오류", self.call())
                self.assertEqual(len(self.server.requests), MAX_CALLS)
                self.assertEqual(len(self.lines), MAX_CALLS)

    def test_second_call_can_succeed(self):
        replies = iter([(503, b"", 0), (200, shared.interaction("{}"), 0)])
        with mock.patch.object(type(self.server), "reply", property(lambda server: next(replies)), create=True):
            del self.server.__dict__["reply"]
            result = self.call()
        self.assertEqual(result.text, "{}")
        self.assertEqual(len(self.server.requests), 2)
        self.assertIn("1번째", self.lines[0])
        self.assertIn("실패: LLM이 503 오류로 답했다", self.lines[0])
        self.assertIn("2번째", self.lines[1])
        self.assertIn("성공", self.lines[1])

    def test_other_failures_are_called_once(self):
        cases = {
            **{f"{status} 오류": (b"{}", status) for status in (400, 402, 403, 404, 429, 504)},
            "모양이 다르다": (b"x", 200),
            "비어 있다": (shared.interaction(" "), 200),
            "답을 끝내지 못했다": (shared.interaction("x", status="incomplete"), 200),
        }
        for message, (body, status) in cases.items():
            with self.subTest(message):
                self.server.requests.clear()
                self.reply(body, status=status)
                self.assertIn(message, self.call())
                self.assertEqual(len(self.server.requests), 1)

    def test_timeout_is_called_once(self):
        self.patch(timeouts, "MIN_LLM_SECONDS", 0)
        self.reply(shared.interaction("{}"), delay=0.5)
        reply = llm._call_with_retry("fake-model", b"{}", shared.API_KEY, time.monotonic() + 0.1)
        self.assertEqual(reply.problem, "LLM 답이 너무 오래 걸린다")
        self.assertEqual(len(self.server.requests), 1)

    def test_cannot_connect_is_called_again(self):
        self.patch(llm, "GEMINI_URL", "http://127.0.0.1:1/")
        self.assertIn("연결하지 못했다", self.call())
        self.assertEqual(len(self.lines), MAX_CALLS)

    def test_no_call_when_time_is_short(self):
        with self.assertRaisesRegex(LlmError, "남은 시간이 모자라"):
            asyncio.run(generate_json(
                ModelConfig("fake-model", "low"), "글자", {}, api_key=shared.API_KEY,
                timeout=timeouts.MIN_LLM_SECONDS - 0.1,
            ))
        self.assertEqual(self.server.requests, [])

    def test_no_second_call_when_time_is_short(self):
        self.reply(b"", status=503, delay=0.2)
        self.assertIn("503 오류", self.call(timeout=timeouts.MIN_LLM_SECONDS + 0.1))
        self.assertEqual(len(self.server.requests), 1)

    def test_log_has_model_time_and_tokens_but_no_content(self):
        cases = {
            "토큰 입력 100 출력 23, 성공": shared.interaction("받은 글자"),
            # 답을 못 쓰게 됐어도 요금은 나가서 쓴 토큰 수를 남긴다
            "토큰 입력 100 출력 23, 실패: LLM이 답을 끝내지 못했다": shared.interaction("받은 글자", status="incomplete"),
            "토큰 입력 모름 출력 모름, 실패: LLM 답의 모양이 다르다": "받은 글자".encode(),
            "토큰 입력 모름 출력 모름, 실패: LLM이 답을 끝내지 못했다 (모르는 상태)":
                '{"status": ["받은 글자"], "usage": {"total_input_tokens": "받은 글자"}}'.encode(),
        }
        for expected, body in cases.items():
            with self.subTest(expected):
                self.reply(body)
                self.call()
                line, = self.lines
                self.assertRegex(line, r"^LLM 호출: 모델 fake-model, 1번째, \d+\.\d초, ")
                self.assertIn(expected, line)
                for secret in ("보낼 글자", "받은 글자", shared.API_KEY):
                    self.assertNotIn(secret, line)


class DeadlineTest(shared.ReceiptCase):
    """요청 전체가 정한 시간 안에 끝나고, 남은 시간이 모자라면 LLM을 부르지 않는다."""

    LIMIT = 0.8

    def setUp(self):
        super().setUp()
        self.patch(timeouts, "RECOGNITION_TIMEOUT_SECONDS", self.LIMIT)
        self.patch(timeouts, "MIN_LLM_SECONDS", 0.3)
        self.patch(timeouts, "MIN_OCR_SECONDS", 0.2)
        self.patch(receipt, "RULES_SECONDS", 0.1)
        self.release = threading.Event()
        self.addCleanup(self.release.set)

    def assertFailsInTime(self, message: str):
        started = time.monotonic()
        self.assertFailed(message)
        self.assertLess(time.monotonic() - started, self.LIMIT + 0.5)

    def test_llm_does_not_answer(self):
        self.patch(timeouts, "LLM_TIMEOUT_SECONDS", 0.4)
        self.reply(shared.interaction("{}"), delay=2)
        self.assertFailsInTime("LLM 답이 너무 오래 걸린다")
        self.assertEqual(len(self.server.requests), 1)

    def test_slow_ocr_does_not_call_llm(self):
        self.patch(ocr, "read_boxes_sync", lambda image: self.release.wait(10))
        self.assertFailsInTime("글자 읽기가 너무 오래 걸렸다")
        self.assertEqual(self.server.requests, [])

    def test_slow_step_without_its_own_limit(self):
        async def stuck(image_url):
            await asyncio.sleep(10)

        self.patch(receipt, "fetch_image", stuck)
        self.assertFailsInTime("인식이 너무 오래 걸렸다")
        self.assertEqual(self.server.requests, [])

    def test_waiting_behind_another_receipt_counts(self):
        # 앞 영수증이 오래 걸리면 뒤 영수증은 시간 안에 실패하고, 나중에라도 글자를 읽거나 LLM을 부르지 않는다
        read = []

        def slow(image):
            read.append(image)
            self.release.wait(10)
            return []

        self.patch(ocr, "read_boxes_sync", slow)

        async def both():
            started = time.monotonic()
            results = await asyncio.gather(
                *(recognize._recognize_in_time("receipt", self.IMAGE_URL) for _ in range(2)), return_exceptions=True
            )
            return results, time.monotonic() - started

        with self.assertLogs("uvicorn.error", "WARNING"):
            results, elapsed = asyncio.run(both())
        self.assertEqual([type(result) for result in results], [RecognitionTimeout, OcrError])
        self.assertLess(elapsed, self.LIMIT + 0.5)
        self.release.set()
        time.sleep(0.1)
        self.assertEqual(len(read), 1)
        self.assertEqual(self.server.requests, [])

    def test_late_receipt_gives_up_instead_of_being_cut_while_reading(self):
        # 시간이 모자란 채로 읽기 시작하면 중간에 끊겨 뒤 영수증까지 늦어진다. 그 전에 줄에서 빠져야 한다
        read = []

        def slow(image):
            read.append(image)
            time.sleep(0.4)
            return []

        self.patch(ocr, "read_boxes_sync", slow)
        restart = mock.Mock()
        self.patch(ocr, "_restart_worker", restart)

        async def three():
            return await asyncio.gather(
                *(recognize._recognize_in_time("receipt", self.IMAGE_URL) for _ in range(3)), return_exceptions=True
            )

        first, *late = asyncio.run(three())
        self.assertEqual(first.items, [])
        self.assertEqual({str(error) for error in late}, {"앞 영수증을 읽느라 차례가 오지 않았다"})
        self.assertEqual(len(read), 1)
        restart.assert_not_called()
        # 줄이 풀려 다음 영수증은 바로 읽는다
        self.assertEqual(self.post()[0], 200)

    def test_photo_uses_the_same_limits(self):
        case = test_photo.PhotoApiTest
        self.patch(photo, "fetch_image", mock.AsyncMock(return_value=b"original"))
        self.patch(photo, "_redraw", lambda image: b"redrawn")
        self.patch(photo, "get_settings", lambda: mock.Mock(vlm_api_key=test_photo.VLM_KEY))
        self.patch(timeouts, "LLM_TIMEOUT_SECONDS", 0.4)
        self.reply(shared.interaction("{}"), delay=2)
        started = time.monotonic()
        status, body = self.post("/recognize/photo")
        self.assertEqual((status, body["detail"]), (500, "식재료 사진 인식 실패: LLM 답이 너무 오래 걸린다"))
        self.assertLess(time.monotonic() - started, self.LIMIT + 0.5)
        case.assertClean(self, self.logged)

        async def slow_fetch(image_url):
            await asyncio.sleep(0.6)
            return b"original"

        self.server.requests.clear()
        self.patch(photo, "fetch_image", slow_fetch)
        self.assertIn("남은 시간이 모자라", self.post("/recognize/photo")[1]["detail"])
        self.assertEqual(self.server.requests, [])

    def test_every_call_is_logged_without_private_text(self):
        self.patch(timeouts, "RECOGNITION_TIMEOUT_SECONDS", 30)
        self.assertEqual(self.post()[0], 200)
        self.assertRegex(self.logged, r"LLM 호출: 모델 gemini-3\.8-flash, 1번째, \d+\.\d초, 토큰 입력 100 출력 23, 성공")
        self.assertClean(self.logged)
        self.assertNotIn("recognition-images", self.logged)
        self.reply("서울우유 1L".encode(), status=503)
        self.assertFailed("503 오류")
        self.assertRegex(self.logged, r"LLM 호출: 모델 gemini-3\.8-flash, 2번째, .*실패: LLM이 503 오류로 답했다")
        self.assertNotIn("recognition-images", self.logged)


class WorkerProcessTest(unittest.TestCase):
    """글자를 읽는 프로세스를 진짜로 띄운다. 모델은 불러오지 않는다."""

    def setUp(self):
        for name, value in {
            "_start_worker": START_WORKER, "_load_engine": thread_worker.fake_load, "_worker": None,
            "_turn": asyncio.Lock(),
        }.items():
            patcher = mock.patch.object(ocr, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.addCleanup(lambda: ocr._worker.shutdown())

    def run_worker(self, function, timeout: float = 30):
        return asyncio.run(asyncio.wait_for(ocr._run_in_worker(function), timeout))

    def test_runs_outside_the_server_process(self):
        ocr.load()
        pid = self.run_worker(os.getpid)
        self.assertNotEqual(pid, os.getpid())
        self.assertEqual(self.run_worker(os.getpid), pid)  # 한 번 띄운 것을 계속 쓴다

    def test_stuck_read_is_killed_and_next_one_works(self):
        ocr.load()
        pid = self.run_worker(os.getpid)
        started = time.monotonic()
        with self.assertRaises(TimeoutError), self.assertLogs("uvicorn.error", "WARNING"):
            self.run_worker(thread_worker.slow, timeout=0.3)
        self.assertNotEqual(self.run_worker(os.getpid), pid)
        self.assertLess(time.monotonic() - started, 30)
        while pid in [process.pid for process in multiprocessing.active_children()]:
            self.assertLess(time.monotonic() - started, 30, "끊은 프로세스가 계속 돈다")
            time.sleep(0.05)

    def test_cut_while_loading_is_not_logged_as_a_model_problem(self):
        self.enterContext(mock.patch.object(ocr, "_load_engine", thread_worker.slow))
        with self.assertRaises(TimeoutError), self.assertLogs("uvicorn.error", "WARNING") as logs:
            self.run_worker(os.getpid, timeout=0.3)
        ocr._worker.shutdown(wait=False, cancel_futures=True)
        for process in multiprocessing.active_children():
            process.kill()
        self.assertNotIn("불러오지 못했다", "".join(logs.output))

    def test_giving_up_in_the_queue_does_not_stop_the_current_read(self):
        ocr.load()
        pid = self.run_worker(os.getpid)

        async def both():
            first = asyncio.create_task(ocr._run_in_worker(thread_worker.nap))
            await asyncio.sleep(0.1)
            with self.assertRaises(TimeoutError):
                await asyncio.wait_for(ocr._run_in_worker(thread_worker.nap), 0.3)
            return await first

        with self.assertLogs("uvicorn.error", "INFO") as logs:
            self.assertEqual(asyncio.run(both()), "끝")
        # 기다린 시간과 읽은 시간을 나눠 남긴다
        self.assertRegex(logs.output[-1], r"글자 읽기: 줄에서 기다림 0\.0초, 읽기 [1-9]\.\d초")
        self.assertEqual(self.run_worker(os.getpid), pid)

    def test_crashed_process_is_an_ocr_error_and_next_one_works(self):
        ocr.load()
        with self.assertRaises(OcrError) as caught:
            self.run_worker(thread_worker.crash)
        self.assertIsNone(caught.exception.__context__)
        self.assertNotEqual(self.run_worker(os.getpid), os.getpid())

    def test_process_that_died_while_idle_does_not_fail_the_next_receipt(self):
        ocr.load()
        pid = self.run_worker(os.getpid)
        for process in multiprocessing.active_children():
            process.kill()
            process.join(10)
        time.sleep(0.5)  # 꺼진 것을 알아챌 시간
        with self.assertLogs("uvicorn.error", "WARNING"):
            self.assertNotEqual(self.run_worker(os.getpid), pid)


# setUpModule이 바꾸기 전의 진짜 함수
START_WORKER = ocr._start_worker

if __name__ == "__main__":
    unittest.main()
