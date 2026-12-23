"""LLM 부르기 (AI-10, #128). 식재료 사진(AI-11, #129)도 이 파일로 부른다.

Gemini Interactions API를 HTTP로 부르고, 답 글자와 쓴 토큰 수를 돌려준다. 답의 뜻은 부른 쪽이 정리한다.

- store: false로 보내서 구글 쪽에 대화를 저장하지 않는다.
- 보낸 글자·사진, 받은 답, 키는 로그와 예외에 넣지 않는다. 구글이 보낸 오류 본문도 넣지 않는다.
- 실패하면 다시 부르지 않고 LlmError를 낸다. 다시 부를지는 #130에서 정한다.

라이브러리를 늘리지 않으려고 파이썬 기본 urllib을 쓴다. 기다리는 동안 다른 요청을 막지 않게 스레드에서 돌린다.
"""

import asyncio
import base64
import json
import time
import urllib.error
import urllib.request
from collections.abc import Mapping
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import Any

# 리다이렉트를 따라가지 않고 프록시 설정도 쓰지 않는다. 키가 든 헤더가 다른 곳으로 나가지 않게 한다
from app.image_fetch import _describe, _opener

GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/interactions"
_API_REVISION = "2026-05-20"

# 답을 기다리는 시간 (초). 임시 값이고 #130에서 정한다. Next.js 서버는 인식 전체를 30초까지만 기다리는데,
# 글자 읽기가 오래 걸린 영수증은 이 시간을 더하면 30초를 넘을 수 있다
LLM_TIMEOUT_SECONDS = 20.0
# 품목이 100개여도 답은 수십 KB다. 이보다 크면 잘못된 답으로 본다
MAX_ANSWER_BYTES = 2 * 1024 * 1024
# LLM을 동시에 부르는 수. 느린 답에 묶인 스레드가 FastAPI의 다른 일까지 막지 않게 전용 묶음을 쓴다
MAX_CONCURRENT_CALLS = 8

# completed가 아닌 상태 중 오류 문구에 그대로 적어도 되는 것
_KNOWN_STATUSES = frozenset({"incomplete", "failed", "cancelled", "in_progress", "requires_action"})

_TOO_SLOW = "LLM 답이 너무 오래 걸린다"

_executor = ThreadPoolExecutor(max_workers=MAX_CONCURRENT_CALLS, thread_name_prefix="llm")


@dataclass(frozen=True)
class ModelConfig:
    model: str
    # 정하지 않으면 모델 기본값으로 생각해서 느리고 비싸진다
    thinking_level: str
    # None이면 보내지 않는다. 온도를 받지 않는 모델이 있다
    temperature: float | None = None


# 영수증 글자를 정리하는 모델. 고른 이유는 experiments/photo_prompt/README.md (#124, 임시 선택)
RECEIPT_MODEL = ModelConfig("gemini-3.8-flash", thinking_level="low", temperature=0)
# 식재료 사진을 보는 모델 (같은 문서). 온도를 보내도 무시하는 모델이라 넣지 않는다
PHOTO_MODEL = ModelConfig("gemini-helium", thinking_level="minimal")


@dataclass(frozen=True)
class Image:
    content: bytes = field(repr=False)
    mime_type: str


@dataclass(frozen=True)
class LlmAnswer:
    text: str = field(repr=False)
    input_tokens: int
    # 생각한 토큰도 들어 있다. 요금이 출력으로 계산된다
    output_tokens: int


class LlmError(Exception):
    """LLM을 부르지 못했거나 답이 끝나지 않았다. 메시지에는 보낸 글자, 답, 키를 넣지 않는다."""


def _body(config: ModelConfig, prompt: str, schema: Mapping[str, Any], image: Image | None) -> bytes:
    generation: dict[str, Any] = {"thinking_level": config.thinking_level}
    if config.temperature is not None:
        generation["temperature"] = config.temperature
    content: str | list[dict[str, str]] = prompt
    if image is not None:
        data = base64.b64encode(image.content).decode()
        content = [
            {"type": "text", "text": prompt},
            {"type": "image", "mime_type": image.mime_type, "data": data},
        ]
    return json.dumps({
        "model": config.model,
        "input": content,
        "store": False,
        "response_format": {"type": "text", "mime_type": "application/json", "schema": schema},
        "generation_config": generation,
    }).encode()


def _read_answer(raw: bytes) -> tuple[LlmAnswer | None, str]:
    data = json.loads(raw)
    status = data.get("status")
    if status != "completed":
        return None, f"LLM이 답을 끝내지 못했다 ({status if status in _KNOWN_STATUSES else '모르는 상태'})"
    text = "".join(
        part.get("text") or ""
        for step in data["steps"]
        if step.get("type") == "model_output"
        for part in step.get("content") or []
    )
    if not text.strip():
        return None, "LLM 답이 비어 있다"
    usage = data.get("usage") or {}
    output = (usage.get("total_output_tokens") or 0) + (usage.get("total_thought_tokens") or 0)
    return LlmAnswer(text, usage.get("total_input_tokens") or 0, output), ""


def _call(body: bytes, api_key: str, timeout: float) -> tuple[LlmAnswer | None, str]:
    """(답, 문제)를 돌려준다. 실패하면 답이 None이다.

    예외를 여기서 내지 않는다. 원래 예외에는 키가 든 헤더 값이나 받은 답이 들어 있을 수 있는데,
    except 블록 안에서 새 예외를 내면 __context__에 남아 로그에 같이 찍힌다.
    """
    headers = {"Content-Type": "application/json", "Api-Revision": _API_REVISION, "x-goog-api-key": api_key}
    deadline = time.monotonic() + timeout
    raw = b""
    try:
        request = urllib.request.Request(GEMINI_URL, data=body, headers=headers, method="POST")
        with _opener.open(request, timeout=timeout) as response:
            # 답을 조금씩 보내면 timeout에 걸리지 않는다. 기다리는 쪽이 떠난 뒤에도 스레드가 남지 않게 여기서도 끊는다
            while len(raw) <= MAX_ANSWER_BYTES and (chunk := response.read1(64 * 1024)):
                raw += chunk
                if time.monotonic() > deadline:
                    return None, _TOO_SLOW
    except urllib.error.HTTPError as error:
        error.close()
        return None, f"LLM이 {error.code} 오류로 답했다"
    except OSError as error:
        return None, f"LLM에 연결하지 못했다 ({_describe(error)})"
    except Exception as error:
        # 키에 줄바꿈이나 한글이 섞이면 요청을 만들다가 여기로 온다
        return None, f"LLM을 부르다가 오류가 났다 ({type(error).__name__})"
    if len(raw) > MAX_ANSWER_BYTES:
        return None, "LLM 답이 너무 크다"
    try:
        return _read_answer(raw)
    except Exception as error:
        return None, f"LLM 답의 모양이 다르다 ({type(error).__name__})"


async def generate_json(
    config: ModelConfig,
    prompt: str,
    schema: Mapping[str, Any],
    *,
    api_key: str | None,
    image: Image | None = None,
    timeout: float = LLM_TIMEOUT_SECONDS,
) -> LlmAnswer:
    """schema 모양의 JSON 글자를 받아 온다. 받지 못하면 LlmError를 낸다.

    영수증 글자를 보낼 때는 read_masked_receipt로 받은 글자만 prompt에 넣는다.
    답이 schema를 지켰는지는 여기서 확인하지 않는다.
    """
    if not api_key:
        raise LlmError("LLM 키가 없다")
    loop = asyncio.get_running_loop()
    call = loop.run_in_executor(_executor, _call, _body(config, prompt, schema, image), api_key, timeout)
    try:
        # urllib의 timeout은 한 번 기다리는 시간이라, 전체 시간은 여기서 끊는다
        answer, problem = await asyncio.wait_for(call, timeout=timeout)
    except TimeoutError:
        answer, problem = None, _TOO_SLOW
    if answer is None:
        raise LlmError(problem)
    return answer
