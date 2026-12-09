from typing import Literal

from fastapi import FastAPI
from pydantic import BaseModel

from app import mock, recognize, security
from app.config import get_settings

settings = get_settings()

if settings.mock_mode:
    # 예시 파일이 6-4 양식에 맞지 않으면 첫 요청이 아니라 서버가 뜰 때 바로 알게 한다
    for source_type in ("receipt", "photo"):
        mock.load_example(source_type)
        mock.no_food_result(source_type)

app = FastAPI(
    title="냉장고를 부탁해 AI 서버",
    description="영수증과 식재료 사진을 인식해 결과를 돌려준다. 저장은 Next.js 서버가 한다.",
    version="0.1.0",
)

app.include_router(recognize.router)


class HealthResponse(BaseModel):
    status: Literal["ok"]
    mock_mode: bool


@app.get("/health", response_model=HealthResponse, tags=["상태"])
def health() -> HealthResponse:
    """서버가 살아 있는지, 가짜 응답 모드인지 알려 준다."""
    return HealthResponse(status="ok", mock_mode=settings.mock_mode)


# 주소를 모두 만든 뒤에 확인한다. 이 줄은 파일 맨 끝에 둔다
security.assert_all_routes_protected(app)
