"""쇼핑앱 주문내역 캡처 인식 (#250).

순서, 시간 제한, 로그 규칙은 영수증(app/receipt.py)과 같다. 배송 정보 빼기, 지시문, 답 정리만 다르다.
"""

from pydantic import HttpUrl

from app.order_prompt import ANSWER_SCHEMA, build_prompt, parse_answer
from app.receipt import recognize_text_image
from app.receipt_text import read_masked_order_capture
from app.schemas import RecognitionResult
from app.timeouts import Deadline


async def recognize_order_capture_image(image_url: HttpUrl, deadline: Deadline) -> RecognitionResult:
    """주문내역 캡처를 읽어 6-4 결과를 돌려준다. 실패할 때 내는 예외는 recognize_receipt_image와 같다."""
    return await recognize_text_image(
        image_url,
        deadline,
        source_type="order_capture",
        label="주문내역 캡처",
        read_text=read_masked_order_capture,
        build_prompt=build_prompt,
        schema=ANSWER_SCHEMA,
        parse=parse_answer,
    )
