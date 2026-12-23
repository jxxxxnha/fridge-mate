"""영수증 글자 읽기(AI-7) 시험.

PaddleOCR 모델은 부르지 않는다. 진짜 모델로 읽는 확인은 Docker 안에서 python -m app.ocr로 한다.
글자는 모두 지어낸 값이다.
실행: ai-server 폴더에서 python -m unittest discover -s tests
"""

import asyncio
import contextlib
import os
import subprocess
import sys
import unittest
from pathlib import Path
from unittest import mock

import thread_worker

from app import ocr
from app.ocr import OcrBox, OcrError, group_lines

setUpModule = thread_worker.use_thread_worker

try:
    import cv2
    import numpy as np
except ImportError:  # requirements.txt를 설치하지 않은 환경
    cv2 = None


def box(text: str, x: int, y: int, w: int = 100, h: int = 20) -> OcrBox:
    return OcrBox(text=text, score=0.99, box=((x, y), (x + w, y), (x + w, y + h), (x, y + h)))


class GroupLinesTest(unittest.TestCase):
    def test_empty(self):
        self.assertEqual(group_lines([]), [])

    def test_same_row_left_to_right(self):
        # PaddleOCR은 상자를 아무 순서로나 돌려줄 수 있다
        boxes = [box("3,980", 400, 102), box("서울우유 1L", 10, 100), box("1", 300, 98)]
        self.assertEqual(group_lines(boxes), ["서울우유 1L  1  3,980"])

    def test_rows_top_to_bottom(self):
        boxes = [
            box("합계", 10, 200),
            box("16,450", 400, 201),
            box("달걀 30구", 10, 100),
            box("7,990", 400, 99),
            box("두부", 10, 150),
        ]
        self.assertEqual(group_lines(boxes), ["달걀 30구  7,990", "두부", "합계  16,450"])

    def test_more_than_half_height_apart_is_new_row(self):
        boxes = [box("위", 10, 100), box("아래", 200, 111)]
        self.assertEqual(group_lines(boxes), ["위", "아래"])


V2 = "/sys/fs/cgroup/cpu.max"
V1_QUOTA = "/sys/fs/cgroup/cpu/cpu.cfs_quota_us"
V1_PERIOD = "/sys/fs/cgroup/cpu/cpu.cfs_period_us"


class CpuCountTest(unittest.TestCase):
    def count_with(self, files: dict[str, str], available: int | None = 8) -> int:
        """files: cgroup 파일 경로 → 내용. 없는 경로는 읽지 못한 것으로 본다.
        available=None이면 sched_getaffinity가 없는 환경(Windows·macOS)이다."""
        patches = [mock.patch.object(ocr, "_read_text", side_effect=files.get)]
        if available is None:
            patches.append(mock.patch.object(ocr.os, "sched_getaffinity", create=True, new=None))
            patches.append(mock.patch.object(ocr.os, "cpu_count", return_value=6))
        else:
            patches.append(
                mock.patch.object(ocr.os, "sched_getaffinity", create=True, return_value=set(range(available)))
            )
        with contextlib.ExitStack() as stack:
            for patch in patches:
                stack.enter_context(patch)
            return ocr._cpu_count()

    def test_uses_cgroup_v2_limit(self):
        self.assertEqual(self.count_with({V2: "200000 100000\n"}), 2)

    def test_rounds_up_fractional_limit(self):
        self.assertEqual(self.count_with({V2: "150000 100000\n"}), 2)
        self.assertEqual(self.count_with({V2: "50000 100000\n"}), 1)

    def test_uses_cgroup_v1_limit(self):
        self.assertEqual(self.count_with({V1_QUOTA: "300000\n", V1_PERIOD: "100000\n"}), 3)

    def test_no_limit_uses_available_cpus(self):
        self.assertEqual(self.count_with({V2: "max 100000\n"}), 8)
        self.assertEqual(self.count_with({V1_QUOTA: "-1\n", V1_PERIOD: "100000\n"}), 8)
        self.assertEqual(self.count_with({}, available=4), 4)

    def test_limit_never_above_available(self):
        self.assertEqual(self.count_with({V2: "800000 100000\n"}, available=2), 2)

    def test_broken_file_is_ignored(self):
        self.assertEqual(self.count_with({V2: "엉뚱한 값"}), 8)
        self.assertEqual(self.count_with({V2: "100000 0"}), 8)

    def test_without_sched_getaffinity_uses_cpu_count(self):
        self.assertEqual(self.count_with({}, available=None), 6)
        self.assertEqual(self.count_with({V2: "200000 100000"}, available=None), 2)


class MockModeTest(unittest.TestCase):
    def test_mock_mode_does_not_import_paddle_or_opencv(self):
        # 이미 불러온 모듈이 섞이지 않게 새 파이썬에서 확인한다
        env = {
            **os.environ,
            "MOCK_MODE": "true",
            "AI_SERVER_SECRET": "x" * 43,
            "SUPABASE_URL": "https://exampleproject.supabase.co",
        }
        code = (
            "import sys, app.main\n"
            "print(','.join(m for m in ('paddle', 'paddleocr', 'paddlex', 'cv2') if m in sys.modules))"
        )
        result = subprocess.run(
            [sys.executable, "-c", code],
            cwd=Path(__file__).resolve().parent.parent,
            env=env,
            capture_output=True,
            text=True,
            timeout=60,
        )
        self.assertEqual(result.returncode, 0, result.stderr[-500:])
        self.assertEqual(result.stdout.strip(), "")


@unittest.skipIf(cv2 is None, "opencv가 없다 (requirements.txt를 설치한 환경에서 돈다)")
class ReadReceiptTest(unittest.TestCase):
    def setUp(self):
        self.engine = mock.Mock()
        self.engine.predict.return_value = [
            {
                "rec_texts": ["두부", " ", "1,500"],
                "rec_scores": [0.98, 0.2, 0.97],
                "rec_polys": [
                    [[10, 10], [60, 10], [60, 30], [10, 30]],
                    [[70, 10], [80, 10], [80, 30], [70, 30]],
                    [[200, 11], [260, 11], [260, 31], [200, 31]],
                ],
            }
        ]
        patcher = mock.patch.object(ocr, "_engine", self.engine)
        patcher.start()
        self.addCleanup(patcher.stop)

    def jpeg(self, width: int, height: int) -> bytes:
        ok, data = cv2.imencode(".jpg", np.full((height, width, 3), 255, dtype=np.uint8))
        self.assertTrue(ok)
        return data.tobytes()

    def test_reads_lines_and_drops_blank_text(self):
        lines = asyncio.run(ocr.read_receipt_lines(self.jpeg(300, 400)))
        self.assertEqual(lines, ["두부  1,500"])

    def test_large_photo_is_shrunk_before_reading(self):
        asyncio.run(ocr.read_receipt_lines(self.jpeg(3024, 4032)))
        img = self.engine.predict.call_args.args[0]
        self.assertEqual(img.shape[:2], (ocr.MAX_LONG_SIDE, 1800))

    def test_small_photo_is_kept(self):
        asyncio.run(ocr.read_receipt_lines(self.jpeg(1200, 1600)))
        img = self.engine.predict.call_args.args[0]
        self.assertEqual(img.shape[:2], (1600, 1200))

    def test_not_an_image(self):
        with self.assertRaises(OcrError):
            asyncio.run(ocr.read_receipt_lines(b"not an image"))
        with self.assertRaises(OcrError):
            asyncio.run(ocr.read_receipt_lines(b""))
        self.engine.predict.assert_not_called()

    def test_too_many_pixels_is_ocr_error(self):
        # 단색 사진은 압축하면 작아서 5MB 제한을 통과한다. 풀면 MAX_PIXELS를 넘는다
        ok, png = cv2.imencode(".png", np.zeros((7000, 8000), dtype=np.uint8))
        self.assertTrue(ok)
        self.assertLess(len(png), 1024 * 1024)
        with self.assertRaises(OcrError) as caught:
            asyncio.run(ocr.read_receipt_lines(png.tobytes()))
        self.assertIn("너무 크다", str(caught.exception))
        self.assertIsNone(caught.exception.__context__)
        self.engine.predict.assert_not_called()

    def test_engine_error_hides_message(self):
        self.engine.predict.side_effect = RuntimeError("/home/app/.paddlex/secret/path")
        with self.assertRaises(OcrError) as caught:
            asyncio.run(ocr.read_receipt_lines(self.jpeg(300, 400)))
        self.assertNotIn("/home/app", str(caught.exception))
        # 원래 예외가 남으면 그 기록이 사진을 붙잡고, 로그에 내부 경로가 찍힐 수 있다
        self.assertIsNone(caught.exception.__cause__)
        self.assertIsNone(caught.exception.__context__)

    def test_load_failure_is_ocr_error(self):
        with (
            mock.patch.object(ocr, "_engine", None),
            mock.patch.object(ocr.ocr_models, "build", side_effect=RuntimeError("/home/app/.paddlex/x")),
        ):
            with self.assertRaises(OcrError) as caught:
                asyncio.run(ocr.read_receipt_lines(self.jpeg(300, 400)))
        self.assertIn("불러오지 못했다", str(caught.exception))
        self.assertNotIn("/home/app", str(caught.exception))
        self.assertIsNone(caught.exception.__context__)


if __name__ == "__main__":
    unittest.main()
