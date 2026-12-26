"""인식 주소. 영수증은 app/receipt.py(AI-10), 식재료 사진은 app/photo.py(AI-11), 쇼핑앱 주문내역은 app/order_capture.py(#250)가 인식한다."""

import asyncio
import logging
import random

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import JSONResponse
from pydantic import HttpUrl

from app import mock
from app.config import get_settings
from app.llm import LlmError
from app.ocr import OcrError
from app.order_capture import recognize_order_capture_image
from app.photo import recognize_photo_image
from app.receipt import recognize_receipt_image
from app.receipt_prompt import AnswerError
from app.schemas import RecognitionResult, RecognizeRequest
from app.security import check_image_url, verify_secret
from app.timeouts import MOCK_TIMEOUT_SECONDS, Deadline, RecognitionTimeout

# 비밀 값은 미들웨어(security.install)가 요청 본문을 읽기 전에 확인한다.
# 여기 붙인 verify_secret은 /docs에 Authorize 버튼을 보이게 하고, 같은 확인을 한 번 더 한다
router =APIRouter(prefix="/recognize", tags=["인식"], dependencies=[Depends(verify_secret)])

# 사진을 받은 뒤에 나는 오류. main.py가 recognition_error_handler를 붙인다
RECOGNITION_ERRORS = (OcrError, LlmError, AnswerError, RecognitionTimeout)

_log = logging.getLogger("uvicorn.error")

# 화면의 로딩 표시를 확인할 수 있게 실제처럼 늦게 답한다 (초)
MOCK_DELAY_SECONDS = (1.0, 2.0)

# 422(요청 양식 오류)는 FastAPI가 기본 형식으로 문서에 넣는다
_RESPONSES = {
    status.HTTP_400_BAD_REQUEST: {
        "description": "가짜 응답 모드가 아닌데 mock_scenario를 넣었다",
    },
    status.HTTP_401_UNAUTHORIZED: {
        "description": "X-AI-Server-Secret 헤더의 비밀 값이 없거나 틀렸다",
    },
    status.HTTP_500_INTERNAL_SERVER_ERROR: {
        "description": "인식 중 오류. 가짜 응답 모드에서는 mock_scenario=error일 때 돌려준다",
    },
}


async def _recognize_in_time(source_type: mock.SourceType, image_url: HttpUrl) -> RecognitionResult:
    """마감 시각까지 인식한다. Next.js가 먼저 끊으면 답을 받을 사람이 없는데 LLM 요금만 나간다."""
    deadline = Deadline()
    recognize = {
        "receipt": recognize_receipt_image,
        "photo": recognize_photo_image,
        "order_capture": recognize_order_capture_image,
    }[source_type]
    result = None
    try:
        # 단계마다 따로 시간을 재지만, 빠진 곳이 있어도 전체 시간은 넘지 않게 여기서 한 번 더 끊는다
        result = await asyncio.wait_for(recognize(image_url, deadline), deadline.left())
    except TimeoutError:
        pass
    if result is None:
        raise RecognitionTimeout("인식이 너무 오래 걸렸다")
    return result


async def _recognize(source_type: mock.SourceType, request: RecognizeRequest) -> RecognitionResult:
    check_image_url(request.image_url)

    if not get_settings().mock_mode:
        if request.mock_scenario is not None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="mock_scenario는 가짜 응답 모드에서만 받는다",
            )
        return await _recognize_in_time(source_type, request.image_url)

    scenario = request.mock_scenario or "normal"
    if scenario == "timeout":
        await asyncio.sleep(MOCK_TIMEOUT_SECONDS)
        return mock.example_result(source_type)

    await asyncio.sleep(random.uniform(*MOCK_DELAY_SECONDS))
    if scenario == "error":
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="가짜 오류 (mock_scenario=error)",
        )
    if scenario == "empty":
        return mock.empty_result(source_type)
    if scenario == "no_food":
        return mock.no_food_result(source_type)
    return mock.example_result(source_type)


async def recognition_error_handler(request: Request, exc: Exception) -> JSONResponse:
    """RECOGNITION_ERRORS를 500으로 바꾼다 (설계 문서 6-4). 이 예외들의 문구에는 읽은 글자, 사진, 키가 없다."""
    path = request.url.path
    target = "식재료 사진" if path.endswith("/photo") else "주문내역 캡처" if path.endswith("/order_capture") else "영수증"
    _log.warning("%s 인식 실패: %s", target, exc)
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={"detail": f"{target} 인식 실패: {exc}"},
    )


@router.post("/receipt", response_model=RecognitionResult, responses=_RESPONSES)
async def recognize_receipt(request: RecognizeRequest) -> RecognitionResult:
    """영수증 사진을 읽어 품목 목록을 돌려준다."""
    return await _recognize("receipt", request)


@router.post("/photo", response_model=RecognitionResult, responses=_RESPONSES)
async def recognize_photo(request: RecognizeRequest) -> RecognitionResult:
    """식재료 사진을 보고 재료와 개수를 돌려준다."""
    return await _recognize("photo", request)


@router.post("/order_capture", response_model=RecognitionResult, responses=_RESPONSES)
async def recognize_order_capture(request: RecognizeRequest) -> RecognitionResult:
    """쇼핑앱 주문내역 캡처를 읽어 산 품목 목록을 돌려준다. 취소·반품한 상품은 뺀다."""
    return await _recognize("order_capture", request)
