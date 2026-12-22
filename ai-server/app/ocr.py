"""영수증 글자 읽기 (AI-7, #125).

영수증 사진(바이트)을 받아 PaddleOCR로 글자를 읽고, 영수증의 한 줄씩 묶은 글자 목록을 돌려준다.
이 목록을 개인정보 가리기(#78, app/privacy.py)를 거쳐 LLM에 보낸다 (AI-9, AI-10에서 연결한다).

설정은 #79에서 잰 값으로 골랐다 (ai-server/experiments/paddleocr/README.md, 설계 문서 10장).

- 글자 찾기는 가벼운 mobile 모델, 글자 읽기는 한국어 모델. server 모델은 메모리가 너무 커서 쓰지 않는다.
- paddlepaddle 3.3.1은 oneDNN(CPU 가속)을 켜면 PP-OCRv5에서 오류가 나서 끈다.
- 긴 변이 MAX_LONG_SIDE보다 큰 사진은 줄여서 읽는다. 휴대폰 원본을 그대로 읽으면 한 장에 4.7 GB까지 오른다.
- 한 번에 한 장씩만 읽는다. 두 장을 같이 읽으면 최고 메모리가 더해진다.

PaddleOCR은 무거워서 처음 쓸 때 불러온다. 가짜 응답 모드에서는 불러오지 않는다 (main.py).
모델 파일은 Docker 이미지를 만들 때 받아 둔다 (Dockerfile). 켤 때마다 받으면 첫 요청이 느려진다.

직접 돌려 보기 (Docker 안): python -m app.ocr /data/영수증.jpeg
"""

from __future__ import annotations

import asyncio
import math
import os
import statistics
import threading
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from typing import Any

# 글자 찾기(det)·읽기(rec) 모델. 바꾸면 AGENTS.md와 설계 문서 10장도 같이 고친다
DET_MODEL = "PP-OCRv5_mobile_det"
REC_MODEL = "korean_PP-OCRv5_mobile_rec"

# 이보다 긴 변은 줄여서 읽는다 (px). #100의 영수증 임시 값(긴 변 2400px)과 같게 둔다.
# 화면에서 이미 줄여 올리지만, 서버에서 한 번 더 막아야 최고 메모리(약 1.6 GB)가 정해진다
MAX_LONG_SIDE = 2400

# 이보다 픽셀이 많은 사진은 풀기 전에 거절한다. 5MB 안에 든 PNG도 풀면 수 GB가 될 수 있다.
# 4800만 화소 휴대폰 사진(8000×6000)까지 받는다
MAX_PIXELS = 50_000_000
# OpenCV가 사진을 풀 때 이 값을 본다. cv2를 불러오기 전에 넣어야 한다
os.environ.setdefault("OPENCV_IO_MAX_IMAGE_PIXELS", str(MAX_PIXELS))

# 같은 줄로 묶을 때, 글자 상자 높이(중앙값)의 몇 배까지 세로로 떨어져도 같은 줄로 보나
_SAME_LINE_RATIO = 0.5

# 한 번에 한 장씩만 읽는다. 다른 요청은 이 줄에서 기다린다 (시간 제한은 AI-12에서 정한다)
_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="ocr")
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
    서로 CPU를 기다리느라 크게 느려진다 (CPU 2개 한도에 기본 8스레드: 한 장 46초, 2스레드: 10초).
    그래서 cgroup의 CPU 한도(cpu.max)를 먼저 본다.
    """
    count = len(os.sched_getaffinity(0)) if hasattr(os, "sched_getaffinity") else (os.cpu_count() or 1)
    try:
        with open("/sys/fs/cgroup/cpu.max") as f:
            quota, period = f.read().split()[:2]
        if quota != "max":
            count = min(count, max(1, math.ceil(int(quota) / int(period))))
    except (OSError, ValueError):
        pass
    return max(1, count)


def _build_engine() -> Any:
    from paddleocr import PaddleOCR

    return PaddleOCR(
        # 기본값(8)을 쓰지 않고 쓸 수 있는 CPU 수에 맞춘다
        cpu_threads=_cpu_count(),
        text_detection_model_name=DET_MODEL,
        text_recognition_model_name=REC_MODEL,
        # 영수증은 똑바로 찍는다고 보고 문서 방향 돌리기·휘어짐 펴기·줄 방향 판단은 끈다.
        # 켜면 모델이 3개 더 올라가 메모리가 늘어난다 (#79)
        use_doc_orientation_classify=False,
        use_doc_unwarping=False,
        use_textline_orientation=False,
        # paddlepaddle 3.3.1 + oneDNN은 "ConvertPirAttribute2RuntimeAttribute not support" 오류가 난다
        enable_mkldnn=False,
    )


def load() -> None:
    """PaddleOCR 모델을 불러 둔다. 여러 번 불러도 한 번만 불러온다 (3~5초)."""
    global _engine
    with _engine_lock:
        if _engine is None:
            _engine = _build_engine()


def _decode(image: bytes) -> Any:
    import cv2
    import numpy as np

    if not image:
        raise OcrError("사진이 비어 있다")
    # 사진이 MAX_PIXELS를 넘거나 사진 형식이 아니면 None이 돌아온다
    img = cv2.imdecode(np.frombuffer(image, dtype=np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        raise OcrError("사진을 열지 못했다 (형식이 아니거나 너무 크다)")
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
    """사진을 읽어 글자 상자 목록을 돌려준다. 오래 걸리니(한 장 수 초) read_receipt_lines를 쓴다."""
    load()
    img = _shrink(_decode(image))
    try:
        results = _engine.predict(img)
    except Exception as error:
        # Paddle 예외 문구에는 내부 경로가 들어갈 수 있어서 종류만 남긴다
        raise OcrError(f"글자를 읽다가 오류가 났다 ({type(error).__name__})") from None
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


async def read_receipt_lines(image: bytes) -> list[str]:
    """영수증 사진을 읽어 줄 단위 글자 목록을 돌려준다. 못 읽으면 OcrError를 낸다.

    글자가 하나도 없으면 빈 목록이다. 개인정보는 가리지 않은 그대로다 (가리기는 app/privacy.py).
    """
    loop = asyncio.get_running_loop()
    boxes = await loop.run_in_executor(_executor, read_boxes_sync, image)
    return group_lines(boxes)


if __name__ == "__main__":
    # 영수증 글자를 확인하는 용도다. 실제 영수증 결과에는 개인정보가 있으니 파일로 남기거나 공유하지 않는다
    import sys
    import time

    if len(sys.argv) != 2:
        raise SystemExit("사용법: python -m app.ocr <사진 경로>")
    started = time.monotonic()
    load()
    loaded = time.monotonic()
    with open(sys.argv[1], "rb") as f:
        lines = group_lines(read_boxes_sync(f.read()))
    done = time.monotonic()
    print("\n".join(lines))
    print(f"\n[{len(lines)}줄] 모델 불러오기 {loaded - started:.1f}초, 읽기 {done - loaded:.1f}초", file=sys.stderr)
