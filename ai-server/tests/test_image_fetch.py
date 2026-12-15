"""사진 받아 오기(AI-8, #126) 시험.

내 컴퓨터에 작은 HTTP 서버를 띄워 정상, 리다이렉트, 큰 파일, 느린 응답, 끊긴 응답을 흉내 낸다.
실행: ai-server 폴더에서 python -m unittest discover -s tests (FastAPI 등 requirements.txt가 설치돼 있어야 한다)
"""

import asyncio
import gzip
import json
import os
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest import mock

from fastapi.exceptions import RequestValidationError
from pydantic import HttpUrl

os.environ.setdefault("AI_SERVER_SECRET", "x" * 40)
os.environ.setdefault("SUPABASE_URL", "https://abcdefgh.supabase.co")

from app import image_fetch  # noqa: E402  (환경 변수를 먼저 넣는다)
from app.config import get_settings  # noqa: E402
from app.image_fetch import ImageFetchError, _download, fetch_image  # noqa: E402

TOKEN = "SECRET-TOKEN-1234"
MAX_BYTES = 1000
TIMEOUT = 0.5
JPEG = b"\xff\xd8\xff" + b"0" * 97


class _Handler(BaseHTTPRequestHandler):
    # chunked 응답을 시험하려고 HTTP/1.1로 답한다. urllib은 요청마다 Connection: close를 보낸다
    protocol_version = "HTTP/1.1"
    hits: list[str] = []

    def log_message(self, *args):  # 시험 출력을 깔끔하게 둔다
        pass

    def _send(self, body: bytes, content_type: str = "image/jpeg", length: int | None = None, headers=()):
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body) if length is None else length))
        for name, value in headers:
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)

    def _start(self, *headers: tuple[str, str]):
        self.send_response(200)
        self.send_header("Content-Type", "image/jpeg")
        for name, value in headers:
            self.send_header(name, value)
        self.end_headers()

    def _chunk(self, data: bytes):
        self.wfile.write(f"{len(data):x}\r\n".encode() + data + b"\r\n")

    def do_GET(self):
        path = self.path.split("?")[0]
        _Handler.hits.append(path)
        try:
            self._route(path)
        except OSError:
            pass  # 받는 쪽이 먼저 끊은 경우

    def _route(self, path: str):
        if path == "/ok":
            self._send(JPEG)
        elif path == "/exact":
            self._send(b"0" * MAX_BYTES)
        elif path == "/over-by-one":
            self._send(b"0" * (MAX_BYTES + 1))
        elif path == "/text":
            self._send(b"<html></html>", "text/html")
        elif path == "/empty":
            self._send(b"")
        elif path == "/gzip":
            self._send(gzip.compress(JPEG), headers=[("Content-Encoding", "gzip")])
        elif path == "/redirect":
            self.send_response(302)
            self.send_header("Location", "/ok")
            self.send_header("Content-Length", "0")
            self.end_headers()
        elif path == "/missing":
            self.send_response(404)
            self.send_header("Content-Length", "0")
            self.end_headers()
        elif path == "/big-declared":
            # 크기를 먼저 밝힌 큰 파일. 본문을 받기 전에 거절해야 한다
            self._send(b"", length=MAX_BYTES * 10)
        elif path == "/big-stream":
            # 크기를 밝히지 않고 연결을 닫을 때까지 보내는 파일. 제한을 넘는 순간 멈춰야 한다
            self._start(("Connection", "close"))
            for _ in range(100):
                self.wfile.write(b"0" * MAX_BYTES)
        elif path == "/chunked-ok":
            self._start(("Transfer-Encoding", "chunked"))
            self._chunk(JPEG[:50])
            self._chunk(JPEG[50:])
            self.wfile.write(b"0\r\n\r\n")
        elif path == "/chunked-exact":
            self._start(("Transfer-Encoding", "chunked"))
            self._chunk(b"0" * (MAX_BYTES // 2))
            self._chunk(b"0" * (MAX_BYTES // 2))
            self.wfile.write(b"0\r\n\r\n")
        elif path == "/chunked-over-by-one":
            self._start(("Transfer-Encoding", "chunked"))
            self._chunk(b"0" * MAX_BYTES)
            self._chunk(b"0")
            self.wfile.write(b"0\r\n\r\n")
        elif path == "/chunked-big":
            self._start(("Transfer-Encoding", "chunked"))
            for _ in range(100):
                self._chunk(b"0" * MAX_BYTES)
            self.wfile.write(b"0\r\n\r\n")
        elif path == "/chunked-cut":
            # chunk 크기를 100이라고 해 놓고 10바이트만 보내고 끊는다 (IncompleteRead)
            self._start(("Transfer-Encoding", "chunked"))
            self.wfile.write(b"64\r\n" + b"0" * 10)
            self.close_connection = True
        elif path == "/bad-status":
            # 상태 줄이 깨진 응답 (BadStatusLine)
            self.wfile.write(b"GARBAGE\r\n\r\n")
            self.close_connection = True
        elif path == "/short":
            # 밝힌 크기보다 적게 보내고 끊는다
            self._start(("Content-Length", "100"))
            self.wfile.write(b"0" * 10)
            self.close_connection = True
        elif path == "/trickle":
            # 본문을 조금씩 계속 보내서, 한 번 기다리는 시간은 넘지 않지만 전체 시간은 넘긴다
            self._start(("Content-Length", "100"))
            for _ in range(100):
                self.wfile.write(b"0")
                self.wfile.flush()
                time.sleep(TIMEOUT / 5)
        elif path == "/slow-headers":
            # 헤더를 한 줄씩 늦게 보낸다. 본문에 닿기 전에 전체 시간을 넘긴다
            self.wfile.write(b"HTTP/1.1 200 OK\r\n")
            for i in range(15):
                self.wfile.write(f"X-Slow-{i}: 1\r\n".encode())
                self.wfile.flush()
                time.sleep(TIMEOUT / 5)
            self.wfile.write(b"Content-Type: image/jpeg\r\nContent-Length: 100\r\n\r\n" + JPEG)
        elif path == "/silent":
            # 연결만 받고 답하지 않는다
            time.sleep(TIMEOUT * 4)
            self.close_connection = True


class _LocalServerTestCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        get_settings.cache_clear()
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
        cls.server.daemon_threads = True
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.base = f"http://127.0.0.1:{cls.server.server_address[1]}"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def setUp(self):
        _Handler.hits.clear()

    def url(self, path: str) -> str:
        return f"{self.base}{path}?token={TOKEN}"

    def assert_safe(self, error: ImageFetchError):
        # 오류 문구와 예외 연결 어디에도 주소와 접근 토큰이 남지 않는다
        self.assertNotIn(TOKEN, str(error))
        self.assertNotIn("127.0.0.1", str(error))
        self.assertIsNone(error.__cause__)
        self.assertIsNone(error.__context__)


class DownloadTest(_LocalServerTestCase):
    """_download: 리다이렉트, 크기 제한, 시간 제한, 끊긴 응답, 오류 문구."""

    def download(self, path: str):
        return _download(self.url(path), MAX_BYTES, TIMEOUT)

    def assert_fails(self, path: str, words: str) -> ImageFetchError:
        with self.assertRaises(ImageFetchError) as caught:
            self.download(path)
        self.assertIn(words, str(caught.exception))
        self.assert_safe(caught.exception)
        return caught.exception

    def test_downloads_image(self):
        self.assertEqual(self.download("/ok"), (JPEG, "image/jpeg"))

    def test_downloads_chunked_image(self):
        self.assertEqual(self.download("/chunked-ok"), (JPEG, "image/jpeg"))

    def test_size_limit_boundary(self):
        self.assertEqual(len(self.download("/exact")[0]), MAX_BYTES)
        self.assertEqual(len(self.download("/chunked-exact")[0]), MAX_BYTES)
        self.assert_fails("/over-by-one", "너무 크다")
        self.assert_fails("/chunked-over-by-one", "너무 크다")

    def test_does_not_follow_redirect(self):
        self.assert_fails("/redirect", "리다이렉트")
        self.assertEqual(_Handler.hits, ["/redirect"])

    def test_error_status(self):
        self.assert_fails("/missing", "404")

    def test_rejects_compressed(self):
        self.assert_fails("/gzip", "압축")

    def test_rejects_declared_large_file(self):
        self.assert_fails("/big-declared", "너무 크다")

    def test_stops_large_stream(self):
        for path in ("/big-stream", "/chunked-big"):
            with self.subTest(path=path):
                started = time.monotonic()
                self.assert_fails(path, "너무 크다")
                self.assertLess(time.monotonic() - started, TIMEOUT)

    def test_rejects_cut_off_body(self):
        self.assert_fails("/short", "끝까지")

    def test_broken_responses_become_image_fetch_error(self):
        # http.client의 예외(IncompleteRead, BadStatusLine)도 ImageFetchError로 바뀐다
        self.assert_fails("/chunked-cut", "끊겼다")
        self.assert_fails("/bad-status", "연결하지 못했다")

    def test_total_time_limit(self):
        started = time.monotonic()
        self.assert_fails("/trickle", "오래")
        self.assertLess(time.monotonic() - started, TIMEOUT * 2)

    def test_no_response(self):
        started = time.monotonic()
        self.assert_fails("/silent", "시간 초과")
        self.assertLess(time.monotonic() - started, TIMEOUT * 2)

    def test_connection_refused(self):
        with self.assertRaises(ImageFetchError) as caught:
            _download(f"http://127.0.0.1:1/x?token={TOKEN}", MAX_BYTES, TIMEOUT)
        self.assert_safe(caught.exception)


class FetchImageTest(_LocalServerTestCase):
    """fetch_image: 주소 검사, 형식 확인, 전체 시간 제한. 내 컴퓨터 서버를 쓰려고 주소 검사만 바꿔 끼운다."""

    async def _fetch(self, path: str) -> bytes:
        return await fetch_image(HttpUrl(self.url(path)), max_bytes=MAX_BYTES, timeout=TIMEOUT)

    def fetch(self, path: str) -> bytes:
        with mock.patch.object(image_fetch, "check_image_url"):
            return asyncio.run(self._fetch(path))

    def timed_failure(self, path: str, words: str) -> float:
        """실패할 때까지 걸린 시간. asyncio.run은 끝날 때 남은 일을 정리하므로 시간은 루프 안에서 잰다."""

        async def timed() -> float:
            started = time.monotonic()
            with self.assertRaisesRegex(ImageFetchError, words) as caught:
                await self._fetch(path)
            elapsed = time.monotonic() - started
            self.assert_safe(caught.exception)
            return elapsed

        with mock.patch.object(image_fetch, "check_image_url"):
            return asyncio.run(timed())

    def test_fetch_ok(self):
        self.assertEqual(self.fetch("/ok"), JPEG)

    def test_rejects_non_image(self):
        with self.assertRaisesRegex(ImageFetchError, "사진 형식"):
            self.fetch("/text")

    def test_rejects_empty(self):
        with self.assertRaisesRegex(ImageFetchError, "비어"):
            self.fetch("/empty")

    def test_errors_from_thread_keep_no_context(self):
        # 스레드에서 난 오류가 루프로 넘어와도 예외 연결에 주소가 붙지 않는다
        self.timed_failure("/redirect", "리다이렉트")

    def test_slow_headers_hit_total_limit(self):
        # 헤더를 조금씩 보내면 스레드 안의 urllib은 끝나지 않지만, 부른 쪽은 제한 시간에 돌아온다
        elapsed = self.timed_failure("/slow-headers", "오래")
        self.assertLess(elapsed, TIMEOUT + 0.5)

    def test_caller_returns_on_time(self):
        def stuck(*args):
            time.sleep(TIMEOUT * 4)

        with mock.patch.object(image_fetch, "_download", stuck):
            elapsed = self.timed_failure("/ok", "오래")
        self.assertLess(elapsed, TIMEOUT + 0.5)

    def test_checks_url_before_download(self):
        for url in (
            f"{self.base}/storage/v1/object/sign/a.jpg?token={TOKEN}",
            "https://evil.example.com/storage/v1/object/sign/a.jpg",
            "https://abcdefgh.supabase.co/storage/v1/object/public/a.jpg",
            "https://abcdefgh.supabase.co/storage/v1/object/sign/%2e%2e/a.jpg",
        ):
            with (
                self.subTest(url=url),
                mock.patch.object(image_fetch, "_download") as download,
                self.assertRaises(RequestValidationError) as caught,
            ):
                asyncio.run(fetch_image(HttpUrl(url)))
            download.assert_not_called()
            self.assertNotIn(TOKEN, json.dumps(caught.exception.errors(), ensure_ascii=False))

    def test_error_response_has_no_url(self):
        response = asyncio.run(image_fetch.image_fetch_error_handler(None, ImageFetchError("사진이 너무 크다")))
        self.assertEqual(response.status_code, 500)
        self.assertEqual(json.loads(response.body), {"detail": "사진을 받지 못했다: 사진이 너무 크다"})


if __name__ == "__main__":
    unittest.main()
