"""글자 읽기 프로세스를 다루는 시험 도구.

다른 프로세스에는 mock으로 바꾼 것이 넘어가지 않아서, 보통 시험은 스레드에서 돌린다.
진짜 프로세스를 띄우는 시험(test_timeouts.py)은 아래 fake_load, slow, nap, crash를 넘긴다.
"""

import asyncio
import os
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest import mock

from app import ocr


def use_thread_worker() -> None:
    """시험 파일의 setUpModule에서 부른다. 그 파일의 시험이 끝나면 되돌린다."""
    for name, value in {
        "_start_worker": lambda: ThreadPoolExecutor(max_workers=1),
        "_worker": None,
        "_turn": asyncio.Lock(),
    }.items():
        patcher = mock.patch.object(ocr, name, value)
        patcher.start()
        unittest.addModuleCleanup(patcher.stop)


def fake_load() -> tuple[int, float]:
    return 1, 0.0


def slow() -> None:
    time.sleep(60)


def nap() -> str:
    time.sleep(1)
    return "끝"


def crash() -> None:
    os._exit(1)
