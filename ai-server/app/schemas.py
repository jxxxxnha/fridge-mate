"""인식 요청과 결과 양식. 설계 문서 6-4와 칸 이름이 똑같아야 한다.

양식을 바꿀 때는 설계 문서 6-4와 이 파일을 같은 PR에서 고치고, BE(ADD-4)와 먼저 맞춘다.
"""

from datetime import date
from typing import Annotated, Any, Literal

from pydantic import (
    AfterValidator,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    HttpUrl,
    StringConstraints,
    model_validator,
)


def _check_real_date(value: str) -> str:
    # 형식은 맞지만 없는 날짜(2026-02-30 등)를 막는다
    if date.fromisoformat(value).year < 100:
        # "26-12-10"을 0026-12-10으로 적은 값. web의 날짜 검사가 거절해서 영수증 전체가 실패한다
        raise ValueError("연도가 두 자리다")
    return value


def _blank_to_none(value: Any) -> Any:
    # LLM은 모르는 값을 ""로 내는 일이 많다. 6-4 규칙대로 모르면 null로 둔다
    if isinstance(value, str) and value.strip() == "":
        return None
    return value


# 날짜는 항상 YYYY-MM-DD 문자열로 주고받는다 (설계 문서 6-3)
IsoDate = Annotated[
    str,
    StringConstraints(pattern=r"^\d{4}-\d{2}-\d{2}$"),
    AfterValidator(_check_real_date),
    Field(examples=["2026-12-06"]),
]

# 모를 수 있는 글자 칸. 빈 문자열과 공백만 있는 값은 null로 바꾼다
OptionalText = Annotated[str | None, BeforeValidator(_blank_to_none)]
OptionalDate = Annotated[IsoDate | None, BeforeValidator(_blank_to_none)]

# DB의 금액 칸(int)에 들어가는 가장 큰 값. 넘으면 저장할 때 영수증 전체가 실패한다
MAX_WON = 2_147_483_647

_MODEL_CONFIG = ConfigDict(
    # 6-4에 없는 칸이 들어오면 거절한다. 칸 이름 오타를 일찍 잡기 위해서다
    extra="forbid",
    # 앞뒤 공백을 지운다
    str_strip_whitespace=True,
    # Infinity, NaN을 숫자로 받지 않는다
    allow_inf_nan=False,
    # 응답에는 기본값이 있는 칸도 항상 들어간다. /docs에도 필수 칸으로 보이게 한다
    json_schema_serialization_defaults_required=True,
)


class RecognitionItem(BaseModel):
    """인식한 품목 하나. 모르는 값은 지어내지 말고 null로 둔다."""

    model_config = _MODEL_CONFIG

    raw_name: str = Field(
        min_length=1,
        description="영수증, 포장지, 주문내역에 적힌 글자 그대로",
        examples=["서울우유 1L"],
    )
    name: OptionalText = Field(
        default=None,
        description="사전에 있는 표준 이름. 사전에 없으면 null",
        examples=["우유"],
    )
    unmatched: bool = Field(
        default=False,
        strict=True,
        description='음식인데 사전에 없으면 true. 화면에 "미등록"으로 보여 준다. 음식인데 name이 null이면 서버가 true로 바꾼다',
    )
    is_food: bool = Field(
        default=True,
        strict=True,
        description="봉투, 휴지처럼 음식이 아니면 false. 등록 대상에서 뺀다",
    )
    quantity: float | None = Field(
        default=None,
        gt=0,
        strict=True,
        description="수량. 영수증과 주문내역은 산 개수, 사진은 보이는 개수. 달걀 30구처럼 낱개로 세는 묶음은 낱개 수 (30)",
        examples=[2],
    )
    unit: OptionalText = Field(
        default=None,
        description="수량의 단위 (개, 팩, 단 등). CALC-2의 단위 목록 안의 값만 쓴다 (설계 문서 6-4)",
        examples=["팩"],
    )
    package_amount: float | None = Field(
        default=None,
        gt=0,
        strict=True,
        description="포장 용량. 모르면 null",
        examples=[1000],
    )
    amount_unit: Literal["g", "ml"] | None = Field(
        default=None,
        description="포장 용량의 단위. g 또는 ml",
        examples=["ml"],
    )
    price: int | None = Field(
        default=None,
        ge=0,
        le=MAX_WON,
        strict=True,
        description="그 품목에 낸 가격(원). 산 개수를 모두 더하고 할인을 뺀 값. 사진이면 null",
        examples=[5800],
    )
    expires_at: OptionalDate = Field(
        default=None,
        description="포장지에서 읽은 소비기한 (YYYY-MM-DD). 사진만 해당하고, 모르면 null",
    )
    needs_review: bool = Field(
        default=False,
        strict=True,
        description="값이 불확실하거나 비어 있으면 true. 확인 화면에서 강조한다. 음식인데 name이나 quantity가 null이면 서버가 true로 바꾼다",
    )
    confidence: float | None = Field(
        default=None,
        ge=0,
        le=1,
        strict=True,
        description="AI가 얼마나 확신하는지 (0~1)",
        examples=[0.61],
    )

    @model_validator(mode="after")
    def _apply_review_rules(self) -> "RecognitionItem":
        # 6-4 규칙을 값이 빠졌을 때도 지키게 한다. 거절하지 않고 확인 화면에서 사람이 보게 한다
        if (self.package_amount is None) != (self.amount_unit is None):
            # 포장 용량은 숫자와 단위가 같이 있어야 쓸 수 있다. 하나만 있으면 모르는 것으로 본다
            self.package_amount = None
            self.amount_unit = None
            self.needs_review = True
        if self.is_food and self.name is None:
            self.unmatched = True
        if self.is_food and (self.name is None or self.quantity is None):
            self.needs_review = True
        return self


class RecognitionResult(BaseModel):
    """인식 결과 (AI 서버 → Next.js 서버). 영수증, 사진, 주문내역 캡처가 같은 양식을 쓴다."""

    model_config = _MODEL_CONFIG

    source_type: Literal["receipt", "photo", "order_capture"] = Field(
        description="영수증이면 receipt, 사진이면 photo, 쇼핑앱 주문내역 캡처면 order_capture",
    )
    store_name: OptionalText = Field(
        default=None,
        description="영수증에서 읽은 가게 이름, 주문내역이면 쇼핑앱 이름. 사진이면 null",
        examples=["○○마트"],
    )
    purchased_at: OptionalDate = Field(
        default=None,
        description="영수증에서 읽은 구매일, 주문내역이면 주문한 날, 안 보이면 도착한 날 (YYYY-MM-DD). 여러 개면 가장 이른 날. 사진이면 null",
    )
    total_price: int | None = Field(
        default=None,
        ge=0,
        le=MAX_WON,
        strict=True,
        description="영수증이나 주문내역에서 읽은 총액(원). 사진이면 null",
        examples=[23500],
    )
    items: list[RecognitionItem] = Field(description="인식한 품목 목록")
    # 예비 결과일 때만 보낸다. false면 응답에 칸이 없어서 Gemini가 성공한 응답은 이 칸이 생기기 전과 똑같다
    fallback: bool = Field(
        default=False,
        strict=True,
        exclude_if=lambda value: not value,
        description="LLM이 실패해서 규칙으로 만든 예비 결과면 true. 예비 결과가 아니면 이 칸을 보내지 않는다. 영수증만 해당한다",
    )

    @model_validator(mode="after")
    def _clear_fields_for_source(self) -> "RecognitionResult":
        # 영수증에만 있는 칸과 사진에만 있는 칸을 정리한다 (설계 문서 6-4). 거절하지 않고 null로 비운다.
        # 주문내역 캡처는 영수증과 같다
        if self.source_type == "photo":
            self.store_name = None
            self.purchased_at = None
            self.total_price = None
            self.fallback = False
            for item in self.items:
                item.price = None
        else:
            for item in self.items:
                item.expires_at = None
        return self


class RecognizeRequest(BaseModel):
    """인식 요청 (Next.js 서버 → AI 서버)."""

    model_config = ConfigDict(extra="forbid")

    image_url: HttpUrl = Field(
        description=(
            "Supabase Storage의 사진 임시 주소 (signed URL). AI 서버는 이 주소에서 사진을 받아 간다. "
            "https이고, 우리 Supabase 프로젝트(SUPABASE_URL)의 /storage/v1/object/sign/ 주소만 받는다"
        ),
        examples=["https://example.supabase.co/storage/v1/object/sign/receipts/user-id/photo.jpg?token=..."],
    )
    mock_scenario: Literal["normal", "empty", "no_food", "error", "timeout"] | None = Field(
        default=None,
        description=(
            "가짜 응답 모드에서만 받는다. normal(기본)은 예시 결과, empty는 품목이 없는 결과, "
            "no_food는 음식이 아닌 품목만 있는 결과, error는 500 오류, "
            "timeout은 55초 뒤에 예시 결과를 돌려준다. 가짜 응답 모드가 아닐 때 넣으면 400으로 거절한다"
        ),
    )
