"""가짜 응답 모드에서 돌려줄 예시 결과 (설계 문서 6-4, 8-4).

예시의 표준 이름(name)은 식재료 사전(supabase/seed-data/ingredients.csv)에 실제로 있는 이름만 쓴다.
사전과 맞는지는 자동으로 검사하지 않으니, 예시를 고칠 때 직접 확인한다.
양식(6-4)은 서버가 뜰 때 한 번 검사한다. 양식에 맞지 않으면 서버가 뜨지 않는다.
"""

from datetime import date, datetime, timedelta, timezone
from functools import cache
from pathlib import Path
from typing import Literal

from app.schemas import RecognitionItem, RecognitionResult

_DIR = Path(__file__).parent
_KST = timezone(timedelta(hours=9))

SourceType = Literal["receipt", "photo", "order_capture"]

# 예시 날짜는 응답할 때 오늘 기준으로 바꾼다. 고정 날짜면 며칠 뒤 모든 재료가 "지남"이 된다
PURCHASED_DAYS_AGO = 1
EXPIRES_IN_DAYS = 6


def today_kst() -> date:
    return datetime.now(_KST).date()


@cache
def load_example(source_type: SourceType) -> RecognitionResult:
    """예시 파일을 읽어 양식을 검사한다. 날짜는 파일에 적힌 그대로다."""
    text = (_DIR / f"{source_type}.json").read_text(encoding="utf-8")
    return RecognitionResult.model_validate_json(text)


def example_result(source_type: SourceType, today: date | None = None) -> RecognitionResult:
    """예시 결과에서 날짜만 오늘 기준으로 바꿔 돌려준다."""
    today = today or today_kst()
    result = load_example(source_type).model_copy(deep=True)
    if result.purchased_at is not None:
        result.purchased_at = (today - timedelta(days=PURCHASED_DAYS_AGO)).isoformat()
    for item in result.items:
        if item.expires_at is not None:
            item.expires_at = (today + timedelta(days=EXPIRES_IN_DAYS)).isoformat()
    return result


def empty_result(source_type: SourceType) -> RecognitionResult:
    """품목을 하나도 찾지 못한 결과."""
    return RecognitionResult(source_type=source_type, items=[])


def no_food_result(source_type: SourceType, today: date | None = None) -> RecognitionResult:
    """음식이 아닌 품목만 있는 결과. 등록할 재료가 0개인 경우를 시험한다."""
    today = today or today_kst()
    if source_type == "receipt":
        return RecognitionResult(
            source_type="receipt",
            store_name="○○마트",
            purchased_at=(today - timedelta(days=PURCHASED_DAYS_AGO)).isoformat(),
            total_price=8400,
            items=[
                RecognitionItem(raw_name="종량제봉투 20L", is_food=False, quantity=1, unit="묶음", price=4900, confidence=0.97),
                RecognitionItem(raw_name="퐁퐁 주방세제 1L", is_food=False, quantity=1, unit="개", price=3500, confidence=0.93),
            ],
        )
    if source_type == "order_capture":
        return RecognitionResult(
            source_type="order_capture",
            store_name="○○장보기",
            purchased_at=(today - timedelta(days=PURCHASED_DAYS_AGO)).isoformat(),
            total_price=9800,
            items=[
                RecognitionItem(raw_name="3겹 화장지 30m, 12개입", is_food=False, quantity=1, unit="개", price=6900),
                RecognitionItem(raw_name="고무장갑(중)", is_food=False, quantity=1, unit="개", price=2900),
            ],
        )
    return RecognitionResult(
        source_type="photo",
        items=[
            RecognitionItem(raw_name="키친타월", is_food=False, quantity=1, unit="개", confidence=0.88),
            RecognitionItem(raw_name="주방세제 통", is_food=False, quantity=1, unit="개", confidence=0.81),
        ],
    )
