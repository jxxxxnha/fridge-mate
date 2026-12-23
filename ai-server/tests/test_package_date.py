"""포장지 소비기한 확인(AI-11, #129) 시험. 날짜와 글자는 모두 지어낸 값이다.

실행: ai-server 폴더에서 python -m unittest discover -s tests
"""

import unittest
from datetime import date, datetime, timezone
from unittest import mock

from app import package_date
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
            ("2026-12-05", "EXP 05 DEC 2026"),
            ("2026-12-30", "USE BY DEC 30, 2026"),
            ("2026-12-30", "BBE 2026-12-30"),
            ("2026-12-30", "消費期限 2026年12月30日"),
            ("2026-12-30", "유통기한 2026·12·30"),
            ("2026-12-30", "2026・12・30까지"),
            ("2026-12-30", "제조일로부터 7개월, 2026년 12월 30일까지"),
            ("2026-12-30", "소비기한(제조일자로부터 1년): 2026.12.30"),
            ("2026-12-30", "소비기한: 제조연월일로부터 12개월 2026.12.30"),
            ("2026-12-30", "2026.12.30 16:00까지"),
            ("2026-12-30", "2026.12.30 16시까지"),
            ("2026-12-30", "2026.12.30까지 제조원 가나식품"),
            # 앞에 다른 숫자가 있어도 찾는다
            ("2026-12-30", "LOT 3 2026.12.30까지 14:05"),
        ):
            with self.subTest(printed):
                # 소비기한이라는 말이 글자에 있으면 VLM이 종류를 모르겠다고 해도 같다
                for kind in ("expiry", "unknown"):
                    self.assertEqual(check(value, printed, kind), (value, False, None))

    def test_order_that_cannot_be_told_needs_review(self):
        # 26.12.30은 2030년 12월 26일일 수도 있고, 04.09.2026은 4월 9일일 수도 있다
        for value, printed in (("2026-12-30", "EXP 26.12.30"), ("2026-09-04", "BEST BEFORE 04.09.2026"), ("2026-12-30", "EXP 30 DEC 26")):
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
            ("2100-12-30", "2100.12.30까지"),
            ("2026-05-12", "EXP 05 DEC 2026"),
            ("2026-05-12", "EXP DEC 05 26"),
            ("2026-12-30", "제조일로부터 12개월까지"),
            ("2026-12-30", None),
            ("2026-12-30", ["2026.12.30"]),
            (20261230, "20261230까지"),
            (["2026-12-30"], "2026.12.30까지"),
            ({}, "2026.12.30까지"),
        ):
            with self.subTest(value=value, printed=printed):
                self.assertEqual(check(value, printed)[:2], (None, True))

    def test_made_date_is_not_an_expiry(self):
        for printed in ("제조 2026.06.01", "제조일자 2026.06.01", "생산일 2026.06.01", "산란일 2026.06.01", "포장일 2026.06.01",
                        "포장 2026.06.01", "도축일 2026.06.01", "가공일자 2026.06.01", "MFG 2026.06.01", "PKD 2026.06.01",
                        "PACK DATE 2026.06.01", "PACKED 2026.06.01", "PRODUCTION 2026.06.01", "MANUFACTURED 2026.06.01",
                        "製造 2026.06.01", "2026.06.01 제조"):
            with self.subTest(printed):
                for kind, review in (("made", False), ("unknown", False), ("expiry", True)):
                    # 오늘보다 뒤여도 제조일이라고 적혀 있으면 넣지 않는다
                    for today in (TODAY, date(2026, 5, 1)):
                        self.assertEqual(check_expiry("2026-06-01", printed, kind, today)[:2], (None, review))
        self.assertEqual(check("2026-06-01", "2026.06.01", "made")[:2], (None, False))
        self.assertEqual(check("2026-12-30", "2026.12.30까지", "made")[:2], (None, True))

    def test_words_that_only_look_like_labels(self):
        for printed in ("2026.12.30 제조원 가나식품", "2026.12.30 제조번호 A1", "2026.12.30 제조회사 가나", "PRODUCT OF KOREA 2026.12.30",
                        "2026.12.30 소비자상담실", "2026.12.30 유통전문판매원 가나", "2026.12.30 유통업소 가나", "생산자 가나 2026.12.30",
                        "제조국 한국 2026.12.30", "PACKED IN KOREA 2026.12.30"):
            with self.subTest(printed):
                for kind in ("expiry", "unknown"):
                    self.assertEqual(check("2026-12-30", printed, kind), ("2026-12-30", True, None))

    def test_made_and_expiry_printed_together(self):
        for printed in ("제조 2026.06.01 소비기한 2026.12.30", "소비기한 2026.12.30 제조 2026.06.01",
                        "제조 2026.06.01 2026.12.30까지",
                        "제조 2026.06.01 제조 2026년 12월 30일까지", "2026.06.01(제조) 2026.12.30(까지)",
                        "제조 2026.06.01 2026.12.30 (소비기한)", "제조 2026.06.01 2026.12.30 유통기한",
                        "2026.06.01(제조) 2026.12.30(소비기한)", "2026.12.30(소비기한) 2026.06.01(제조)",
                        "(제조) 2026.06.01 소비기한 2026.12.30", "소비기한: 제조일로부터 7개월, 제조일자 2026.06.01 / 2026.12.30까지"):
            with self.subTest(printed):
                self.assertEqual(check("2026-12-30", printed), ("2026-12-30", True, None))
                self.assertEqual(check("2026-06-01", printed)[:2], (None, True))

    def test_past_expiry_is_kept_but_needs_review(self):
        self.assertEqual(check("2026-06-15", "2026.06.15까지"), ("2026-06-15", False, None))
        self.assertEqual(check("2026-06-14", "2026.06.14까지"), ("2026-06-14", True, None))

        # 제조일과 소비기한이 같은 날이면 남긴다
        self.assertEqual(check("2026-12-30", "제조 2026.12.30 소비기한 2026.12.30"), ("2026-12-30", True, None))
        # 소비기한이라는 말이 없으면 비우되, 다른 날짜가 소비기한일 수 있어 사람이 본다
        self.assertEqual(check("2026-12-30", "제조 2026.06.01 2026.12.30", "unknown")[:2], (None, True))

    def test_two_dates_need_review(self):
        self.assertEqual(check("2026-06-15", "2026.06.15 2026.12.30까지"), ("2026-06-15", True, None))

    def test_leftover_digits_need_review(self):
        # 2026.02.16까지를 "2026.11.02 16까지"로 옮긴 적이 있다
        self.assertEqual(check("2026-11-02", "2026.11.02 16까지"), ("2026-11-02", True, None))

    def test_date_without_a_label(self):
        # VLM이 소비기한이라고 해도 글자에 그런 말이 없으면 사람이 본다
        self.assertEqual(check("2026-06-15", "2026.06.15"), ("2026-06-15", True, None))
        self.assertEqual(check("2026-12-30", "Consumir preferentemente 2026.12.30"), ("2026-12-30", True, None))
        # 오늘보다 뒤면 제조일일 수 없다
        self.assertEqual(check("2026-06-16", "2026.06.16", "unknown"), ("2026-06-16", True, None))
        self.assertEqual(check("2026-06-15", "2026.06.15", "unknown")[:2], (None, True))
        self.assertEqual(check("2026-06-14", "2026.06.14", None)[:2], (None, True))

    def test_no_date(self):
        self.assertEqual(check(None, None, None), (None, False, None))
        self.assertEqual(check("", "", None), (None, False, None))
        self.assertEqual(check(None, "제조 2026.06.01", "made"), (None, False, None))
        self.assertEqual(check(None, "2026.12.", "unknown"), (None, False, None))
        self.assertEqual(check(None, "2026.12.", "expiry"), (None, True, None))
        # 소비기한이라고 적혀 있는데 VLM이 다르게 보고 비웠다
        for kind in ("made", "unknown", None):
            self.assertEqual(check(None, "2026.12.30까지", kind), (None, True, None))
        # 소비기한이 찍혀 있는데 연도가 안 보여서 못 적었다
        self.assertEqual(check(None, "12.30까지"), (None, True, None))

    def test_today_is_korean_date(self):
        # UTC로는 6월 14일 저녁, 한국은 6월 15일 새벽이다
        now = datetime(2026, 6, 14, 20, 0, tzinfo=timezone.utc)
        with mock.patch.object(package_date, "datetime") as clock:
            clock.now.side_effect = now.astimezone
            self.assertEqual(check_expiry("2026-06-14", "2026.06.14까지", "expiry"), ("2026-06-14", True, None))
            self.assertEqual(check_expiry("2026-06-15", "2026.06.15까지", "expiry"), ("2026-06-15", False, None))


if __name__ == "__main__":
    unittest.main()
