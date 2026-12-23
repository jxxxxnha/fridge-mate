"""인식 주소. 영수증은 진짜로 인식하고(AI-10), 식재료 사진은 아직 가짜 응답 모드만 있다 (AI-11에서 붙인다)."""

import asyncio
import random

from fastapi import APIRouter, Depends, HTTPException, status

from app import mock
from app.config import get_settings
from app.receipt import recognize_receipt_image
from app.schemas import RecognitionResult, RecognizeRequest
from app.security import check_image_url, verify_secret

# 비밀 값은 미들웨어(security.install)가 요청 본문을 읽기 전에 확인한다.
# 여기 붙인 verify_secret은 /docs에 Authorize 버튼을 보이게 하고, 같은 확인을 한 번 더 한다
router =APIRouter(prefix="/recognize", tags=["인식"], dependencies=[Depends(verify_secret)])

# 화면의 로딩 표시를 확인할 수 있게 실제처럼 늦게 답한다 (초)
MOCK_DELAY_SECONDS = (1.0, 2.0)
# Next.js 서버의 시간 초과(30초)를 시험할 때 쓴다 (ADD-4)
MOCK_TIMEOUT_SECONDS = 35.0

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
    status.HTTP_501_NOT_IMPLEMENTED: {
        "description": "가짜 응답 모드가 아닌데 식재료 사진을 넣었다. 사진 인식은 아직 없다 (AI-11에서 붙인다)",
    },
}


async def _recognize(source_type: mock.SourceType, request: RecognizeRequest) -> RecognitionResult:
    check_image_url(request.image_url)

    if not get_settings().mock_mode:
        if request.mock_scenario is not None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="mock_scenario는 가짜 응답 모드에서만 받는다",
            )
        if source_type == "receipt":
            return await recognize_receipt_image(request.image_url)
        raise HTTPException(
            status_code=status.HTTP_501_NOT_IMPLEMENTED,
            detail="아직 식재료 사진 인식 기능이 없다",
        )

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


@router.post("/receipt", response_model=RecognitionResult, responses=_RESPONSES)
async def recognize_receipt(request: RecognizeRequest) -> RecognitionResult:
    """영수증 사진을 읽어 품목 목록을 돌려준다."""
    return await _recognize("receipt", request)


@router.post("/photo", response_model=RecognitionResult, responses=_RESPONSES)
async def recognize_photo(request: RecognizeRequest) -> RecognitionResult:
    """식재료 사진을 보고 재료와 개수를 돌려준다."""
    return await _recognize("photo", request)
