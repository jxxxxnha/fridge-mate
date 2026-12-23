"""환경 변수에서 설정을 읽는다.

이름은 ai-server/.env.example을 따른다. 비밀 값은 로그나 응답, 오류 문구에 내보내지 않는다.
꼭 있어야 하는 값이 없거나 형식이 틀리면 서버가 시작하지 않는다.
"""

import os
import re
from dataclasses import dataclass
from functools import lru_cache

from pydantic import HttpUrl, ValidationError

_TRUE_VALUES = {"1", "true", "yes", "on"}
_FALSE_VALUES = {"0", "false", "no", "off"}

# secrets.token_urlsafe(32)로 만들면 43자다. 짧은 값은 맞혀 볼 수 있어서 막는다
MIN_SECRET_LENGTH = 32

# Supabase가 프로젝트마다 주는 주소. 사용자 지정 도메인을 쓰게 되면 여기와 설계 문서 6-4를 같이 고친다
_SUPABASE_HOST = re.compile(r"[a-z0-9]+\.supabase\.co")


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
    if not _SUPABASE_HOST.fullmatch(url.host or "") or url.port != 443:
        # 이 값이 사진 주소를 받을 곳을 정한다. Layer 2에서는 사진을 받아 올 곳이기도 하다.
        # 다른 호스트나 포트(끝에 점이 붙은 경우 포함)를 넣으면 정상 사진이 모두 거절되거나 엉뚱한 곳을 믿게 된다
        problems.append("Supabase 프로젝트 주소(<프로젝트 ID>.supabase.co, 기본 포트)가 아니다")
    if problems:
        raise ValueError(f"{name}이 잘못됐다: {', '.join(problems)}. {hint}")
    return url


@dataclass(frozen=True)
class Settings:
    # Next.js 서버가 요청 헤더에 붙이는 비밀 값. /health와 API 문서를 뺀 주소는 이 값이 맞아야 응답한다
    ai_server_secret: str
    # 사진 임시 주소(image_url)를 이 Supabase 프로젝트의 것만 받는다
    supabase_url: HttpUrl
    # true면 인식 없이 예시 결과를 돌려준다 (설계 문서 8-4)
    mock_mode: bool
    # 영수증 LLM 키. 가짜 응답 모드가 아니면 꼭 있어야 한다
    llm_api_key: str | None
    # 식재료 사진 VLM 키. 마찬가지로 가짜 응답 모드가 아니면 꼭 있어야 한다
    vlm_api_key: str | None

    def __repr__(self) -> str:
        # 실수로 설정을 로그에 찍어도 환경 변수 값이 나가지 않게 한다. 참·거짓 값만 보인다
        return f"Settings(mock_mode={self.mock_mode}, 나머지 값은 숨김)"


@lru_cache
def get_settings() -> Settings:
    mock_mode = _read_bool("MOCK_MODE", default=True)
    llm_api_key, vlm_api_key = _read_optional("LLM_API_KEY"), _read_optional("VLM_API_KEY")
    for name, value in (("LLM_API_KEY", llm_api_key), ("VLM_API_KEY", vlm_api_key)):
        if not mock_mode and value is None:
            # 키 없이 뜨면 영수증이나 사진을 올릴 때마다 실패한다. 서버가 뜰 때 알게 한다
            raise ValueError(f"{name}가 비어 있다. 가짜 응답 모드(MOCK_MODE=true)가 아니면 꼭 있어야 한다")
    return Settings(
        ai_server_secret=_read_secret("AI_SERVER_SECRET"),
        supabase_url=_read_supabase_url("SUPABASE_URL"),
        mock_mode=mock_mode,
        llm_api_key=llm_api_key,
        vlm_api_key=vlm_api_key,
    )
