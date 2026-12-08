"""환경 변수에서 설정을 읽는다.

이름은 ai-server/.env.example을 따른다. 비밀 값은 로그나 응답에 내보내지 않는다.
"""

import os
from dataclasses import dataclass
from functools import lru_cache

_TRUE_VALUES = {"1", "true", "yes", "on"}
_FALSE_VALUES = {"0", "false", "no", "off"}


def _read_bool(name: str, default: bool) -> bool:
    raw = os.environ.get(name)
    if raw is None or raw.strip() == "":
        return default
    value = raw.strip().lower()
    if value in _TRUE_VALUES:
        return True
    if value in _FALSE_VALUES:
        return False
    raise ValueError(f"{name} 값은 true 또는 false여야 한다. 지금 값: {raw!r}")


def _read_optional(name: str) -> str | None:
    raw = os.environ.get(name)
    if raw is None or raw.strip() == "":
        return None
    return raw.strip()


@dataclass(frozen=True)
class Settings:
    # Next.js 서버가 요청에 붙이는 비밀 값. 확인은 AI-4에서 붙인다
    ai_server_secret: str | None
    # true면 인식 없이 예시 결과를 돌려준다 (설계 문서 8-4). Layer 1은 이 모드만 있다
    mock_mode: bool
    llm_api_key: str | None
    vlm_api_key: str | None


@lru_cache
def get_settings() -> Settings:
    return Settings(
        ai_server_secret=_read_optional("AI_SERVER_SECRET"),
        mock_mode=_read_bool("MOCK_MODE", default=True),
        llm_api_key=_read_optional("LLM_API_KEY"),
        vlm_api_key=_read_optional("VLM_API_KEY"),
    )
