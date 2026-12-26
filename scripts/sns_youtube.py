"""SNS 후보 수집과 영상 점검이 같이 쓰는 YouTube 요청, 파일 저장, CSV 읽기·쓰기 (#295)."""

import csv
import http.client
import io
import json
import os
import re
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

from download_food_data import load_local_env, save_atomic


KEY_NAME = "YOUTUBE_API_KEY"
API = "https://www.googleapis.com/youtube/v3/"
KST = timezone(timedelta(hours=9), "KST")
OUTPUT = Path(__file__).resolve().parent / "output"  # .gitignore에 있어 커밋되지 않는다
BATCH = 50  # search.list와 videos.list가 한 번에 주는 최대 개수
RETRY_WAITS = (2, 5, 15)
VIDEO_ID = re.compile(r"[A-Za-z0-9_-]{11}")
WATCH_URL = "https://www.youtube.com/watch?v="
ORDERS = {"viewCount": "조회수순", "date": "최신순"}

DAILY_LIMIT = {"quotaExceeded", "dailyLimitExceeded"}
RATE_LIMIT = {"rateLimitExceeded", "userRateLimitExceeded", "RESOURCE_EXHAUSTED", "RATE_LIMIT_EXCEEDED"}


class ApiError(Exception):
    """요청이 실패했다. 영상이 없다는 뜻이 아니다. 글에는 키도, 응답 원문도 넣지 않는다."""


class LimitError(ApiError):
    """API 한도를 넘었다. 한도가 풀린 뒤 같은 명령을 다시 돌린다."""


class KeyProblem(ApiError):
    """키가 없거나 거절됐다. 고치기 전에는 다시 돌려도 같다."""


class PageTokenError(ApiError):
    """저장해 둔 다음 쪽 표시가 더는 통하지 않는다."""


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """다른 주소로 넘어가면 키가 든 헤더가 같이 가므로 따라가지 않는다."""

    def redirect_request(self, *args, **kwargs):
        return None


def read_key():
    load_local_env()
    key = os.environ.get(KEY_NAME, "").strip()
    if not key:
        raise KeyProblem(f"{KEY_NAME}가 없습니다. scripts/.env.example을 보고 scripts/.env에 넣으세요")
    if not re.fullmatch(r"[A-Za-z0-9_-]+", key):
        # 이상한 글자가 든 키를 헤더에 넣으면 파이썬 오류 글에 키가 그대로 나온다.
        raise KeyProblem(f"{KEY_NAME}에 쓸 수 없는 글자가 있습니다. 값을 다시 복사하세요")
    return key


def error_reasons(error):
    """오류 응답에서 이유 이름만 꺼낸다. 설명 글은 무엇이 들었는지 몰라 쓰지 않는다."""
    try:
        body = json.loads(error.read())["error"]
        names = [body.get("status"), *(item.get("reason") for item in body.get("errors", [])),
                 *(item.get("reason") for item in body.get("details", []))]
    except (OSError, http.client.HTTPException, ValueError, KeyError, TypeError, AttributeError):
        return set()
    return {name for name in names if isinstance(name, str) and re.fullmatch(r"[A-Za-z_]{1,50}", name)}


class YouTube:
    """키를 주소가 아닌 헤더로 보낸다. 주소는 프록시나 오류 기록에 남기 쉽다."""

    def __init__(self, key, open_url=None, sleep=time.sleep):
        self._key = key
        self._open = open_url or urllib.request.build_opener(NoRedirect).open
        self._sleep = sleep
        self.calls = {"search": 0, "videos": 0}

    def _once(self, endpoint, params):
        """(응답, None)이나 (None, 다시 해 볼 오류)를 돌려준다. 다시 해도 소용없으면 바로 멈춘다."""
        request = urllib.request.Request(
            API + endpoint + "?" + urllib.parse.urlencode(params), headers={"X-Goog-Api-Key": self._key})
        self.calls[endpoint] += 1
        try:
            with self._open(request, timeout=30) as response:
                payload = json.loads(response.read())
        except urllib.error.HTTPError as error:
            reasons = error_reasons(error)
            label = f"HTTP {error.code} {', '.join(sorted(reasons))}".strip()
            if reasons & DAILY_LIMIT:
                raise LimitError(f"하루 한도를 넘었습니다 ({label}). 태평양 시간 자정, "
                                 "한국 시간 오후 4~5시에 다시 채워집니다") from None
            if error.code == 429 or reasons & RATE_LIMIT:
                return None, LimitError(f"요청 한도를 넘었습니다 ({label}). 몇 분 뒤에도 같으면 하루 한도이니 "
                                        "한국 시간 오후 5시가 지난 뒤 다시 돌리세요")
            if error.code >= 500 or error.code == 408:
                return None, ApiError(f"유튜브 서버 오류입니다 ({label})")
            if error.code == 403 and not reasons:
                return None, ApiError(f"거절된 이유를 읽지 못했습니다 ({label})")  # 한도인지 키인지 알 수 없다
            if "invalidPageToken" in reasons:
                raise PageTokenError(f"다음 쪽 표시가 만료됐습니다 ({label})") from None
            if error.code in (401, 403) or reasons & {"keyInvalid", "API_KEY_INVALID"}:
                raise KeyProblem(f"키가 거절됐습니다 ({label}). 키 값, API 사용 설정, 키 제한을 확인하세요") from None
            raise ApiError(f"요청이 거절됐습니다 ({label})") from None
        except (OSError, http.client.HTTPException) as error:
            return None, ApiError(f"연결하지 못했습니다 ({type(error).__name__})")
        except ValueError:
            return None, ApiError("응답을 읽지 못했습니다")
        # 모양이 다른 응답을 '영상 없음'으로 읽으면 멀쩡한 링크를 삭제된 것으로 잘못 본다.
        kind = {"search": "youtube#searchListResponse", "videos": "youtube#videoListResponse"}[endpoint]
        if (not isinstance(payload, dict) or payload.get("kind") != kind or not isinstance(payload.get("items"), list)
                or not all(isinstance(item, dict) for item in payload["items"])):
            return None, ApiError("응답 모양이 다릅니다")
        return payload, None

    def get(self, endpoint, **params):
        for wait in (*RETRY_WAITS, None):
            payload, error = self._once(endpoint, params)
            if error is None:
                return payload
            if wait is None:
                raise error
            self._sleep(wait)

    def videos(self, ids, part):
        """{영상 ID: 정보}. 여기 없는 영상은 비공개이거나 삭제된 것이다.

        빠진 영상만 한 번 더 물어본다. 두 번 다 정상 응답인데 없을 때만 빠진 채로 돌려준다.
        """
        found = {}
        for _ in range(2):
            waiting = [video_id for video_id in ids if video_id not in found]
            if waiting:
                payload = self.get("videos", part=part, id=",".join(waiting), maxResults=BATCH)
                found |= {item["id"]: item for item in payload["items"] if item.get("id") in waiting}
        return found


def now_kst():
    return datetime.now(KST).replace(microsecond=0)


def batches(values, size=BATCH):
    return [values[start:start + size] for start in range(0, len(values), size)]


def save_json(path, value):
    save_atomic(path, (json.dumps(value, ensure_ascii=False, indent=1) + "\n").encode("utf-8"))


def load_json(path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except ValueError:
        raise ValueError(f"파일이 깨졌습니다: {path}") from None


RISKY = ("=", "+", "-", "@", "\t", "\r")


def write_csv(path, columns, rows):
    """엑셀에서 바로 열리는 CSV. 영상 제목이 수식으로 실행되지 않게 앞에 '를 붙인다."""
    buffer = io.StringIO(newline="")
    writer = csv.writer(buffer)
    writer.writerow(columns)
    for row in rows:
        values = ["" if row.get(column) is None else str(row[column]) for column in columns]
        writer.writerow(["'" + value if value.startswith(RISKY) else value for value in values])
    try:
        save_atomic(path, buffer.getvalue().encode("utf-8-sig"))
    except PermissionError:
        raise ValueError(f"파일을 쓰지 못했습니다. 엑셀에서 열려 있으면 닫고 다시 돌리세요: {path}") from None


def read_csv(path, required=()):
    """dict 목록을 돌려준다. 빈 칸은 None이다."""
    try:
        text = path.read_bytes().decode("utf-8-sig")
    except UnicodeDecodeError:
        raise ValueError(f"UTF-8이 아닙니다. 엑셀에서 'CSV UTF-8(쉼표로 분리)'로 저장하세요: {path}") from None
    reader = csv.DictReader(io.StringIO(text, newline=""))
    missing = [name for name in required if name not in (reader.fieldnames or [])]
    if missing:
        raise ValueError(f"{path.name}에 열이 없습니다: {', '.join(missing)}")
    rows = []
    for row in reader:
        if None in row:
            raise ValueError(f"{path.name}의 {reader.line_num}번째 줄에 칸이 더 있습니다")
        values = {}
        for name, value in row.items():
            value = unicodedata.normalize("NFC", value or "").strip()
            values[name] = (value[1:] if value.startswith("'") and value[1:].startswith(RISKY) else value) or None
        if any(values.values()):
            rows.append(values)
    return rows


def id_from_url(url):
    """주소에서 영상 ID를 꺼낸다. ID만 적은 칸은 엑셀이 수식이나 숫자로 바꿀 수 있어 쓰지 않는다."""
    video_id = (url or "").removeprefix(WATCH_URL)
    if not VIDEO_ID.fullmatch(video_id):
        raise ValueError(f"영상 주소가 바뀌었거나 비어 있습니다: {url!r}")
    return video_id


def keep_answers(path, key, columns):
    """사람이 적은 칸을 key 열의 값마다 모은다. 파일이 없으면 비어 있다."""
    if not path.exists():
        return {}
    return {row[key]: {column: row[column] for column in columns}
            for row in read_csv(path, (key, *columns))}
