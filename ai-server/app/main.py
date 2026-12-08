from typing import Literal

from fastapi import FastAPI
from pydantic import BaseModel

from app import recognize
from app.config import get_settings

settings = get_settings()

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
