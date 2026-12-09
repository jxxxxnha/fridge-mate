"""환경 변수에서 설정을 읽는다.

이름은 ai-server/.env.example을 따른다. 비밀 값은 로그나 응답, 오류 문구에 내보내지 않는다.
꼭 있어야 하는 값이 없거나 형식이 틀리면 서버가 시작하지 않는다.
"""

import os
from dataclasses import dataclass
from functools import lru_cache

from pydantic import HttpUrl, ValidationError

_TRUE_VALUES = {"1", "true", "yes", "on"}
_FALSE_VALUES = {"0", "false", "no", "off"}

# secrets.token_urlsafe(32)로 만들면 43자다. 짧은 값은 맞혀 볼 수 있어서 막는다
MIN_SECRET_LENGTH = 32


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


def _read_secret(name: str) -> str:
    value = _read_optional(name)
    if value is None:
        raise ValueError(
            f"{name}이 비어 있다. 비밀 값 없이 서버를 띄우면 누구나 부를 수 있어서 시작하지 않는다. "
            'python -c "import secrets; print(secrets.token_urlsafe(32))"로 만들어 넣는다'
        )
    if len(value) < MIN_SECRET_LENGTH:
        # 값 자체는 오류 문구에 넣지 않는다
        raise ValueError(f"{name}이 너무 짧다 ({MIN_SECRET_LENGTH}자 이상)")
    return value


def _read_supabase_url(name: str) -> HttpUrl:
    # 실수로 키를 이 칸에 넣었을 때 로그에 남지 않게, 오류 문구에 값을 넣지 않는다
    value = _read_optional(name)
    hint = "https://....supabase.co처럼 주소의 앞부분만 넣는다"
    if value is None:
        raise ValueError(f"{name}이 비어 있다. Supabase 프로젝트 주소를 {hint}")
    try:
        url = HttpUrl(value)
    except ValidationError:
        raise ValueError(f"{name}이 주소 형식이 아니다. {hint}") from None
    problems = []
    if url.scheme != "https":
        problems.append("https가 아니다")
    if url.username or url.password:
        problems.append("사용자 이름이나 비밀번호가 들어 있다")
    if url.path not in (None, "", "/") or url.query or url.fragment:
        problems.append("경로나 ?, # 뒷부분이 붙어 있다")
    if (url.host or "").endswith("."):
        # 끝에 점이 붙으면 서버는 뜨지만 정상 사진 주소가 모두 거절된다
        problems.append("호스트 끝에 점(.)이 붙어 있다")
    if problems:
        raise ValueError(f"{name}이 잘못됐다: {', '.join(problems)}. {hint}")
    return url


@dataclass(frozen=True)
class Settings:
    # Next.js 서버가 요청 헤더에 붙이는 비밀 값. /health를 뺀 주소는 이 값이 맞아야 응답한다
    ai_server_secret: str
    # 사진 임시 주소(image_url)를 이 Supabase 프로젝트의 것만 받는다
    supabase_url: HttpUrl
    # true면 인식 없이 예시 결과를 돌려준다 (설계 문서 8-4). Layer 1은 이 모드만 있다
    mock_mode: bool
    llm_api_key: str | None
    vlm_api_key: str | None

    def __repr__(self) -> str:
        # 실수로 설정을 로그에 찍어도 비밀 값이 나가지 않게 한다
        return f"Settings(supabase_url={str(self.supabase_url)!r}, mock_mode={self.mock_mode}, ...)"


@lru_cache
def get_settings() -> Settings:
    return Settings(
        ai_server_secret=_read_secret("AI_SERVER_SECRET"),
        supabase_url=_read_supabase_url("SUPABASE_URL"),
        mock_mode=_read_bool("MOCK_MODE", default=True),
        llm_api_key=_read_optional("LLM_API_KEY"),
        vlm_api_key=_read_optional("VLM_API_KEY"),
    )
