"""SNS 메뉴 집계 시험. 모두 지어낸 데이터만 쓴다."""

import json
import re
import tempfile
import unicodedata
import unittest
import zipfile
from datetime import date
from pathlib import Path
from xml.sax.saxutils import escape

from aggregate_sns_trend import (AD_LABEL, MENUS, NO_LABEL, check_labels, compare, judge, load_videos, passes, rate,
                                 read_xlsx, report, split_menu, status, summarize)


BASE = date(2026, 12, 26)
MENU = {"name": "가짜전", "label": "가짜전", "search": "가짜전"}
HEADER = ["원본행", "분류", "제목", "채널", "게시일_KST", "조회수", "좋아요", "댓글", "영상ID"]


def row(number, label="가짜전", title="가짜전 만들기", channel=None, day="2026-12-22 10:00",
        views="100", likes="10", comments="1", video_id=None):
    return dict(zip(HEADER, [str(number), label, title, channel or f"채널{number}", day,
                             views, likes, comments, video_id or f"v{number}"]))


def proof(source, channel_id):
    return {"메뉴군": source["분류"], "제목": source["제목"], "채널": source["채널"],
            "채널ID": channel_id, "원본행": source["원본행"]}


def total(rows, evidence=(), menu=MENU, base=BASE):
    videos, _ = load_videos({"전체 표본": rows, "근거 영상": list(evidence)})
    return summarize(menu, videos, base)


def write_xlsx(path, sheets):
    """sheets: {이름: [행 목록]}. 첫 시트는 공유 문자열, 나머지는 셀 안 문자열로 쓴다."""
    main = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
    rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    shared = []
    with zipfile.ZipFile(path, "w") as book:
        for index, rows in enumerate(sheets.values(), 1):
            lines = []
            for r, values in enumerate(rows, 1):
                cells = []
                for c, value in enumerate(values):
                    ref = f'r="{chr(65 + c)}{r}"'
                    if value is None:
                        continue
                    if isinstance(value, (int, float)):
                        cells.append(f"<c {ref}><v>{value}</v></c>")
                    elif index == 1:
                        shared.append(value)
                        cells.append(f'<c {ref} t="s"><v>{len(shared) - 1}</v></c>')
                    else:
                        cells.append(f'<c {ref} t="inlineStr"><is><t>{escape(value)}</t></is></c>')
                lines.append(f'<row r="{r}">{"".join(cells)}</row>')
            book.writestr(f"xl/worksheets/sheet{index}.xml",
                          f'<worksheet {main}><sheetData>{"".join(lines)}</sheetData></worksheet>')
        book.writestr("xl/sharedStrings.xml",
                      f'<sst {main}>{"".join(f"<si><t>{escape(text)}</t></si>" for text in shared)}</sst>')
        names = "".join(f'<sheet name="{name}" sheetId="{i}" r:id="rId{i}"/>' for i, name in enumerate(sheets, 1))
        book.writestr("xl/workbook.xml", f'<workbook {main} xmlns:r="{rel}"><sheets>{names}</sheets></workbook>')
        links = "".join(f'<Relationship Id="rId{i}" Target="worksheets/sheet{i}.xml"/>'
                        for i in range(1, len(sheets) + 1))
        book.writestr("xl/_rels/workbook.xml.rels", f"<Relationships>{links}</Relationships>")


class CountTests(unittest.TestCase):
    def test_same_channel_counts_once_but_each_video_counts(self):
        rows = [row(1, channel="가"), row(2, channel="가"), row(3, channel="나")]
        result = total(rows)
        self.assertEqual((result["videos"], result["channels"], result["recent_channels"]), (3, 2, 2))

    def test_channel_id_wins_over_name(self):
        rows = [row(1, channel="옛 이름"), row(2, channel="새 이름"), row(3, channel="새 이름", label=NO_LABEL)]
        evidence = [proof(rows[0], "UC1"), proof(rows[1], "UC1")]
        result = total(rows, evidence, {**MENU, "include": ["v3"]})
        # 3번 행은 채널 ID가 없지만 같은 이름의 채널 ID를 이어 쓴다
        self.assertEqual((result["videos"], result["channels"], result["by_name"]), (3, 1, 0))

    def test_channel_id_column_in_sample_is_shared_by_name(self):
        rows = [{**row(1, channel="가"), "채널ID": "UC1"}, {**row(2, channel="가"), "채널ID": None}]
        self.assertEqual(total(rows)["channels"], 1)

    def test_ambiguous_name_is_not_merged(self):
        rows = [row(1, channel="같은 이름"), row(2, channel="같은 이름"), row(3, channel="같은 이름", label=NO_LABEL)]
        evidence = [proof(rows[0], "UC1"), proof(rows[1], "UC2")]
        result = total(rows, evidence, {**MENU, "include": ["v3"]})
        self.assertEqual((result["channels"], result["by_name"]), (3, 1))

    def test_duplicate_video_id_is_removed(self):
        videos, duplicates = load_videos({"전체 표본": [row(1, video_id="same"), row(2, video_id="same")]})
        self.assertEqual((len(videos), duplicates), (1, 1))
        with self.assertRaisesRegex(ValueError, "분류가 서로 다릅니다"):
            load_videos({"전체 표본": [row(1, video_id="same", label=None), row(2, video_id="same")]})

    def test_period_edges_and_unknown_date(self):
        days = ["2026-11-26 23:59", "2026-11-27 00:00", "2026-12-12 09:00", "2026-12-13 00:00",
                "2026-12-19 23:59", "2026-12-20 00:00", "2026-12-26 23:59", "2026-12-27 00:00", None]
        result = total([row(i, day=day) for i, day in enumerate(days, 1)])
        self.assertEqual((result["videos"], result["recent"], result["previous"]), (6, 2, 2))

    def test_mismatched_evidence_stops(self):
        rows = [row(1)]
        with self.assertRaisesRegex(ValueError, "제목이 다릅니다"):
            load_videos({"전체 표본": rows, "근거 영상": [{**proof(rows[0], "UC1"), "제목": "다른 제목"}]})


class MissingValueTests(unittest.TestCase):
    def test_zero_views_and_hidden_numbers(self):
        rows = [row(1, views="0", likes="0", comments="0"), row(2, likes=None), row(3, views=None),
                row(4, views="200", likes="10", comments="0")]
        result = total(rows)
        self.assertEqual(result["videos"], 4)
        self.assertEqual(result["median_views"], 100)  # 0은 넣고 비공개는 뺀다: 0, 100, 200
        self.assertEqual(result["like_rate"], 0.05)  # 4번 행만 계산할 수 있다
        self.assertEqual(result["comment_rate"], 0.005)
        self.assertEqual(result["no_rate"], 3)

    def test_empty_menu_keeps_unknown_as_none(self):
        result = total([row(1, label="다른 메뉴")])
        self.assertEqual((result["videos"], result["median_views"], result["max_views"]), (0, None, None))
        self.assertIsNone(rate([], "likes"))


class GroupTests(unittest.TestCase):
    def test_split_confirmed_unsorted_and_excluded(self):
        rows = [row(1), row(2, label=NO_LABEL), row(3, label=NO_LABEL), row(4, label=AD_LABEL),
                row(5, label="다른 메뉴"), row(6, label=NO_LABEL, title="상관없는 요리"),
                row(7, label=NO_LABEL, title="제목에 메뉴 이름 없음")]
        menu = {**MENU, "include": ["v7"], "exclude": {"v3": "주재료가 다름"}}
        videos, _ = load_videos({"전체 표본": rows})
        confirmed, unsorted = split_menu(menu, videos)
        self.assertEqual([v["id"] for v in confirmed], ["v1", "v7"])
        self.assertEqual([v["id"] for v in unsorted], ["v2"])

    def test_blank_label_is_unsorted_and_unknown_label_stops(self):
        videos, _ = load_videos({"전체 표본": [row(1, label=None)]})
        self.assertEqual(len(split_menu(MENU, videos)[1]), 1)
        check_labels([MENU], videos)
        videos, _ = load_videos({"전체 표본": [row(1, label="오타")]})
        with self.assertRaisesRegex(ValueError, "오타"):
            check_labels([MENU], videos)

    def test_search_ignores_spaces_and_hidden_characters(self):
        videos, _ = load_videos({"전체 표본": [row(1, label=NO_LABEL, title="가 짜\u200b 전")]})
        self.assertEqual(len(split_menu(MENU, videos)[1]), 1)


class DecisionTests(unittest.TestCase):
    CANDIDATE = {"name": "후보", "menu": "가짜전", "source_id": "v1", "video_checked": True}

    def test_ten_channels_and_two_recent_pass(self):
        old = [row(i, day="2026-12-01 10:00") for i in range(1, 9)]
        self.assertTrue(passes(total(old + [row(9), row(10)])))
        self.assertFalse(passes(total(old + [row(9)])))  # 채널 9곳
        self.assertFalse(passes(total(old + [row(9), row(10, day="2026-12-01 10:00")])))  # 최근 채널 1곳

    def test_one_channel_or_one_huge_video_does_not_pass(self):
        self.assertFalse(passes(total([row(i, channel="한 곳") for i in range(1, 21)])))
        self.assertFalse(passes(total([row(1, views="9000000")])))

    def test_candidate_decisions(self):
        good = total([row(i) for i in range(1, 11)])
        self.assertEqual(judge(self.CANDIDATE, good), ("켬", []))
        self.assertEqual(judge({**self.CANDIDATE, "video_checked": False, "note": "링크 없음"}, good),
                         ("보류", ["링크 없음"]))
        # 확인 여부를 적지 않은 새 후보도 채널 수만으로 켜지 않는다
        self.assertEqual(judge({"name": "새 후보"}, good)[0], "보류")
        decision, reasons = judge(self.CANDIDATE, total([row(1)]))
        self.assertEqual((decision, len(reasons)), ("보류", 2))

    def test_unsorted_videos_are_flagged_not_counted(self):
        result = total([row(1)] + [row(i, label=NO_LABEL) for i in range(2, 12)])
        self.assertEqual((result["channels"], result["max_channels"], status(result)), (1, 11, "확인 필요"))
        self.assertFalse(passes(result))

    def test_faded_menu_without_unsorted_videos_is_not_flagged(self):
        result = total([row(i, day="2026-12-01 10:00") for i in range(1, 13)])
        self.assertEqual((result["channels"], status(result)), (12, "못 넘음"))


class WorkbookTests(unittest.TestCase):
    def test_report_from_workbook_is_repeatable_and_compares(self):
        rows = [row(i) for i in range(1, 11)] + [row(11, label=NO_LABEL, title=unicodedata.normalize("NFD", "가짜전 <맛>"))]
        rows[0]["좋아요"] = None
        proofs = [list(proof(r, f"UC{r['원본행']}").values()) for r in rows[:10]]
        selected = ["메뉴군", "채널", "영상", "최근7일", "직전7일", "중앙조회", "최고조회"]
        sheets = {
            "전체 표본": [HEADER] + [[int(v) if k in ("원본행", "조회수") else v for k, v in r.items()] for r in rows],
            "근거 영상": [["메뉴군", "제목", "채널", "채널ID", "원본행"]] + proofs,
            "선정 10": [selected, ["가짜전", 10, 10, 10, 0, 100, 100]],
        }
        config = {"menus": [MENU], "candidates": [DecisionTests.CANDIDATE]}
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "가짜.xlsx"
            write_xlsx(path, sheets)
            book = read_xlsx(path)
        self.assertIsNone(book["전체 표본"][0]["좋아요"])
        self.assertEqual(book["전체 표본"][10]["제목"], "가짜전 <맛>")
        text = report(book, config, BASE, with_compare=True)
        self.assertEqual(text, report(book, config, BASE, with_compare=True))
        self.assertIn("| 후보 | v1 | 켬 | 기준을 모두 넘음 | 2027-01-25 |", text)
        self.assertIn("차이 없음", text)

        book["선정 10"][0]["채널"] = "9"
        book["근거 영상"].pop()
        videos, _ = load_videos(book)
        differences = compare(book, [summarize(MENU, videos, BASE)], videos)
        self.assertEqual(differences, ["가짜전 채널: 기존 9, 다시 계산 10", "원본행 10 가짜전: 한쪽 시트에만 있음"])


class MenuFileTests(unittest.TestCase):
    def test_menu_file_is_valid(self):
        config = json.loads(MENUS.read_text(encoding="utf-8"))
        names = [menu["name"] for menu in config["menus"]]
        self.assertEqual(len(names), len(set(names)))
        for menu in config["menus"]:
            re.compile(menu["search"])
            self.assertTrue(menu["label"], menu["name"])
            self.assertFalse(set(menu.get("include", [])) & set(menu.get("exclude", {})), menu["name"])
        self.assertTrue(config["candidates"])
        for candidate in config["candidates"]:
            self.assertIn(candidate["menu"], names)
            self.assertTrue(candidate["source_id"] or not candidate["video_checked"], candidate["name"])


if __name__ == "__main__":
    unittest.main()
