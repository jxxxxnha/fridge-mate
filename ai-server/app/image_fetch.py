"""사진 받아 오기 (AI-8, #126).

Next.js 서버가 넘긴 사진 임시 주소(signed URL)에서 사진을 받는다. 설계 문서 6-4를 지킨다.

- check_image_url을 통과한 주소만 쓴다. 주소를 다시 조립하지 않는다.
- 리다이렉트는 따라가지 않는다. 따라가면 주소 검사가 소용없어진다(SSRF).
- 사진 보관함 제한(5MB)까지만 받는다. 넘으면 끝까지 받지 않고 멈춘다.
- 정해진 시간 안에 다 받지 못하면 멈춘다.
- 사진 주소에는 접근 토큰이 들어 있어서 로그와 오류 응답에 남기지 않는다.

라이브러리를 늘리지 않으려고 파이썬 기본 urllib을 쓴다. urllib은 기다리는 동안 다른 요청을 막으므로
스레드에서 돌린다.
"""

import asyncio
import http.client
import logging
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor

from fastapi import Request, status
from fastapi.responses import JSONResponse
from pydantic import HttpUrl

from app.security import check_image_url

# 사진 보관함(recognition-images)이 받는 파일 하나의 최대 크기 (DB-3 마이그레이션의 file_size_limit)
MAX_IMAGE_BYTES = 5 * 1024 * 1024
# 사진을 다 받기까지 기다리는 시간 (초). 인식 전체 시간(app/timeouts.py의 RECOGNITION_TIMEOUT_SECONDS) 안에서
# 받는 데 너무 오래 쓰지 않는다
FETCH_TIMEOUT_SECONDS = 10.0
# 사진 보관함이 받는 형식 (DB-3 마이그레이션의 allowed_mime_types)
ALLOWED_CONTENT_TYPES = frozenset({"image/jpeg", "image/png", "image/webp"})
# 사진을 동시에 받는 수. 느린 응답에 묶인 스레드가 FastAPI의 다른 일(기본 스레드 묶음)까지 막지 않게
# 사진 받기 전용 묶음을 따로 둔다. 다 차면 뒤 요청은 기다리다 시간 제한에 걸려 오류로 끝난다
MAX_CONCURRENT_FETCHES = 8

_CHUNK_BYTES = 64 * 1024
# 연결이 끊기거나 응답 모양이 깨졌을 때 나는 예외. http.client의 예외(IncompleteRead, BadStatusLine 등)는
# OSError가 아니어서 따로 넣는다
_TRANSPORT_ERRORS = (urllib.error.URLError, http.client.HTTPException, OSError)

# 따로 로그 설정을 하지 않아도 uvicorn 로그에 같이 나온다
_log = logging.getLogger("uvicorn.error")

_executor = ThreadPoolExecutor(max_workers=MAX_CONCURRENT_FETCHES, thread_name_prefix="image-fetch")


class ImageFetchError(Exception):
    """사진을 받지 못했다. 메시지에는 주소를 넣지 않는다."""


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    # None을 돌려주면 urllib이 3xx 응답을 따라가지 않고 HTTPError로 넘긴다
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


# 환경 변수의 프록시 설정을 따르지 않는다. 사진은 우리 Supabase에서 바로 받는다
_opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect)


def _describe(error: BaseException) -> str:
    """오류 종류만 남긴다. 예외 문구에는 주소가 들어갈 수 있어서 쓰지 않는다."""
    reason = getattr(error, "reason", error)
    return "시간 초과" if isinstance(reason, TimeoutError) else type(reason).__name__


def _download(url: str, max_bytes: int, timeout: float) -> tuple[bytes, str]:
    """주소에서 내용을 받아 (내용, Content-Type)을 돌려준다. 주소 검사는 하지 않는다.

    ImageFetchError는 except 블록 밖에서 낸다. 안에서 내면 `from None`을 써도 원래 예외가
    __context__에 남는데, urllib의 HTTPError는 토큰이 든 주소를 들고 있기 때문이다.
    """
    deadline = time.monotonic() + timeout
    request = urllib.request.Request(url, method="GET", headers={"Accept": ", ".join(sorted(ALLOWED_CONTENT_TYPES))})
    problem: str | None = None
    try:
        # timeout은 연결, 헤더, 본문을 한 번 기다리는 시간이다. 전체 시간은 본문을 받으며 deadline으로 보고,
        # 헤더까지 오래 걸리는 경우는 fetch_image의 wait_for가 끊는다
        response: http.client.HTTPResponse = _opener.open(request, timeout=timeout)
    except urllib.error.HTTPError as error:
        error.close()
        if 300 <= error.code < 400:
            problem = f"리다이렉트 응답({error.code})은 따라가지 않는다"
        else:
            problem = f"사진 보관함이 {error.code} 오류로 답했다"
    except _TRANSPORT_ERRORS as error:
        problem = f"사진 보관함에 연결하지 못했다 ({_describe(error)})"
    if problem is not None:
        raise ImageFetchError(problem)

    with response:
        if response.status != 200:
            raise ImageFetchError(f"사진 보관함이 {response.status}로 답했다")
        encoding = (response.headers.get("Content-Encoding") or "identity").strip().lower()
        if encoding != "identity":
            # 압축된 바이트를 사진으로 넘기지 않는다. Accept-Encoding을 보내지 않으니 정상이면 오지 않는다
            raise ImageFetchError("압축된 응답은 받지 않는다")
        content_type = (response.headers.get_content_type() or "").lower()
        declared = response.headers.get("Content-Length")
        if declared is not None and declared.isdigit() and int(declared) > max_bytes:
            raise ImageFetchError("사진이 너무 크다")

        chunks: list[bytes] = []
        received = 0
        while True:
            if time.monotonic() > deadline:
                raise ImageFetchError("사진을 받는 데 시간이 너무 오래 걸린다")
            try:
                # read1은 와 있는 만큼만 돌려준다. read(n)은 n바이트가 찰 때까지 기다려서 전체 시간을 넘길 수 있다
                chunk = response.read1(_CHUNK_BYTES)
            except _TRANSPORT_ERRORS as error:
                problem = f"사진을 받다가 끊겼다 ({_describe(error)})"
            if problem is not None:
                raise ImageFetchError(problem)
            if not chunk:
                break
            received += len(chunk)
            if received > max_bytes:
                raise ImageFetchError("사진이 너무 크다")
            chunks.append(chunk)

    if declared is not None and declared.isdigit() and received != int(declared):
        raise ImageFetchError("사진을 끝까지 받지 못했다")
    return b"".join(chunks), content_type


async def fetch_image(
    image_url: HttpUrl,
    *,
    max_bytes: int = MAX_IMAGE_BYTES,
    timeout: float = FETCH_TIMEOUT_SECONDS,
) -> bytes:
    """사진 임시 주소에서 사진을 받는다.

    주소가 규칙에 맞지 않으면 422(RequestValidationError), 받지 못하면 ImageFetchError를 낸다.
    ImageFetchError는 main.py에 붙인 처리기가 500으로 바꾼다.
    """
    check_image_url(image_url)
    loop = asyncio.get_running_loop()
    timed_out = False
    try:
        # 부른 쪽은 timeout 안에 꼭 돌아온다. 스레드는 멈출 수 없어서, 헤더를 조금씩 보내는 서버라면
        # 한 번 기다리는 시간(timeout)이 지나 끊길 때까지 남는다. 그래서 전용 묶음(최대 8개)에서 돌린다
        content, content_type = await asyncio.wait_for(
            loop.run_in_executor(_executor, _download, str(image_url), max_bytes, timeout),
            timeout=timeout,
        )
    except TimeoutError:
        timed_out = True
    if timed_out:
        raise ImageFetchError("사진을 받는 데 시간이 너무 오래 걸린다")
    if content_type not in ALLOWED_CONTENT_TYPES:
        raise ImageFetchError("사진 형식이 아니다")
    if not content:
        raise ImageFetchError("사진이 비어 있다")
    return content


async def image_fetch_error_handler(request: Request, exc: ImageFetchError) -> JSONResponse:
    """ImageFetchError를 500으로 바꾼다 (설계 문서 6-4 "500: 인식 중 오류"). 주소는 넣지 않는다."""
    # Next.js 서버는 5xx 본문을 기록하지 않아서, 이유는 여기 로그에만 남는다
    _log.warning("사진 받기 실패: %s", exc)
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={"detail": f"사진을 받지 못했다: {exc}"},
    )
