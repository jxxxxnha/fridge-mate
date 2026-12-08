"""인식 주소. 가짜 응답은 AI-3에서, 진짜 인식은 Layer 2에서 붙인다."""

from fastapi import APIRouter, HTTPException, status

from app.schemas import RecognitionResult, RecognizeRequest

router = APIRouter(prefix="/recognize", tags=["인식"])

_NOT_READY = {
    status.HTTP_501_NOT_IMPLEMENTED: {"description": "아직 인식 기능이 없다 (AI-3에서 가짜 응답을 넣는다)"},
}


def _not_ready() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_501_NOT_IMPLEMENTED,
        detail="아직 인식 기능이 없다",
    )


@router.post("/receipt", response_model=RecognitionResult, responses=_NOT_READY)
def recognize_receipt(request: RecognizeRequest) -> RecognitionResult:
    """영수증 사진을 읽어 품목 목록을 돌려준다."""
    raise _not_ready()


@router.post("/photo", response_model=RecognitionResult, responses=_NOT_READY)
def recognize_photo(request: RecognizeRequest) -> RecognitionResult:
    """식재료 사진을 보고 재료와 개수를 돌려준다."""
    raise _not_ready()
