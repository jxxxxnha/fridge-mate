"""요청을 받기 전에 하는 검사: 비밀 값 확인(AI-4)과 사진 주소 제한."""

import re
import secrets

from fastapi import Depends, FastAPI, HTTPException, status
from fastapi.exceptions import RequestValidationError
from fastapi.security import APIKeyHeader
from pydantic import HttpUrl

from app.config import get_settings

SECRET_HEADER = "X-AI-Server-Secret"
SECRET_SCHEME_NAME = "AiServerSecret"

# 비밀 값 없이 열어 두는 주소. API 문서(/docs, /redoc, /openapi.json)는 FastAPI가 따로 만들어서 여기에 없다
PUBLIC_PATHS = frozenset({"/health"})

# 사진 임시 주소(signed URL)의 경로는 항상 이렇게 시작한다
SIGNED_URL_PATH_PREFIX = "/storage/v1/object/sign/"

# 인코딩된 / \ . 은 서버마다 다르게 풀어서 경로 검사를 피해 갈 수 있다. 정상 임시 주소에는 나오지 않는다
_ENCODED_PATH_TRICKS = re.compile(r"%(2f|5c|2e)", re.IGNORECASE)

# /docs의 Authorize 버튼으로 값을 넣어 시험할 수 있다
_secret_header = APIKeyHeader(
    name=SECRET_HEADER,
    scheme_name=SECRET_SCHEME_NAME,
    auto_error=False,
    description="Next.js 서버만 아는 비밀 값 (AI_SERVER_SECRET)",
)


def verify_secret(value: str | None = Depends(_secret_header)) -> None:
    """헤더의 비밀 값이 없거나 틀리면 401. 값은 로그에 남기지 않는다."""
    expected = get_settings().ai_server_secret
    # 걸린 시간으로 값을 알아낼 수 없게 compare_digest로 비교한다. 한글 등이 섞여도 되게 bytes로 바꾼다
    if value is None or not secrets.compare_digest(value.encode("utf-8"), expected.encode("utf-8")):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="비밀 값이 없거나 틀렸다",
        )


def assert_all_routes_protected(app: FastAPI) -> None:
    """PUBLIC_PATHS를 뺀 모든 주소에 verify_secret이 붙어 있는지 서버가 뜰 때 확인한다.

    새 주소를 만들면서 비밀 값 확인을 빠뜨리면 서버가 시작하지 않는다.
    API 문서에 실린 주소로 확인하므로, 새 주소를 include_in_schema=False로 숨기지 않는다.
    """
    unprotected = []
    for path, operations in app.openapi().get("paths", {}).items():
        if path in PUBLIC_PATHS:
            continue
        for method, operation in operations.items():
            schemes = {name for requirement in operation.get("security", []) for name in requirement}
            if SECRET_SCHEME_NAME not in schemes:
                unprotected.append(f"{method.upper()} {path}")
    if unprotected:
        raise RuntimeError(
            "비밀 값 확인(verify_secret)이 없는 주소가 있다: "
            + ", ".join(unprotected)
            + ". 라우터의 dependencies에 Depends(verify_secret)를 넣는다"
        )


def check_image_url(image_url: HttpUrl) -> None:
    """우리 Supabase 프로젝트의 사진 임시 주소만 받는다. 아니면 422 (요청 양식 오류와 같은 형식).

    서버가 사진을 받아 가기 시작하면(Layer 2), 아무 주소나 받을 경우
    외부에서 AI 서버를 시켜 내부 주소를 부르게 할 수 있다(SSRF). 그래서 미리 막는다.

    Layer 2에서 사진을 받아 갈 때 지킬 것 (설계 문서 6-4):
    - 이 검사를 통과한 str(request.image_url)만 쓴다. 주소를 다시 조립하지 않는다.
    - 리다이렉트는 따라가지 않는다 (httpx라면 follow_redirects=False). 따라가면 이 검사가 소용없어진다.
    """
    allowed = get_settings().supabase_url
    path = image_url.path or ""
    problem = None
    if image_url.scheme != "https":
        problem = "https 주소만 받는다"
    elif image_url.username or image_url.password:
        problem = "주소에 사용자 이름이나 비밀번호를 넣을 수 없다"
    elif image_url.host != allowed.host or image_url.port != allowed.port:
        problem = "우리 Supabase 프로젝트의 주소만 받는다"
    elif _ENCODED_PATH_TRICKS.search(path):
        problem = "경로에 인코딩된 / \\ . (%2f, %5c, %2e)을 넣을 수 없다"
    elif not path.startswith(SIGNED_URL_PATH_PREFIX):
        # path는 ..이 이미 정리된 값이다
        problem = f"사진 임시 주소(signed URL)만 받는다. 경로가 {SIGNED_URL_PATH_PREFIX}로 시작해야 한다"
    if problem:
        # 임시 주소에는 접근 토큰이 들어 있어서 오류 응답에 주소를 다시 넣지 않는다
        raise RequestValidationError([{"type": "value_error", "loc": ("body", "image_url"), "msg": problem}])
