"""영수증 인식 (AI-10, #128).

사진 받기 → 글자 읽고 개인정보 가리기 → LLM으로 정리 → 6-4 양식 순서로 처리한다.
LLM이 실패하면 같은 글자에서 규칙(app/receipt_rules/)으로 예비 결과를 만든다 (#282).
로그에는 걸린 시간과 개수만 남긴다. 영수증 글자, 사진 주소, LLM 답은 남기지 않는다.
쇼핑앱 주문내역(app/order_capture.py)도 recognize_text_image로 같은 순서를 지난다 (#250).
"""

import asyncio
import logging
import time
from collections.abc import Awaitable, Callable, Mapping
from typing import Any, Literal

from pydantic import HttpUrl

from app.config import get_settings
from app.image_fetch import fetch_image
from app.ingredients import default_units
from app.llm import RECEIPT_MODEL, LlmError, generate_json
from app.receipt_prompt import ANSWER_SCHEMA, AnswerError, ParsedReceipt, build_prompt, parse_answer
from app.receipt_rules.extract import fallback_result
from app.receipt_text import MaskedReceipt, read_masked_receipt
from app.schemas import RecognitionResult
from app.timeouts import RULES_SECONDS, Deadline, RecognitionTimeout

# 따로 로그 설정을 하지 않아도 uvicorn 로그에 같이 나온다
_log = logging.getLogger("uvicorn.error")


async def recognize_receipt_image(image_url: HttpUrl, deadline: Deadline) -> RecognitionResult:
    """영수증 사진을 읽어 6-4 결과를 돌려준다. 글자가 없으면 LLM을 부르지 않고 빈 목록을 돌려준다.

    실패하면 ImageFetchError나 recognize.py의 RECOGNITION_ERRORS 중 하나를 낸다. 모두 500이 된다.
    """
    return await recognize_text_image(
        image_url,
        deadline,
        source_type="receipt",
        label="영수증",
        read_text=read_masked_receipt,
        build_prompt=build_prompt,
        schema=ANSWER_SCHEMA,
        parse=parse_answer,
    )


async def recognize_text_image(
    image_url: HttpUrl,
    deadline: Deadline,
    *,
    source_type: Literal["receipt", "order_capture"],
    label: str,
    read_text: Callable[..., Awaitable[MaskedReceipt]],
    build_prompt: Callable[[str, list[str]], str],
    schema: Mapping[str, Any],
    parse: Callable[[str, Mapping[str, str]], ParsedReceipt],
) -> RecognitionResult:
    """사진의 글자를 읽어 LLM으로 정리한다. read_text는 개인정보를 가린 글자만 돌려주는 함수여야 한다 (app/receipt_text.py)."""
    started = time.perf_counter()
    image = await fetch_image(image_url)
    fetched = time.perf_counter()
    masked_text = None
    try:
        # 앞 영수증을 기다린 시간도 들어간다. LLM을 부를 시간이 모자라게 되면 여기서 그만둔다
        masked_text = await asyncio.wait_for(
            read_text(image, queue_timeout=deadline.ocr_queue_timeout()), deadline.left_before_llm()
        )
    except TimeoutError:
        pass
    if masked_text is None:
        raise RecognitionTimeout("글자 읽기가 너무 오래 걸렸다")
    read = time.perf_counter()
    if not masked_text.strip():
        _log.info("%s 인식: 글자 없음, 사진 받기 %.1f초, 글자 읽기(기다린 시간 포함) %.1f초", label, fetched - started, read - fetched)
        return RecognitionResult(source_type=source_type, items=[])

    units = default_units()
    failed = None
    try:
        answer = await generate_json(
            RECEIPT_MODEL,
            build_prompt(masked_text, list(units)),
            schema,
            api_key=get_settings().llm_api_key,
            timeout=deadline.llm_timeout(keep=RULES_SECONDS if source_type == "receipt" else 0),
        )
    except LlmError as error:
        failed = error
    if failed is not None:
        if source_type == "receipt":
            return await _read_by_rules(masked_text, failed)
        raise failed
    answered = time.perf_counter()
    parsed, problem = _parse(answer.text, parse)
    _log.info(
        "%s 인식: 사진 받기 %.1f초, 글자 읽기(기다린 시간 포함) %.1f초, LLM %.1f초, 토큰 입력 %d 출력 %d, 품목 %s, 고친 값 %s",
        label,
        fetched - started,
        read - fetched,
        answered - read,
        answer.input_tokens,
        answer.output_tokens,
        len(parsed.result.items) if parsed else "못 읽음",
        len(parsed.problems) if parsed else "-",
    )
    if parsed is None:
        if source_type == "receipt":
            return await _read_by_rules(masked_text, AnswerError(problem))
        raise AnswerError(problem)
    return parsed.result


def _parse(
    answer: str, parse: Callable[[str, Mapping[str, str]], ParsedReceipt]
) -> tuple[ParsedReceipt | None, str]:
    """(정리한 결과, 문제)를 돌려준다. 예상하지 못한 예외의 문구에는 답이 들어갈 수 있어서 종류만 남긴다."""
    try:
        return parse(answer, default_units()), ""
    except AnswerError as error:
        return None, str(error)
    except Exception as error:
        return None, f"LLM 답을 정리하다가 오류가 났다 ({type(error).__name__})"


async def _read_by_rules(masked_text: MaskedReceipt, failed: LlmError | AnswerError) -> RecognitionResult:
    """LLM이 실패한 까닭을 남기고 규칙으로 예비 결과를 만든다. 만들지 못하면 failed를 그대로 낸다.

    규칙이 오래 걸려도 전체 시간 제한(recognize.py)에 끊기게 스레드에서 돌린다.
    """
    _log.warning("영수증 LLM 실패: %s", failed)
    started = time.perf_counter()
    result, problem = await asyncio.to_thread(_fallback, masked_text)
    if result is None:
        _log.info("영수증 예비 결과 없음: %s", problem)
        raise failed
    _log.info("영수증 예비 결과: 규칙 %.2f초, 품목 %d", time.perf_counter() - started, len(result.items))
    return result


def _fallback(masked_text: MaskedReceipt) -> tuple[RecognitionResult | None, str]:
    """(예비 결과, 문제)를 돌려준다. 예외의 문구에는 영수증 글자가 들어갈 수 있어서 종류만 남긴다."""
    if not masked_text.is_plain:
        return None, "마트 영수증인지 분명하지 않다"
    try:
        return fallback_result(masked_text), "음식을 찾지 못했다"
    except Exception as error:
        return None, f"규칙이 오류를 냈다 ({type(error).__name__})"
