"""영수증 글자 읽기(AI-7) 시험.

PaddleOCR 모델은 부르지 않는다. 진짜 모델로 읽는 확인은 Docker 안에서 python -m app.ocr로 한다.
글자는 모두 지어낸 값이다.
실행: ai-server 폴더에서 python -m unittest discover -s tests
"""

import asyncio
import unittest
from unittest import mock

from app import ocr
from app.ocr import OcrBox, OcrError, group_lines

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


class CpuCountTest(unittest.TestCase):
    def count_with(self, cpu_max: str | None, available: int = 8) -> int:
        def fake_open(path, *args, **kwargs):
            if cpu_max is None:
                raise FileNotFoundError(path)
            return mock.mock_open(read_data=cpu_max)()

        with (
            mock.patch("os.sched_getaffinity", return_value=set(range(available)), create=True),
            mock.patch("builtins.open", fake_open),
        ):
            return ocr._cpu_count()

    def test_uses_cgroup_limit(self):
        self.assertEqual(self.count_with("200000 100000\n"), 2)

    def test_rounds_up_fractional_limit(self):
        self.assertEqual(self.count_with("150000 100000\n"), 2)
        self.assertEqual(self.count_with("50000 100000\n"), 1)

    def test_no_limit_uses_available_cpus(self):
        self.assertEqual(self.count_with("max 100000\n"), 8)
        self.assertEqual(self.count_with(None, available=4), 4)

    def test_limit_never_above_available(self):
        self.assertEqual(self.count_with("800000 100000\n", available=2), 2)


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

    def test_engine_error_hides_message(self):
        self.engine.predict.side_effect = RuntimeError("/home/app/.paddlex/secret/path")
        with self.assertRaises(OcrError) as caught:
            asyncio.run(ocr.read_receipt_lines(self.jpeg(300, 400)))
        self.assertNotIn("/home/app", str(caught.exception))
        self.assertIsNone(caught.exception.__cause__)


if __name__ == "__main__":
    unittest.main()
