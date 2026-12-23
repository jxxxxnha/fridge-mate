"""영수증 글자 읽기 (AI-7, #125).

영수증 사진(바이트)을 받아 PaddleOCR로 글자를 읽고, 영수증의 한 줄씩 묶은 글자 목록을 돌려준다.
이 목록은 가리기 전 글자다. LLM에 보낼 글자는 app/receipt_text.py의 read_masked_receipt로 받는다 (AI-9, #127).

설정은 #79에서 잰 값으로 골랐다 (ai-server/experiments/paddleocr/README.md, 설계 문서 10장).

- 모델 이름과 PaddleOCR 설정은 app/ocr_models.py에 있다 (mobile 글자 찾기, 한국어 글자 읽기, oneDNN 켬).
- 긴 변이 MAX_LONG_SIDE보다 큰 사진은 줄여서 읽는다. 휴대폰 원본을 그대로 읽으면 한 장에 4.7 GB까지 오른다.
- 한 번에 한 장씩만 읽는다. 두 장을 같이 읽으면 최고 메모리가 더해진다.
- 서버와 다른 프로세스에서 읽는다 (AI-12, #130). Paddle이 도는 동안 파이썬 전체가 묶여서(GIL), 같은 프로세스에서
  읽으면 다른 요청과 시간 제한이 몇 초씩 늦어진다. 너무 오래 걸리는 읽기를 끊을 수도 없다.

PaddleOCR은 무거워서 처음 쓸 때 불러온다. 가짜 응답 모드에서는 불러오지 않는다 (main.py).
모델 파일은 Docker 이미지를 만들 때 받아 둔다 (Dockerfile, ocr_models.py). 켤 때마다 받으면 첫 요청이 느려진다.

직접 돌려 보기 (Docker 안): python -m app.ocr /data/영수증.jpeg
"""

from __future__ import annotations

import asyncio
import logging
import math
import multiprocessing
import os
import statistics
import threading
import time
from collections.abc import Callable
from concurrent.futures import Executor, Future, ProcessPoolExecutor
from concurrent.futures.process import BrokenProcessPool
from dataclasses import dataclass
from typing import Any

from app import ocr_models

# 이보다 긴 변은 줄여서 읽는다 (px). #100의 영수증 임시 값(긴 변 2400px)과 같게 둔다.
# 화면에서 이미 줄여 올리지만, 서버에서 한 번 더 막아야 최고 메모리(약 1.5 GB)가 정해진다
MAX_LONG_SIDE = 2400

# 이보다 픽셀이 많은 사진은 풀기 전에 거절한다. 5MB 안에 든 PNG도 풀면 수 GB가 될 수 있다.
# 4800만 화소 휴대폰 사진(8000×6000)까지 받는다
MAX_PIXELS = 50_000_000
# OpenCV는 cv2를 처음 불러올 때 이 값을 읽는다. 다른 파일이 cv2를 먼저 불러오면 여기서 넣은 값은 먹지 않아서,
# Dockerfile에도 같은 값을 환경 변수로 넣어 둔다
os.environ.setdefault("OPENCV_IO_MAX_IMAGE_PIXELS", str(MAX_PIXELS))

# uvicorn이 화면에 찍어 주는 로거. 영수증 글자나 사진 정보는 남기지 않는다
_log = logging.getLogger("uvicorn.error")

# 같은 줄로 묶을 때, 글자 상자 높이(중앙값)의 몇 배까지 세로로 떨어져도 같은 줄로 보나
_SAME_LINE_RATIO = 0.5

# 한 번에 한 장씩만 읽는다. 다른 요청은 이 줄에서 기다리고, 기다리다 시간이 지나면 읽지 않고 줄에서 빠진다
_turn = asyncio.Lock()
# 글자를 읽는 프로세스 (하나). 서버 프로세스에서만 쓴다
_worker: Executor | None = None

# PaddleOCR. 글자를 읽는 프로세스에서만 불러온다
_engine: Any = None
_engine_lock = threading.Lock()


class OcrError(Exception):
    """사진을 읽지 못했다. 메시지에는 사진 내용이나 주소를 넣지 않는다."""


@dataclass(frozen=True)
class OcrBox:
    """PaddleOCR이 찾은 글자 상자 하나. 영수증 한 줄에 여러 개가 나올 수 있다."""

    text: str
    score: float
    # 상자 꼭짓점 4개 [(x, y), ...]. 줄인 사진 기준 좌표다
    box: tuple[tuple[int, int], ...]


def _cpu_count() -> int:
    """이 컨테이너가 쓸 수 있는 CPU 수.

    os.cpu_count()는 컨테이너 한도가 아니라 컴퓨터 전체 CPU 수를 돌려준다. Paddle 스레드가 한도보다 많으면
    서로 CPU를 기다리느라 크게 느려진다 (#128 전, CPU 2개 한도에 기본 8스레드: 한 장 46초, 2스레드: 10초).
    그래서 cgroup의 CPU 한도를 먼저 본다. 새 방식(v2)은 cpu.max, 옛 방식(v1)은 cpu.cfs_quota_us·cpu.cfs_period_us다.
    """
    # sched_getaffinity는 Linux에만 있다 (Windows에서 시험을 돌릴 때는 없다)
    affinity = getattr(os, "sched_getaffinity", None)
    count = len(affinity(0)) if affinity else (os.cpu_count() or 1)
    limit = _cgroup_cpu_limit()
    if limit is not None:
        count = min(count, limit)
    return max(1, count)


def _read_text(path: str) -> str | None:
    try:
        with open(path) as f:
            return f.read()
    except OSError:
        return None


def _cgroup_cpu_limit() -> int | None:
    """cgroup의 CPU 한도를 올림한 개수. 한도가 없거나 읽지 못하면 None."""
    try:
        v2 = _read_text("/sys/fs/cgroup/cpu.max")
        if v2 is not None:
            quota, period = v2.split()[:2]
            if quota == "max":
                return None
            return max(1, math.ceil(int(quota) / int(period)))
        quota_v1 = _read_text("/sys/fs/cgroup/cpu/cpu.cfs_quota_us")
        period_v1 = _read_text("/sys/fs/cgroup/cpu/cpu.cfs_period_us")
        if quota_v1 is None or period_v1 is None or int(quota_v1) <= 0:
            # v1은 한도가 없으면 -1이다
            return None
        return max(1, math.ceil(int(quota_v1) / int(period_v1)))
    except (ValueError, ZeroDivisionError):
        return None


def _load_engine() -> tuple[int, float]:
    """이 프로세스에 PaddleOCR 모델을 불러 둔다. 여러 번 불러도 한 번만 불러온다 (2~5초).

    (스레드 수, 걸린 시간)을 돌려준다. 글자를 읽는 프로세스에는 로그 설정이 없어서 서버 쪽에서 남긴다.
    """
    global _engine
    # 기본값(8)을 쓰지 않고 쓸 수 있는 CPU 수에 맞춘다
    threads = _cpu_count()
    started = time.monotonic()
    with _engine_lock:
        if _engine is None:
            _engine = ocr_models.build(cpu_threads=threads)
    return threads, time.monotonic() - started


def _log_loaded(loading: Future[tuple[int, float]]) -> None:
    if loading.cancelled():
        return
    error = loading.exception()
    if isinstance(error, BrokenProcessPool):
        # 불러오는 중에 프로세스가 꺼졌다. 모델 문제가 아니고, 끈 쪽이나 다음 읽기가 로그를 남긴다
        return
    if error is not None:
        _log.warning("PaddleOCR을 불러오지 못했다 (%s)", type(error).__name__)
        return
    # 스레드 수는 Railway(BETA-3)에서 CPU 한도를 제대로 읽었는지 확인하려고 남긴다
    _log.info("PaddleOCR 불러옴: 스레드 %d개, %.1f초", *loading.result())


def _start_worker() -> Executor:
    """글자를 읽는 프로세스를 띄우고 모델을 불러오게 한다. 모델이 준비될 때까지 기다리지는 않는다."""
    # fork는 서버의 스레드가 잡고 있던 잠금까지 복사해 멈출 수 있어서 새로 띄운다(spawn)
    worker = ProcessPoolExecutor(max_workers=1, mp_context=multiprocessing.get_context("spawn"))
    worker.submit(_load_engine).add_done_callback(_log_loaded)
    return worker


def _get_worker() -> Executor:
    global _worker
    if _worker is None:
        _worker = _start_worker()
    return _worker


def _restart_worker() -> None:
    """글자를 읽는 프로세스를 끄고 새로 띄운다. 다음 영수증이 끝나지 않는 읽기를 기다리지 않게 한다."""
    global _worker
    old, _worker = _worker, None
    # 이 서버가 띄우는 프로세스는 글자를 읽는 것 하나뿐이다
    for process in multiprocessing.active_children():
        process.kill()
    if old is not None:
        old.shutdown(wait=False, cancel_futures=True)
    _get_worker()


def load() -> None:
    """글자를 읽는 프로세스를 띄우고 모델이 준비될 때까지 기다린다. 서버가 뜰 때 부른다 (main.py)."""
    _get_worker().submit(_load_engine).result()


def _submit(function: Callable[..., Any], *args: Any) -> Future[Any]:
    try:
        return _get_worker().submit(function, *args)
    except BrokenProcessPool:
        # 쉬는 동안 꺼졌다 (메모리가 모자란 경우 등). 이 사진 탓이 아니니 새로 띄워서 읽는다
        _log.warning("글자 읽기 프로세스가 꺼져 있어 새로 띄운다")
    _restart_worker()
    return _get_worker().submit(function, *args)


async def _run_in_worker(function: Callable[..., Any], *args: Any, queue_timeout: float | None = None) -> Any:
    """글자를 읽는 프로세스에서 한 번에 하나씩 돌린다.

    queue_timeout초 안에 차례가 오지 않으면 돌리지 않고 OcrError를 낸다 (None이면 계속 기다린다).
    돌리던 중에 기다리는 쪽이 시간이 지나 떠나면(취소) 프로세스를 끈다. 줄에서 기다리던 중이면 줄에서만 빠진다.
    """
    started = time.monotonic()
    my_turn = False
    try:
        async with asyncio.timeout(queue_timeout):
            my_turn = await _turn.acquire()
    except TimeoutError:
        pass
    if not my_turn:
        raise OcrError("앞 영수증을 읽느라 차례가 오지 않았다")
    began = time.monotonic()
    crashed = False
    try:
        result = await asyncio.wrap_future(_submit(function, *args))
        # 서버가 느린지 줄이 긴지 가릴 수 있게 나눠 남긴다
        _log.info("글자 읽기: 줄에서 기다림 %.1f초, 읽기 %.1f초", began - started, time.monotonic() - began)
        return result
    except asyncio.CancelledError:
        _log.warning("글자 읽기를 끊고 프로세스를 새로 띄운다")
        _restart_worker()
        raise
    except BrokenProcessPool:
        # 읽다가 꺼졌다. 이 사진 탓일 수 있어서 다시 읽지 않는다
        crashed = True
        _restart_worker()
    finally:
        _turn.release()
    if crashed:
        raise OcrError("글자를 읽는 프로세스가 꺼졌다")


def _decode(image: bytes) -> Any:
    import cv2
    import numpy as np

    if not image:
        raise OcrError("사진이 비어 있다")
    # 사진 형식이 아니면 None이 돌아오고, MAX_PIXELS를 넘으면 풀기 전에 cv2.error가 난다.
    # OcrError는 except 블록 밖에서 낸다. 안에서 내면 원래 예외가 __context__에 남는다
    img = None
    too_large = False
    try:
        img = cv2.imdecode(np.frombuffer(image, dtype=np.uint8), cv2.IMREAD_COLOR)
    except cv2.error:
        too_large = True
    if too_large:
        raise OcrError("사진이 너무 크다")
    if img is None:
        raise OcrError("사진을 열지 못했다")
    return img


def _shrink(img: Any, max_long_side: int = MAX_LONG_SIDE) -> Any:
    """긴 변이 max_long_side보다 크면 비율을 지켜 줄인다."""
    import cv2

    height, width = img.shape[:2]
    long_side = max(height, width)
    if long_side <= max_long_side:
        return img
    scale = max_long_side / long_side
    size = (max(1, round(width * scale)), max(1, round(height * scale)))
    return cv2.resize(img, size, interpolation=cv2.INTER_AREA)


def _boxes_from_results(results: Any) -> list[OcrBox]:
    boxes: list[OcrBox] = []
    for res in results:
        for text, score, poly in zip(res["rec_texts"], res["rec_scores"], res["rec_polys"]):
            if not text.strip():
                continue
            boxes.append(
                OcrBox(
                    text=text,
                    score=round(float(score), 4),
                    box=tuple((int(x), int(y)) for x, y in poly),
                )
            )
    return boxes


def read_boxes_sync(image: bytes) -> list[OcrBox]:
    """사진을 읽어 글자 상자 목록을 돌려준다. 오래 걸리니(한 장 수 초) read_receipt_lines를 쓴다.

    Paddle 예외 문구에는 내부 경로가 들어갈 수 있어서 종류만 남긴다. OcrError는 except 블록 밖에서 낸다.
    안에서 내면 원래 예외가 __context__에 남고, 그 기록이 사진 바이트를 계속 붙잡는다.
    """
    problem: str | None = None
    try:
        _load_engine()
    except Exception as error:
        problem = f"글자 읽기 모델을 불러오지 못했다 ({type(error).__name__})"
    if problem is not None:
        raise OcrError(problem)

    img = _shrink(_decode(image))
    results: Any = None
    try:
        results = _engine.predict(img)
    except Exception as error:
        problem = f"글자를 읽다가 오류가 났다 ({type(error).__name__})"
    if problem is not None:
        raise OcrError(problem)
    return _boxes_from_results(results)


def group_lines(boxes: list[OcrBox]) -> list[str]:
    """글자 상자를 영수증의 줄로 묶는다. 줄 안에서는 왼쪽부터 빈칸 두 개로 잇는다.

    PaddleOCR은 품목 이름, 수량, 가격을 따로 찾아서 상자 하나가 영수증 한 줄이 아니다.
    세로 가운데가 상자 높이의 절반 안에 있으면 같은 줄로 본다. 사진이 많이 기울면 줄이 나뉠 수 있다.
    """
    if not boxes:
        return []
    items = []
    for b in boxes:
        ys = [y for _, y in b.box]
        xs = [x for x, _ in b.box]
        items.append(((min(ys) + max(ys)) / 2, max(ys) - min(ys), min(xs), b.text))
    height = statistics.median(item[1] for item in items) or 1
    items.sort()
    rows: list[list[tuple[float, str]]] = []
    row: list[tuple[float, str]] = []
    row_y = 0.0
    for y_center, _, x, text in items:
        if row and abs(y_center - row_y) > height * _SAME_LINE_RATIO:
            rows.append(row)
            row = []
        if not row:
            row_y = y_center
        row.append((x, text))
    rows.append(row)
    return ["  ".join(text for _, text in sorted(r)) for r in rows]


async def read_receipt_lines(image: bytes, *, queue_timeout: float | None = None) -> list[str]:
    """영수증 사진을 읽어 줄 단위 글자 목록을 돌려준다. 못 읽거나 queue_timeout초 안에 차례가 안 오면 OcrError를 낸다.

    글자가 하나도 없으면 빈 목록이다. 개인정보는 가리지 않은 그대로다 (가리기는 app/privacy.py).
    """
    boxes = await _run_in_worker(read_boxes_sync, image, queue_timeout=queue_timeout)
    return group_lines(boxes)


if __name__ == "__main__":
    # 영수증 글자를 확인하는 용도다. 실제 영수증 결과에는 개인정보가 있으니 파일로 남기거나 공유하지 않는다
    import sys
    import time

    if len(sys.argv) != 2:
        raise SystemExit("사용법: python -m app.ocr <사진 경로>")
    started = time.monotonic()
    _load_engine()  # 서버와 달리 이 프로세스에서 바로 읽는다
    loaded = time.monotonic()
    with open(sys.argv[1], "rb") as f:
        lines = group_lines(read_boxes_sync(f.read()))
    done = time.monotonic()
    print("\n".join(lines))
    print(f"\n[{len(lines)}줄] 모델 불러오기 {loaded - started:.1f}초, 읽기 {done - loaded:.1f}초", file=sys.stderr)
