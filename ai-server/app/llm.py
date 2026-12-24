"""LLM 부르기 (AI-10, #128). 식재료 사진(AI-11, #129)도 이 파일로 부른다.

Gemini Interactions API를 HTTP로 부르고, 답 글자와 쓴 토큰 수를 돌려준다. 답의 뜻은 부른 쪽이 정리한다.

- store: false로 보내서 구글 쪽에 대화를 저장하지 않는다.
- 보낸 글자·사진, 받은 답, 키는 로그와 예외에 넣지 않는다. 구글이 보낸 오류 본문도 넣지 않는다.
- 부를 때마다 모델, 걸린 시간, 쓴 토큰 수를 로그에 남긴다. 실패해도 남긴다 (AI-12, #130).
- 서버 오류(500, 503)와 연결 실패만 한 번 더 부른다. 다른 오류는 다시 불러도 같거나 요금이 두 번 나갈 수 있다.
  - 429(한도 초과)는 1초 뒤에 풀리는 일이 드물고, 시간 초과는 이미 시간을 다 썼다.
  - 답이 양식에 맞지 않을 때도 다시 부르지 않는다. 그 답의 요금이 이미 나갔고 사용자가 더 오래 기다린다.
- 시간 값과 다시 부르는 횟수는 app/timeouts.py에 있다.

라이브러리를 늘리지 않으려고 파이썬 기본 urllib을 쓴다. 기다리는 동안 다른 요청을 막지 않게 스레드에서 돌린다.
"""

import asyncio
import base64
import json
import logging
import time
import urllib.error
import urllib.request
from collections.abc import Mapping
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import Any

from app import timeouts

# 리다이렉트를 따라가지 않고 프록시 설정도 쓰지 않는다. 키가 든 헤더가 다른 곳으로 나가지 않게 한다
from app.image_fetch import _describe, _opener

GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/interactions"
_API_REVISION = "2026-05-20"

# 품목이 100개여도 답은 수십 KB다. 이보다 크면 잘못된 답으로 본다
MAX_ANSWER_BYTES = 2 * 1024 * 1024
# LLM을 동시에 부르는 수. 느린 답에 묶인 스레드가 FastAPI의 다른 일까지 막지 않게 전용 묶음을 쓴다
MAX_CONCURRENT_CALLS = 8

# completed가 아닌 상태 중 오류 문구에 그대로 적어도 되는 것
_KNOWN_STATUSES = frozenset({"incomplete", "failed", "cancelled", "in_progress", "requires_action"})

# 구글이 잠깐 뒤 다시 부르라고 안내하는 서버 오류. 이때는 토큰 요금이 나가지 않는다 (Gemini API 문서)
_RETRY_STATUSES = frozenset({500, 503})

_TOO_SLOW = "LLM 답이 너무 오래 걸린다"
_NO_TIME = "남은 시간이 모자라 LLM을 부르지 않았다"

_log = logging.getLogger("uvicorn.error")

_executor = ThreadPoolExecutor(max_workers=MAX_CONCURRENT_CALLS, thread_name_prefix="llm")


@dataclass(frozen=True)
class ModelConfig:
    model: str
    # 정하지 않으면 모델 기본값으로 생각해서 느리고 비싸진다
    thinking_level: str
    # None이면 보내지 않는다. 온도를 받지 않는 모델이 있다
    temperature: float | None = None


# 영수증 글자를 정리하는 모델. 검수한 105장으로 확정했다. 고른 이유는 experiments/receipt_prompt/README.md (#239)
RECEIPT_MODEL = ModelConfig("gemini-3.8-flash", thinking_level="low", temperature=0)
# 식재료 사진을 보는 모델. 아직 임시다. 고른 이유는 experiments/photo_prompt/README.md (#124). 온도를 보내도 무시하는 모델이라 넣지 않는다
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


@dataclass(frozen=True)
class _Reply:
    """한 번 부른 결과. 실패하면 text가 None이고 problem에 이유가 있다."""

    text: str | None = field(default=None, repr=False)
    problem: str = ""
    # 구글이 알려 주지 않았으면 None이다
    input_tokens: int | None = None
    output_tokens: int | None = None
    can_retry: bool = False


def _read_answer(raw: bytes) -> _Reply:
    data = json.loads(raw)
    usage = data.get("usage") or {}
    # 답을 못 쓰게 됐어도 요금은 나갈 수 있어서 쓴 토큰 수를 먼저 읽는다
    input_tokens = _count(usage.get("total_input_tokens"))
    output_tokens = _count(usage.get("total_output_tokens"), usage.get("total_thought_tokens"))

    def failed(problem: str) -> _Reply:
        return _Reply(problem=problem, input_tokens=input_tokens, output_tokens=output_tokens)

    status = data.get("status")
    if status != "completed":
        known = isinstance(status, str) and status in _KNOWN_STATUSES
        return failed(f"LLM이 답을 끝내지 못했다 ({status if known else '모르는 상태'})")
    try:
        text = "".join(
            part.get("text") or ""
            for step in data["steps"]
            if step.get("type") == "model_output"
            for part in step.get("content") or []
        )
    except Exception as error:
        return failed(f"LLM 답의 모양이 다르다 ({type(error).__name__})")
    if not text.strip():
        return failed("LLM 답이 비어 있다")
    return _Reply(text, input_tokens=input_tokens, output_tokens=output_tokens)


def _count(*values: Any) -> int | None:
    """토큰 수를 더한다. 숫자가 하나도 없으면 None이다. 받은 글자가 로그에 섞이지 않게 숫자만 받는다."""
    numbers = [value for value in values if type(value) is int]
    return sum(numbers) if numbers else None


def _call(body: bytes, api_key: str, deadline: float) -> _Reply:
    """한 번 부른다. deadline은 time.monotonic() 기준 마감 시각이다.

    예외를 여기서 내지 않는다. 원래 예외에는 키가 든 헤더 값이나 받은 답이 들어 있을 수 있는데,
    except 블록 안에서 새 예외를 내면 __context__에 남아 로그에 같이 찍힌다.
    """
    headers = {"Content-Type": "application/json", "Api-Revision": _API_REVISION, "x-goog-api-key": api_key}
    raw = b""
    try:
        request = urllib.request.Request(GEMINI_URL, data=body, headers=headers, method="POST")
        with _opener.open(request, timeout=max(0.001, deadline - time.monotonic())) as response:
            # 답을 조금씩 보내면 timeout에 걸리지 않는다. 기다리는 쪽이 떠난 뒤에도 스레드가 남지 않게 여기서도 끊는다
            while len(raw) <= MAX_ANSWER_BYTES and (chunk := response.read1(64 * 1024)):
                raw += chunk
                if time.monotonic() > deadline:
                    return _Reply(problem=_TOO_SLOW)
    except urllib.error.HTTPError as error:
        error.close()
        return _Reply(problem=f"LLM이 {error.code} 오류로 답했다", can_retry=error.code in _RETRY_STATUSES)
    except TimeoutError:
        return _Reply(problem=_TOO_SLOW)
    except OSError as error:
        # URLError는 요청을 다 보내기 전에 난 오류다. 보낸 뒤에 끊긴 것은 이미 처리하고 있을 수 있어서 다시 부르지 않는다
        not_sent = isinstance(error, urllib.error.URLError) and not isinstance(error.reason, TimeoutError)
        return _Reply(problem=f"LLM에 연결하지 못했다 ({_describe(error)})", can_retry=not_sent)
    except Exception as error:
        # 키에 줄바꿈이나 한글이 섞이면 요청을 만들다가 여기로 온다
        return _Reply(problem=f"LLM을 부르다가 오류가 났다 ({type(error).__name__})")
    if len(raw) > MAX_ANSWER_BYTES:
        return _Reply(problem="LLM 답이 너무 크다")
    try:
        return _read_answer(raw)
    except Exception as error:
        return _Reply(problem=f"LLM 답의 모양이 다르다 ({type(error).__name__})")


def _call_with_retry(model: str, body: bytes, api_key: str, deadline: float) -> _Reply:
    """바로 실패했고 시간이 남았으면 MAX_LLM_RETRIES번까지 다시 부른다. 부를 때마다 로그를 남긴다.

    스레드에서 돈다. 부른 쪽이 시간이 지나 떠났어도 실제로 부른 것은 모두 로그에 남는다.
    """
    reply = _Reply(problem=_NO_TIME)
    for attempt in range(1, timeouts.MAX_LLM_RETRIES + 2):
        if attempt > 1:
            time.sleep(timeouts.LLM_RETRY_WAIT_SECONDS)
        # 스레드 줄에서 기다렸거나 다시 부를 차례가 늦어졌으면 여기서 걸린다
        if deadline - time.monotonic() < timeouts.MIN_LLM_SECONDS:
            return reply
        started = time.monotonic()
        reply = _call(body, api_key, deadline)
        _log.log(
            logging.WARNING if reply.text is None else logging.INFO,
            "LLM 호출: 모델 %s, %d번째, %.1f초, 토큰 입력 %s 출력 %s, %s",
            model,
            attempt,
            time.monotonic() - started,
            "모름" if reply.input_tokens is None else reply.input_tokens,
            "모름" if reply.output_tokens is None else reply.output_tokens,
            "성공" if reply.text is not None else f"실패: {reply.problem}",
        )
        if not reply.can_retry:
            return reply
    return reply


async def generate_json(
    config: ModelConfig,
    prompt: str,
    schema: Mapping[str, Any],
    *,
    api_key: str | None,
    image: Image | None = None,
    timeout: float = timeouts.LLM_TIMEOUT_SECONDS,
) -> LlmAnswer:
    """schema 모양의 JSON 글자를 받아 온다. 받지 못하면 LlmError를 낸다.

    timeout은 다시 부르는 시간까지 더한 값이다. MIN_LLM_SECONDS보다 짧으면 부르지 않는다.
    영수증 글자를 보낼 때는 read_masked_receipt로 받은 글자만 prompt에 넣는다.
    답이 schema를 지켰는지는 여기서 확인하지 않는다.
    """
    if not api_key:
        raise LlmError("LLM 키가 없다")
    deadline = time.monotonic() + timeout
    body = _body(config, prompt, schema, image)
    loop = asyncio.get_running_loop()
    call = loop.run_in_executor(_executor, _call_with_retry, config.model, body, api_key, deadline)
    try:
        # urllib의 timeout은 한 번 기다리는 시간이라, 전체 시간은 여기서 끊는다
        reply = await asyncio.wait_for(call, timeout=timeout)
    except TimeoutError:
        reply = _Reply(problem=_TOO_SLOW)
    if reply.text is None:
        raise LlmError(reply.problem)
    return LlmAnswer(reply.text, reply.input_tokens or 0, reply.output_tokens or 0)
