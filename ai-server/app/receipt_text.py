"""영수증 사진에서 개인정보를 가린 글자만 꺼내기 (AI-9, #127).

사진 바이트 → 글자 읽기(app/ocr.py) → 개인정보 가리기(app/privacy.py) → 배송 정보 줄 빼기(app/delivery.py) 순서로 처리한다.
마지막 단계는 쇼핑앱 주문내역 캡처나 배달 전표를 올렸을 때를 위한 것이다 (#250).
가리지 않은 글자는 이 파일 밖으로 내보내지 않는다. 돌려주는 값, 로그, 예외 어디에도 넣지 않는다.
LLM에 보낼 영수증 글자는 read_receipt_lines를 직접 부르지 말고 read_masked_receipt로 받는다 (AI-10, #128).
주문내역 캡처 주소는 read_masked_order_capture로 받는다. 순서는 같고, 배송 정보를 항상 뺀다.
"""

from __future__ import annotations

from collections.abc import Callable

from app.delivery import drop_delivery_info, drop_order_delivery_info, is_plain_receipt
from app.ocr import OcrError, read_receipt_lines
from app.privacy import mask_personal_info


class MaskedReceipt(str):
    """개인정보를 가리고 배송 정보를 뺀 글자. 글자로 그대로 쓰면 된다.

    is_plain은 영수증 규칙(app/receipt_rules/)을 써도 되는 마트 영수증인지다 (#282). "받는사람", "배송지" 줄을 빼고 나면
    주문내역 캡처인지 알 수 없어서, 빼기 전 글자로 정해 같이 넘긴다.
    """

    is_plain: bool

    def __new__(cls, text: str, *, is_plain: bool) -> MaskedReceipt:
        receipt = super().__new__(cls, text)
        receipt.is_plain = is_plain
        return receipt


async def read_masked_receipt(image: bytes, *, queue_timeout: float | None = None) -> MaskedReceipt:
    """영수증 사진을 읽어 개인정보를 가린 글자를 돌려준다. 못 읽거나 못 가리면 OcrError를 낸다.

    배송 정보가 적힌 줄은 빠진다. 영수증 한 줄이 글자 한 줄이고, 줄은 \\n으로 나눈다. 같은 줄의 칸은 빈칸 두 개로 나뉘어 있다.
    사진에 글자가 없으면 빈 글자("")다. queue_timeout은 앞 영수증을 기다리는 시간(초)이다.
    """
    return await _read(image, queue_timeout, drop_delivery_info, check_plain=True)


async def read_masked_order_capture(image: bytes, *, queue_timeout: float | None = None) -> MaskedReceipt:
    """주문내역 캡처를 읽어 개인정보와 배송 정보를 뺀 글자를 돌려준다. 나머지는 read_masked_receipt와 같다.

    사용자가 주문내역이라고 고른 사진이라, 글자가 주문내역처럼 보이는지 따지지 않고 배송 정보를 뺀다.
    """
    return await _read(image, queue_timeout, drop_order_delivery_info, check_plain=False)


async def _read(
    image: bytes, queue_timeout: float | None, drop: Callable[[str], str], *, check_plain: bool
) -> MaskedReceipt:
    masked, problem = await _read_and_mask(image, queue_timeout, drop, check_plain=check_plain)
    # 예외는 except 블록 밖에서 낸다. 안에서 내면 원래 예외가 __context__에 남아 로그에 같이 찍힌다
    if masked is None:
        raise OcrError(problem)
    return masked


async def _read_and_mask(
    image: bytes, queue_timeout: float | None, drop: Callable[[str], str], *, check_plain: bool
) -> tuple[MaskedReceipt | None, str]:
    """(가린 글자, 문제)를 돌려준다. 실패하면 가린 글자가 None이다.

    가리지 않은 글자는 이 함수의 지역 변수에만 둔다. 예외를 여기서 내면 예외 기록(traceback)이
    지역 변수를 붙잡아서, 변수 값까지 남기는 오류 수집 도구가 가리지 않은 글자를 볼 수 있다.
    """
    try:
        lines = await read_receipt_lines(image, queue_timeout=queue_timeout)
        masked = mask_personal_info("\n".join(lines))
        is_plain = is_plain_receipt(masked) if check_plain else False
        return MaskedReceipt(drop(masked), is_plain=is_plain), ""
    except OcrError as error:
        # OcrError 문구에는 사진 내용이 없다 (app/ocr.py)
        return None, str(error)
    except Exception as error:
        # 다른 예외의 문구에는 읽은 글자가 들어갈 수 있어서 종류만 남긴다
        return None, f"영수증 글자를 정리하다가 오류가 났다 ({type(error).__name__})"
