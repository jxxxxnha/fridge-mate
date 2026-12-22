"""식재료 사진 인식 (AI-11, #129).

사진 받기 → 다시 그리기 → VLM으로 재료 읽기 → 6-4 양식 순서로 처리한다.
사진은 우리 서버 밖(VLM)으로 나간다. 그래서 받은 파일을 그대로 보내지 않고 JPEG로 다시 그려서 보낸다.
찍은 위치 같은 사진 정보(EXIF)가 빠지고, 사진이 아닌 파일도 여기서 걸러진다.
로그에는 걸린 시간과 개수만 남긴다. 사진, 사진 주소, VLM 답은 남기지 않는다.
"""

import asyncio
import logging
import time
from concurrent.futures import ThreadPoolExecutor

from pydantic import HttpUrl

from app.config import get_settings
from app.image_fetch import fetch_image
from app.ingredients import default_units
from app.llm import PHOTO_MODEL, Image, generate_json
from app.ocr import OcrError, _decode, _shrink
from app.photo_prompt import ANSWER_SCHEMA, build_prompt, parse_answer
from app.receipt_prompt import AnswerError, ParsedReceipt
from app.schemas import RecognitionResult
from app.timeouts import Deadline

# 화면이 올리는 크기와 같다 (web/src/lib/image-compress.ts의 photo). 모델도 이 크기로 비교했다 (#124)
MAX_LONG_SIDE = 1600
# 화면이 이미 0.8로 줄여 올린다. 한 번 더 줄이면서 작은 날짜 글자가 뭉개지지 않게 조금 높게 둔다
JPEG_QUALITY = 90

_log = logging.getLogger("uvicorn.error")

# 큰 사진은 풀면 150MB쯤 된다. 한 번에 한 장만 풀어서 메모리가 겹치지 않게 한다 (한 장 0.1초 안팎)
_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="photo")


def _redraw(image: bytes) -> bytes:
    """사진을 풀어 긴 변 1600px 안으로 줄이고 JPEG로 다시 만든다. 회전 정보는 그릴 때 반영된다."""
    import cv2

    done, encoded = cv2.imencode(".jpg", _shrink(_decode(image), MAX_LONG_SIDE), [cv2.IMWRITE_JPEG_QUALITY, JPEG_QUALITY])
    if not done:
        raise OcrError("사진을 다시 만들지 못했다")
    return encoded.tobytes()


async def recognize_photo_image(image_url: HttpUrl, deadline: Deadline) -> RecognitionResult:
    """식재료 사진을 보고 6-4 결과를 돌려준다. 먹을거리가 없으면 빈 목록이다.

    실패하면 ImageFetchError나 recognize.py의 RECOGNITION_ERRORS 중 하나를 낸다. 모두 500이 된다.
    """
    started = time.perf_counter()
    original = await fetch_image(image_url)
    fetched = time.perf_counter()
    redrawn = await asyncio.get_running_loop().run_in_executor(_executor, _redraw, original)
    drawn = time.perf_counter()

    answer = await generate_json(
        PHOTO_MODEL,
        build_prompt(list(default_units())),
        ANSWER_SCHEMA,
        api_key=get_settings().vlm_api_key,
        image=Image(redrawn, "image/jpeg"),
        timeout=deadline.llm_timeout(),
    )
    answered = time.perf_counter()
    parsed, problem = _parse(answer.text)
    _log.info(
        "식재료 사진 인식: 사진 받기 %.1f초, 다시 그리기 %.1f초, VLM %.1f초, 토큰 입력 %d 출력 %d, 품목 %s, 고친 값 %s",
        fetched - started,
        drawn - fetched,
        answered - drawn,
        answer.input_tokens,
        answer.output_tokens,
        len(parsed.result.items) if parsed else "못 읽음",
        len(parsed.problems) if parsed else "-",
    )
    if parsed is None:
        raise AnswerError(problem)
    return parsed.result


def _parse(answer: str) -> tuple[ParsedReceipt | None, str]:
    """(정리한 결과, 문제)를 돌려준다. 예상하지 못한 예외의 문구에는 답이 들어갈 수 있어서 종류만 남긴다."""
    try:
        return parse_answer(answer, default_units()), ""
    except AnswerError as error:
        return None, str(error)
    except Exception as error:
        return None, f"LLM 답을 정리하다가 오류가 났다 ({type(error).__name__})"
