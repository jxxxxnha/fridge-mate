from typing import Literal

from fastapi import FastAPI
from pydantic import BaseModel

from app import ingredients, mock, ocr, recognize, security
from app.config import get_settings
from app.image_fetch import ImageFetchError, image_fetch_error_handler
from app.receipt_rules.extract import matcher

settings = get_settings()

if settings.mock_mode:
    # 예시 파일이 6-4 양식에 맞지 않으면 첫 요청이 아니라 서버가 뜰 때 바로 알게 한다
    for source_type in ("receipt", "photo", "order_capture"):
        mock.load_example(source_type)
        mock.no_food_result(source_type)
else:
    # PaddleOCR은 서버가 뜰 때 따로 띄운 프로세스에 불러 둔다 (3~5초). 첫 영수증 요청이 느려지지 않고, 못 불러오면 바로 알 수 있다.
    # 가짜 응답 모드에서는 불러오지 않아서 메모리를 쓰지 않는다
    ocr.load()
    ingredients.default_units()
    matcher()

app = FastAPI(
    title="냉장고를 부탁해 AI 서버",
    description="영수증, 식재료 사진, 쇼핑앱 주문내역 캡처를 인식해 결과를 돌려준다. 저장은 Next.js 서버가 한다.",
    version="0.1.0",
)

# PUBLIC_PATHS(/health, API 문서)를 뺀 모든 주소는 비밀 값이 있어야 응답한다
security.install(app)
# 사진을 받지 못하면 주소를 빼고 500으로 답한다 (AI-8)
app.add_exception_handler(ImageFetchError, image_fetch_error_handler)
# 글자 읽기, LLM·VLM, 답 정리에서 실패하면 읽은 내용을 빼고 500으로 답한다 (AI-10, AI-11)
for error_type in recognize.RECOGNITION_ERRORS:
    app.add_exception_handler(error_type, recognize.recognition_error_handler)

app.include_router(recognize.router)


class HealthResponse(BaseModel):
    status: Literal["ok"]
    mock_mode: bool


@app.get("/health", response_model=HealthResponse, tags=["상태"])
def health() -> HealthResponse:
    """서버가 살아 있는지, 가짜 응답 모드인지 알려 준다."""
    return HealthResponse(status="ok", mock_mode=settings.mock_mode)
