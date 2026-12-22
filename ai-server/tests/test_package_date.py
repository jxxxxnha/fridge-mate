"""포장지 소비기한 확인(AI-11, #129) 시험. 날짜와 글자는 모두 지어낸 값이다.

실행: ai-server 폴더에서 python -m unittest discover -s tests
"""

import unittest
from datetime import date

from app.package_date import check_expiry

TODAY = date(2026, 6, 15)


def check(value, printed, kind="expiry"):
    return check_expiry(value, printed, kind, TODAY)


class PackageDateTest(unittest.TestCase):
    def test_date_in_the_printed_text_is_kept(self):
        for value, printed in (
            ("2026-12-30", "2026.12.30까지"),
            ("2026-12-30", "소비기한: 2026년 12월 30일"),
            ("2026-12-30", "26.12.30까지"),
            ("2026-12-30", "유통기한 20261230 F2"),
            ("2026-12-30", "소비기한 261230"),
            ("2027-01-05", "2027. 1. 5 까지"),
            ("2026-12-30", "賞味期限 26.12.30"),
            ("2026-12-30", "BEST BEFORE 30.12.2026 L12"),
            ("2026-12-30", "EXP 30 DEC 2026"),
            # 앞에 다른 숫자가 있어도 찾는다
            ("2026-12-30", "LOT 3 2026.12.30까지 14:05"),
        ):
            with self.subTest(printed):
                self.assertEqual(check(value, printed), (value, False, None))

    def test_order_that_cannot_be_told_needs_review(self):
        # 26.12.30은 2030년 12월 26일일 수도 있고, 04.09.2026은 4월 9일일 수도 있다
        for value, printed in (("2026-12-30", "26.12.30"), ("2026-09-04", "BEST BEFORE 04.09.2026"), ("2026-12-30", "30 DEC 26")):
            with self.subTest(printed):
                self.assertEqual(check(value, printed), (value, True, None))

    def test_date_not_in_the_text_is_removed(self):
        for value, printed in (
            ("2026-12-30", "12.30까지"),  # 연도가 없는데 채워 넣음
            ("2026-11-02", "2026.02.16까지"),
            ("2030-12-26", "26.12.30까지"),  # 한국어 포장지는 연도가 앞이다
            ("2026-02-30", "2026.02.30까지"),  # 없는 날짜
            ("0026-12-30", "26.12.30까지"),
            ("1926-12-30", "1926.12.30까지"),
            ("26-12-30", "26.12.30까지"),
            ("2026-12-30", "제조일로부터 12개월까지"),
            ("2026-12-30", None),
            ("2026-12-30", ["2026.12.30"]),
            (20261230, "20261230까지"),
        ):
            with self.subTest(value=value, printed=printed):
                self.assertEqual(check(value, printed)[:2], (None, True))

    def test_made_date_is_not_an_expiry(self):
        for printed, kind in (("제조 2026.06.01", "made"), ("제조일자 2026.06.01", "expiry"), ("MFG 2026.06.01", "unknown"),
                              ("2026.06.01", "made")):
            with self.subTest(printed=printed, kind=kind):
                self.assertEqual(check("2026-06-01", printed, kind)[:2], (None, False))

    def test_made_and_expiry_printed_together_needs_review(self):
        self.assertEqual(check("2026-12-30", "제조 2026.06.01 소비기한 2026.12.30"), ("2026-12-30", True, None))

    def test_past_expiry_is_kept_but_needs_review(self):
        self.assertEqual(check("2026-06-15", "2026.06.15까지"), ("2026-06-15", False, None))
        self.assertEqual(check("2026-06-14", "2026.06.14까지"), ("2026-06-14", True, None))

    def test_date_without_a_label(self):
        # 오늘보다 뒤면 제조일일 수 없다
        self.assertEqual(check("2026-06-16", "2026.06.16", "unknown"), ("2026-06-16", True, None))
        self.assertEqual(check("2026-06-15", "2026.06.15", "unknown")[:2], (None, True))
        self.assertEqual(check("2026-06-14", "2026.06.14", None)[:2], (None, True))

    def test_no_date(self):
        self.assertEqual(check(None, None, None), (None, False, None))
        self.assertEqual(check("", "", None), (None, False, None))
        self.assertEqual(check(None, "제조 2026.06.01", "made"), (None, False, None))
        # 소비기한이 찍혀 있는데 연도가 안 보여서 못 적었다
        self.assertEqual(check(None, "12.30까지"), (None, True, None))


if __name__ == "__main__":
    unittest.main()
