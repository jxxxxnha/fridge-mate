"""영수증 인식 (AI-10, #128).

사진 받기 → 글자 읽고 개인정보 가리기 → LLM으로 정리 → 6-4 양식 순서로 처리한다.
로그에는 걸린 시간과 개수만 남긴다. 영수증 글자, 사진 주소, LLM 답은 남기지 않는다.
"""

import logging
import time

from fastapi import Request, status
from fastapi.responses import JSONResponse
from pydantic import HttpUrl

from app.config import get_settings
from app.image_fetch import fetch_image
from app.ingredients import default_units
from app.llm import RECEIPT_MODEL, LlmError, generate_json
from app.ocr import OcrError
from app.receipt_prompt import ANSWER_SCHEMA, AnswerError, ParsedReceipt, build_prompt, parse_answer
from app.receipt_text import read_masked_receipt
from app.schemas import RecognitionResult

# 따로 로그 설정을 하지 않아도 uvicorn 로그에 같이 나온다
_logger = logging.getLogger("uvicorn.error")

# 사진을 받은 뒤에 나는 오류. main.py가 receipt_error_handler를 붙인다
RECEIPT_ERRORS = (OcrError, LlmError, AnswerError)


async def recognize_receipt_image(image_url: HttpUrl) -> RecognitionResult:
    """영수증 사진을 읽어 6-4 결과를 돌려준다. 글자가 없으면 LLM을 부르지 않고 빈 목록을 돌려준다.

    실패하면 ImageFetchError나 RECEIPT_ERRORS 중 하나를 낸다. 모두 500이 된다.
    """
    started = time.perf_counter()
    image = await fetch_image(image_url)
    fetched = time.perf_counter()
    masked_text = await read_masked_receipt(image)
    read = time.perf_counter()
    if not masked_text.strip():
        _logger.info("영수증 인식: 글자 없음, 사진 받기 %.1f초, 글자 읽기 %.1f초", fetched - started, read - fetched)
        return RecognitionResult(source_type="receipt", items=[])

    units = default_units()
    answer = await generate_json(
        RECEIPT_MODEL,
        build_prompt(masked_text, list(units)),
        ANSWER_SCHEMA,
        api_key=get_settings().llm_api_key,
    )
    answered = time.perf_counter()
    parsed, problem = _parse(answer.text)
    _logger.info(
        "영수증 인식: 사진 받기 %.1f초, 글자 읽기 %.1f초, LLM %.1f초, 토큰 입력 %d 출력 %d, 품목 %s, 고친 값 %s",
        fetched - started,
        read - fetched,
        answered - read,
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


async def receipt_error_handler(request: Request, exc: Exception) -> JSONResponse:
    """RECEIPT_ERRORS를 500으로 바꾼다 (설계 문서 6-4). 세 예외의 문구에는 영수증 글자와 키가 없다."""
    _logger.warning("영수증 인식 실패: %s", exc)
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={"detail": f"영수증을 인식하지 못했다: {exc}"},
    )
