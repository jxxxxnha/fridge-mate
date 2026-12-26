"""SNS 후보 수집과 영상 점검 시험. 유튜브를 부르지 않고 지어낸 응답만 쓴다."""

import contextlib
import io
import json
import os
import re
import socket
import tempfile
import unicodedata
import unittest
import urllib.error
from datetime import date, timedelta
from pathlib import Path
from unittest import mock
from urllib.parse import parse_qs, urlparse

import aggregate_sns_trend as trend
import check_sns_videos as checker
import collect_sns_candidates as collector
import sns_youtube
from sns_youtube import ApiError, KeyProblem, LimitError, YouTube, read_csv, read_key, write_csv


KEY = "FAKE-key-1234567890"
START, END = date(2026, 12, 21), date(2026, 12, 27)
SETTINGS = {"queries": ["가짜전", "가짜찜"], "orders": ["viewCount", "date"], "max_pages": 2, "max_seconds": 180,
            "ad_words": ["협찬"]}


def vid(number):
    return f"video{number:06d}"


def video(number, **changes):
    values = {"title": f"가짜 요리 {number}", "published": "2026-12-22T03:00:00Z", "duration": "PT45S",
              "description": "", "stats": {"viewCount": "100", "likeCount": "3"}, "privacy": "public", **changes}
    return {"id": vid(number),
            "snippet": {"title": values["title"], "description": values["description"], "channelTitle": f"채널{number}",
                        "channelId": f"UCchannel{number}", "publishedAt": values["published"]},
            "contentDetails": {"duration": values["duration"]}, "statistics": values["stats"],
            "status": {"privacyStatus": values["privacy"], "uploadStatus": "processed"}}


def http_error(code, reason=None, **error):
    body = {"error": {"code": code, "message": f"비밀 {KEY}", "errors": [{"reason": reason}], **error}}
    return urllib.error.HTTPError(f"https://example.test/?key={KEY}", code, KEY, {},
                                  io.BytesIO(json.dumps(body).encode()))


class FakeServer:
    """pages: {(검색어, 정렬): [[영상 번호, ...], ...]}. failures에 넣은 것은 요청마다 앞에서 하나씩 꺼내 쓴다."""

    def __init__(self, pages=None, videos=()):
        self.pages = pages or {}
        self.videos = {item["id"]: item for item in videos}
        self.failures = []
        self.requests = []
        self.waits = []

    def __call__(self, request, timeout):
        url = urlparse(request.full_url)
        params = {name: values[0] for name, values in parse_qs(url.query).items()}
        endpoint = url.path.rsplit("/", 1)[1]
        self.requests.append((endpoint, params, request))
        failure = self.failures.pop(0) if self.failures else None
        if isinstance(failure, urllib.error.HTTPError):
            failure.fp.seek(0)
        if isinstance(failure, Exception):
            raise failure
        if failure is not None:
            return io.BytesIO(failure)
        if endpoint == "videos":
            items = [self.videos[key] for key in params["id"].split(",") if key in self.videos]
            return io.BytesIO(json.dumps({"kind": "youtube#videoListResponse", "items": items}).encode())
        pages = self.pages.get((params["q"], params["order"]), [[]])
        number = int(params.get("pageToken", "p0")[1:])
        body = {"kind": "youtube#searchListResponse", "items": [
            {"id": {"kind": "youtube#video", "videoId": vid(value)}, "snippet": {"channelId": "UCother"}}
            for value in pages[number]]}
        if number + 1 < len(pages):
            body["nextPageToken"] = f"p{number + 1}"
        return io.BytesIO(json.dumps(body).encode())

    def client(self):
        return YouTube(KEY, open_url=self, sleep=self.waits.append)

    def count(self, endpoint):
        return sum(name == endpoint for name, _, _ in self.requests)


class Folder(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)

    def assert_no_key(self):
        for path in self.root.rglob("*"):
            if path.is_file():
                self.assertNotIn(KEY, path.read_text(encoding="utf-8"), path)


class ClientTest(unittest.TestCase):
    def failing(self, *failures):
        server = FakeServer(videos=[video(1)])
        server.failures = list(failures)
        return server, server.client()

    def test_key_is_only_in_header(self):
        server = FakeServer(videos=[video(1)])
        server.client().videos([vid(1)], "status")
        request = server.requests[0][2]
        self.assertNotIn(KEY, request.full_url)
        self.assertEqual(request.get_header("X-goog-api-key"), KEY)

    def test_temporary_errors_are_retried(self):
        server, client = self.failing(http_error(503), socket.timeout(KEY), http_error(429, "rateLimitExceeded"))
        self.assertIn(vid(1), client.videos([vid(1)], "status"))
        self.assertEqual(server.waits, [2, 5, 15])
        self.assertEqual(client.calls["videos"], 4)

    def test_strange_answers_are_failures_not_missing_videos(self):
        for body in (b"<html>", b"{}", b"[]", b'{"kind": "youtube#videoListResponse"}',
                     b'{"kind": "youtube#searchListResponse", "items": []}'):
            _, client = self.failing(*[body] * 4)
            with self.subTest(body=body), self.assertRaises(ApiError):
                client.videos([vid(1)], "status")

    def test_limits_and_bad_keys_are_told_apart(self):
        cases = [([http_error(403, "quotaExceeded")], LimitError, 1),
                 ([http_error(403, "rateLimitExceeded")] * 4, LimitError, 4),
                 ([http_error(403, "accessNotConfigured")], KeyProblem, 1),
                 ([http_error(400, "badRequest", details=[{"reason": "API_KEY_INVALID"}])], KeyProblem, 1),
                 ([http_error(400, "invalidParameter")], ApiError, 1),
                 ([http_error(302)], ApiError, 1),
                 ([urllib.error.HTTPError("https://example.test", 403, KEY, {}, io.BytesIO(b"<html>")) for _ in range(4)],
                  ApiError, 4),
                 ([OSError(KEY)] * 4, ApiError, 4)]
        for failures, kind, calls in cases:
            server, client = self.failing(*failures)
            with self.subTest(kind=kind, calls=calls), self.assertRaises(ApiError) as caught:
                client.videos([vid(1)], "status")
            self.assertIs(type(caught.exception), kind)
            self.assertEqual(len(server.requests), calls)
            self.assertNotIn(KEY, str(caught.exception))
            self.assertTrue(caught.exception.__cause__ is None)

    def test_redirects_are_not_followed(self):
        self.assertIsNone(sns_youtube.NoRedirect().redirect_request(None, None, 302, "", {}, "https://other.test"))

    def test_key_with_strange_characters_is_not_printed(self):
        with mock.patch.object(sns_youtube, "load_local_env"):
            for value in ("", KEY + "\n숨김", KEY + " x"):
                with mock.patch.dict(os.environ, {"YOUTUBE_API_KEY": value}), self.assertRaises(KeyProblem) as caught:
                    read_key()
                self.assertNotIn(KEY, str(caught.exception))
            with mock.patch.dict(os.environ, {"YOUTUBE_API_KEY": KEY}):
                self.assertEqual(read_key(), KEY)


class CsvTest(Folder):
    def test_titles_cannot_run_as_formulas_and_come_back_unchanged(self):
        path = self.root / "a.csv"
        write_csv(path, ["제목", "메모"], [{"제목": '=HYPERLINK("x")', "메모": '줄\n바꿈, "따옴표"'}, {"제목": "-뺄셈"}])
        self.assertIn("'=HYPERLINK", path.read_text(encoding="utf-8-sig"))
        self.assertEqual(read_csv(path), [{"제목": '=HYPERLINK("x")', "메모": '줄\n바꿈, "따옴표"'},
                                          {"제목": "-뺄셈", "메모": None}])

    def test_wrong_encoding_and_missing_column(self):
        path = self.root / "a.csv"
        path.write_bytes("제목\n한글".encode("cp949"))
        with self.assertRaisesRegex(ValueError, "UTF-8"):
            read_csv(path)
        write_csv(path, ["제목"], [])
        with self.assertRaisesRegex(ValueError, "주소"):
            read_csv(path, ["주소"])

    def test_open_file_is_explained(self):
        with mock.patch.object(sns_youtube, "save_atomic", side_effect=PermissionError):
            with self.assertRaisesRegex(ValueError, "엑셀"):
                write_csv(self.root / "a.csv", ["제목"], [])


class SettingsTest(Folder):
    def load(self, **changes):
        path = self.root / "config.json"
        path.write_text(json.dumps({**json.loads(collector.CONFIG.read_text(encoding="utf-8")), **changes}),
                        encoding="utf-8")
        return collector.load_settings(path)

    def test_real_config_has_26_queries_and_candidate_menus(self):
        config = json.loads(collector.CONFIG.read_text(encoding="utf-8"))
        self.assertEqual(len(config["queries"]), 26)
        settings = collector.load_settings()
        menus = json.loads(collector.MENUS.read_text(encoding="utf-8"))["candidates"]
        self.assertTrue({menu["menu"] for menu in menus} <= set(settings["queries"]))
        self.assertEqual(len(settings["queries"]), len(set(settings["queries"])))
        self.assertLessEqual(len(settings["queries"]) * 2 * settings["max_pages"], collector.SEARCHES_PER_DAY)

    def test_bad_settings_stop(self):
        for changes in ({"queries": []}, {"queries": ["a", "a"]}, {"queries": ["a,b"]}, {"orders": ["rating"]},
                        {"orders": []}, {"max_pages": 0}, {"max_pages": True}, {"max_seconds": 240}, {"typo": 1}):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.load(**changes)


class CollectTest(Folder):
    PAGES = {("가짜전", "viewCount"): [[1, 2], [3]], ("가짜전", "date"): [[2, 4]],
             ("가짜찜", "viewCount"): [[1, 5]], ("가짜찜", "date"): [[]]}

    def server(self, **changes):
        return FakeServer(self.PAGES, [changes.get(f"v{number}", video(number)) for number in range(1, 6)
                                       if changes.get(f"v{number}", True)])

    def run_once(self, server, start=START, end=END, settings=SETTINGS, **options):
        options.setdefault("reviewed", {})
        return collector.collect(start, end, settings, server.client, self.root, **options)

    def table(self, name, start=START, end=END):
        return read_csv(self.root / f"{start}_{end}" / f"{name}.csv")

    def ids(self, name):
        return [row["주소"][-11:] for row in self.table(name)]

    def test_same_video_from_many_searches_is_one_row(self):
        run, _, problem = self.run_once(self.server())
        self.assertIsNone(problem)
        self.assertEqual((run["search_results"], run["duplicates"], run["videos"], run["candidates"]), (7, 2, 5, 5))
        rows = {row["주소"][-11:]: row for row in self.table("candidates")}
        self.assertEqual(rows[vid(1)]["검색어"], "가짜전, 가짜찜")
        self.assertEqual(rows[vid(1)]["채널ID"], "UCchannel1")
        self.assertEqual(rows[vid(1)]["AI표시"], "미확인")
        self.assertIsNone(rows[vid(1)]["댓글"])

    def test_period_is_asked_and_filtered_in_korean_time(self):
        server = self.server(v1=video(1, published="2026-12-20T14:59:59Z"), v2=video(2, published="2026-12-20T15:00:00Z"),
                             v3=video(3, published="2026-12-27T14:59:59Z"), v4=video(4, published="2026-12-27T15:00:00Z"))
        run, _, _ = self.run_once(server)
        params = server.requests[0][1]
        self.assertEqual((params["publishedAfter"], params["publishedBefore"]),
                         ("2026-12-20T14:59:59Z", "2026-12-27T15:00:00Z"))
        self.assertEqual(run["period"]["from"], "2026-12-21T00:00:00+09:00")
        self.assertEqual(run["period"]["to"], "2026-12-27T23:59:59+09:00")
        self.assertEqual(sorted(self.ids("candidates")), [vid(2), vid(3), vid(5)])
        self.assertEqual(run["excluded"], {"기간 밖": 2})

    def test_running_twice_adds_nothing_and_calls_nothing(self):
        self.run_once(self.server())
        before = self.ids("candidates")
        again = FakeServer()
        run, _, _ = self.run_once(again)
        self.assertEqual(again.requests, [])
        self.assertEqual(self.ids("candidates"), before)
        self.assertEqual(len(run["runs"]), 2)

    def test_refresh_adds_new_videos_without_duplicates(self):
        self.run_once(self.server(v5=None))
        server = self.server()
        server.pages = {("가짜전", "viewCount"): [[1, 5, 6]]}
        server.videos[vid(6)] = video(6)
        self.run_once(server, refresh=True)
        ids = self.ids("candidates")
        self.assertEqual(sorted(ids), [vid(number) for number in range(1, 7)])

    def test_quota_stops_and_next_run_continues_from_the_same_page(self):
        server = self.server()
        server.failures = [None, http_error(403, "quotaExceeded")]
        run, folder, problem = self.run_once(server)
        self.assertIn("하루 한도", problem)
        self.assertEqual(run["resume_from"], "검색 1/4 '가짜전' 조회수순 2쪽부터")
        self.assertIsNone(run["candidates"])
        self.assertFalse((folder / "candidates.csv").exists())
        server = self.server()
        run, _, problem = self.run_once(server)
        self.assertIsNone(problem)
        self.assertEqual(server.requests[0][1]["pageToken"], "p1")
        self.assertEqual((run["search_results"], run["candidates"], run["finished"]), (7, 5, True))
        self.assertEqual([item["result"][:2] for item in run["runs"]], ["멈춤", "완료"])
        self.assertEqual([(item["search_results"], item["duplicates"], item["candidates"], item["resume_from"])
                          for item in run["runs"]], [(2, 0, None, "검색 1/4 '가짜전' 조회수순 2쪽부터"), (7, 2, 5, None)])
        self.assertEqual(run["runs"][1]["excluded"], {})
        self.assert_no_key()

    def test_expired_page_token_restarts_only_that_search(self):
        server = self.server()
        server.failures = [None, http_error(403, "quotaExceeded")]
        self.run_once(server)
        server = self.server()
        server.failures = [http_error(400, "invalidPageToken")]
        run, _, problem = self.run_once(server)
        self.assertIsNone(problem)
        self.assertEqual((run["search_results"], run["candidates"]), (7, 5))

    def test_stop_during_details_skips_finished_searches(self):
        server = self.server()
        server.failures = [None] * 5 + [http_error(500)] * 4
        run, _, _ = self.run_once(server)
        self.assertEqual(run["resume_from"], "상세 조회 5개부터")
        server = self.server()
        self.run_once(server)
        self.assertEqual((server.count("search"), server.count("videos")), (0, 1))

    def test_killed_run_is_recorded(self):
        with self.assertRaises(MemoryError):
            self.run_once(mock.Mock(client=mock.Mock(side_effect=MemoryError)))
        run, _, _ = self.run_once(self.server())
        self.assertEqual([item["result"] for item in run["runs"]], ["중간에 끊김", "완료"])

    def test_exclusions_are_counted_with_reasons(self):
        server = self.server(v1=video(1, duration="PT3M1S"), v2=video(2, description="협찬 받았습니다"), v3=None,
                             v4=video(4, duration="P0D"), v5=video(5, duration="PT3M"))
        run, _, _ = self.run_once(server)
        self.assertEqual(run["excluded"], {"180초 초과": 1, "광고·먹방 낱말": 1, "상세 정보 없음": 1, "길이를 모름": 1})
        self.assertEqual(self.ids("candidates"), [vid(5)])
        self.assertEqual({row["주소"][-11:]: row["분류"] for row in self.table("sample")},
                         {vid(2): trend.AD_LABEL, vid(5): None})
        self.assertNotIn("쇼츠입니다", collector.show(run, self.root))
        self.assertIn("확정하지 않았습니다", collector.show(run, self.root))

    def answer(self, name, number, **answers):
        path = self.root / f"{START}_{END}" / f"{name}.csv"
        rows = read_csv(path)
        for row in rows:
            if row["주소"].endswith(vid(number)):
                row.update(answers)
        write_csv(path, list(rows[0]), rows)

    def test_people_answers_survive_and_ai_videos_leave_candidates(self):
        self.run_once(self.server())
        self.answer("candidates", 1, AI표시="있음", 메모="설명에 표시")
        self.answer("candidates", 2, 선택="예", 인스타그램="같은 메뉴 2개")
        self.answer("sample", 3, 분류="가짜전")
        for refresh in (False, True, False):
            self.run_once(self.server(), refresh=refresh)
            self.assertNotIn(vid(1), self.ids("candidates"))
            row, = self.table("excluded")
            self.assertEqual((row["제외이유"], row["메모"]), ("AI 제작 표시", "설명에 표시"))
            chosen = next(row for row in self.table("candidates") if row["주소"].endswith(vid(2)))
            self.assertEqual((chosen["선택"], chosen["인스타그램"]), ("예", "같은 메뉴 2개"))
            self.assertEqual([r["분류"] for r in self.table("sample") if r["주소"].endswith(vid(3))], ["가짜전"])

    def test_answers_survive_when_second_table_cannot_be_written(self):
        self.run_once(self.server())
        self.answer("candidates", 1, AI표시="있음")
        real = write_csv

        def locked(path, *args):
            if path.name == "excluded.csv":
                raise ValueError("엑셀에서 열려 있음")
            real(path, *args)

        with mock.patch.object(collector, "write_csv", locked):
            _, _, problem = self.run_once(self.server())
        self.assertIn("엑셀", problem)
        self.run_once(self.server())
        self.assertEqual(self.ids("excluded"), [vid(1)])

    def run_main(self, server):
        """명령을 그대로 돌려 (종료 코드, 화면에 나온 글)을 돌려준다."""
        out = io.TextIOWrapper(io.BytesIO(), encoding="utf-8")
        today = mock.Mock(date=lambda: date(2026, 12, 28), isoformat=lambda: "2026-12-28T09:00:00+09:00")
        defaults = (self.root, False, {})
        with mock.patch.object(collector, "now_kst", return_value=today), \
                mock.patch.object(collector, "load_settings", return_value=SETTINGS), \
                mock.patch.object(collector, "read_key", return_value=KEY), \
                mock.patch.object(collector, "YouTube", lambda key: server.client()), \
                mock.patch.object(collector.collect, "__defaults__", defaults), \
                contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            code = collector.main(["--base-date", str(END)])
        out.flush()
        return code, out.buffer.getvalue().decode()

    def test_table_problems_are_explained_on_screen(self):
        path = self.root / f"{START}_{END}" / "candidates.csv"
        self.assertEqual(self.run_main(self.server())[0], 0)
        good = path.read_bytes()
        self.answer("candidates", 1, AI표시="있슴")
        typo = path.read_bytes()
        for content, words in ((typo, "있슴"), (good.decode("utf-8-sig").encode("cp949"), "CSV UTF-8")):
            path.write_bytes(content)
            code, text = self.run_main(FakeServer())
            self.assertEqual(code, 1)
            self.assertIn(words, text)
            self.assertIn("표 만들기부터", text)
            run = json.loads((path.parent / "run.json").read_text(encoding="utf-8"))
            self.assertEqual((run["finished"], run["resume_from"]), (False, "표 만들기부터"))
        path.write_bytes(good)
        real = sns_youtube.save_atomic

        def locked(target, raw):
            if target == path:
                raise PermissionError
            real(target, raw)

        with mock.patch.object(sns_youtube, "save_atomic", locked):
            code, text = self.run_main(FakeServer())
        self.assertEqual(code, 1)
        self.assertIn("엑셀에서 열려 있으면", text)
        code, text = self.run_main(FakeServer())
        self.assertEqual(code, 0)
        self.assertIn("검수할 후보 5개", text)

    def test_settings_can_change_until_something_is_collected(self):
        server = self.server()
        server.failures = [http_error(403, "accessNotConfigured")]
        self.run_once(server)
        server = self.server()
        run, _, _ = self.run_once(server, settings={**SETTINGS, "queries": ["가짜찜"]})
        self.assertEqual({params["q"] for name, params, _ in server.requests if name == "search"}, {"가짜찜"})
        self.assertEqual(len(run["runs"]), 2)

    def test_contact_line_is_not_an_ad(self):
        words = {"협찬 문의: a@example.com": [], "광고/협찬 및 공구 문의 환영": [], "협찬받은 제품입니다. 협찬 문의": ["협찬"],
                 "이 영상은 협찬입니다\n문의는 메일로": ["협찬"]}
        for text, expected in words.items():
            with self.subTest(text):
                self.assertEqual(collector.details(video(1, description=text), ["광고", "협찬"])["ad_words"], expected)

    def test_reviewed_videos_are_not_new_candidates(self):
        folder = self.root / "sns"
        (folder / "approved").mkdir(parents=True)
        (folder / "approved/review-metadata.json").write_text(json.dumps(
            [{"source": "YouTube", "source_id": vid(1)}, {"source": "Instagram", "source_id": vid(2)}]), encoding="utf-8")
        (folder / "excluded-ai.json").write_text(json.dumps([{"source": "YouTube", "source_id": vid(3)}]), encoding="utf-8")
        run, _, _ = self.run_once(self.server(), reviewed=collector.load_reviewed(folder))
        self.assertEqual(run["excluded"], {"이미 검수한 영상": 1, "AI 제작 표시": 1})
        self.assertEqual(collector.load_reviewed(self.root / "none"), {})

    def test_changed_settings_need_refresh(self):
        self.run_once(self.server())
        changed = {**SETTINGS, "queries": ["가짜전"]}
        server = self.server()
        run, folder, problem = self.run_once(server, settings=changed)
        self.assertEqual((problem, server.requests, run["settings"]), (None, [], SETTINGS))
        self.assertIn("--refresh", collector.show(run, folder))
        run, folder, _ = self.run_once(self.server(), settings=changed, refresh=True)
        self.assertEqual(run["settings"], changed)
        self.assertNotIn("--refresh", collector.show(run, folder))

    def test_automatic_ad_label_follows_words_but_people_labels_stay(self):
        server = self.server(v1=video(1, description="협찬 아님"), v2=video(2, description="협찬"))
        self.run_once(server)
        self.answer("sample", 2, 분류=trend.NO_LABEL)
        self.answer("sample", 3, 분류=trend.AD_LABEL)
        for settings, first in ((SETTINGS, trend.AD_LABEL), ({**SETTINGS, "ad_words": []}, None)):
            for refresh in (True, False):
                self.run_once(server, settings=settings, refresh=refresh)
                labels = {row["주소"][-11:]: row["분류"] for row in self.table("sample")}
                self.assertEqual([labels[vid(number)] for number in (1, 2, 3)], [first, trend.NO_LABEL, trend.AD_LABEL])

    def test_page_token_refused_again_stops(self):
        server = self.server()
        server.failures = [None, http_error(400, "invalidPageToken"), None, http_error(400, "invalidPageToken")]
        _, _, problem = self.run_once(server)
        self.assertIn("invalidPageToken", problem)
        self.assertEqual(len(server.requests), 4)

    def test_video_missing_once_stays_a_candidate(self):
        server = self.server()
        server.failures = [None] * 5 + [b'{"kind": "youtube#videoListResponse", "items": []}']
        run, _, _ = self.run_once(server)
        self.assertEqual(run["candidates"], 5)

    def test_broken_video_info_does_not_block_the_period(self):
        broken = video(1)
        del broken["snippet"]["channelId"]
        run, _, problem = self.run_once(self.server(v1=broken))
        self.assertIsNone(problem)
        self.assertEqual((run["candidates"], run["excluded"]), (4, {"상세 정보를 읽지 못함": 1}))

    def test_ad_word_in_decomposed_korean_is_found(self):
        text = unicodedata.normalize("NFD", "협찬 받음")
        self.assertNotIn("협찬", text)
        run, _, _ = self.run_once(self.server(v1=video(1, description=text)))
        self.assertEqual(run["excluded"], {"광고·먹방 낱말": 1})

    def test_sample_goes_into_trend_report(self):
        self.run_once(self.server(v2=video(2, description="협찬")))
        self.answer("sample", 3, 분류="가짜전")
        sheets = trend.read_sample_csv(self.root / f"{START}_{END}" / "sample.csv")
        config = {"menus": [{"name": "가짜전", "label": "가짜전", "search": "없는말"}],
                  "candidates": [{"name": "가짜전", "menu": "가짜전", "source_id": vid(3), "video_checked": True}]}
        text = trend.report(sheets, config, END)
        self.assertIn("영상 5개", text)
        self.assertIn("광고·먹방 표기 1개", text)
        self.assertRegex(text, rf"\| 가짜전 \| {vid(3)} \| 보류 \| 채널 1곳")

    def test_command_line(self):
        out = io.TextIOWrapper(io.BytesIO(), encoding="utf-8")
        today = date(2026, 12, 28)
        with mock.patch.object(collector, "now_kst", return_value=mock.Mock(date=lambda: today)), \
                contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            self.assertEqual(collector.main(["--base-date", "2026-12-27", "--dry-run"]), 0)
            for wrong in (["--base-date", "2026-12-28"], ["--base-date", "2026-12-27", "--days", "0"]):
                with self.assertRaises(SystemExit):
                    collector.main(wrong)
        out.flush()
        self.assertIn("2026-12-21 ~ 2026-12-27", out.buffer.getvalue().decode())


class CheckTest(Folder):
    def originals(self, *rows):
        path = self.root / "originals.csv"
        write_csv(path, checker.INPUT, [
            {"source": "YouTube", "source_id": vid(1), "title": "가짜전", "video_url": "https://youtu.be/x",
             "is_video_active": "true", "is_trending": "false", **row} for row in rows])
        return checker.read_originals(path)

    def check(self, server, originals, label=END):
        rows, folder, problem = checker.check(originals, label, server.client, self.root / "check")
        return {row["원본"]: row for row in rows}, folder, problem

    def numbered(self, *numbers):
        return self.originals(*({"source_id": vid(number)} for number in numbers))

    def test_missing_from_normal_answer_is_gone(self):
        rows, _, problem = self.check(FakeServer(videos=[video(1), video(2, privacy="unlisted"), video(4, privacy="private")]),
                                      self.numbered(1, 2, 3, 4))
        self.assertIsNone(problem)
        self.assertEqual([rows[f"YouTube:{vid(n)}"]["점검결과"] for n in (1, 2, 3, 4)],
                         [checker.OK, checker.OK, checker.GONE, checker.GONE])
        self.assertEqual([rows[f"YouTube:{vid(n)}"]["링크_제안"] for n in (1, 3)], ["켜짐", "꺼짐"])
        self.assertTrue(rows[f"YouTube:{vid(3)}"]["확인시각"].endswith("+09:00"))

    def test_missing_once_but_found_again_is_normal(self):
        server = FakeServer(videos=[video(1)])
        server.failures = [b'{"kind": "youtube#videoListResponse", "items": []}']
        rows, _, _ = self.check(server, self.numbered(1))
        self.assertEqual(rows[f"YouTube:{vid(1)}"]["점검결과"], checker.OK)

    def test_failures_never_propose_a_change(self):
        cases = {"한도": [http_error(403, "quotaExceeded")], "시간 초과": [socket.timeout()] * 4,
                 "키": [http_error(400, "keyInvalid")], "두 번째 조회 실패": [None] + [http_error(500)] * 4}
        for number, (name, failures) in enumerate(cases.items(), 1):
            server = FakeServer()
            server.failures = failures
            rows, _, problem = self.check(server, self.numbered(1, 2), END + timedelta(days=number))
            with self.subTest(name):
                self.assertTrue(problem)
                self.assertEqual({row["점검결과"] for row in rows.values()}, {checker.UNKNOWN})
                self.assertEqual({row["링크_제안"] for row in rows.values()}, {"켜짐"})
        self.assert_no_key()

    def test_after_quota_nothing_more_is_called_and_rerun_checks_only_unknown(self):
        numbers = range(1, 121)
        server = FakeServer(videos=[video(number) for number in numbers])
        server.failures = [None, http_error(403, "quotaExceeded")]
        originals = self.numbered(*numbers)
        rows, _, _ = self.check(server, originals)
        self.assertEqual(server.count("videos"), 2)
        self.assertEqual(sum(row["점검결과"] == checker.OK for row in rows.values()), 50)
        server = FakeServer(videos=[video(number) for number in numbers])
        rows, _, problem = self.check(server, originals)
        self.assertIsNone(problem)
        self.assertEqual([len(params["id"].split(",")) for _, params, _ in server.requests], [50, 20])
        self.assertEqual({row["점검결과"] for row in rows.values()}, {checker.OK})

    def test_temporary_failure_does_not_stop_other_batches(self):
        server = FakeServer(videos=[video(number) for number in range(1, 61)])
        server.failures = [http_error(500)] * 4
        rows, _, _ = self.check(server, self.numbered(*range(1, 61)))
        self.assertEqual(sum(row["점검결과"] == checker.OK for row in rows.values()), 10)

    def test_instagram_and_broken_ids_are_not_sent(self):
        server = FakeServer()
        rows, _, _ = self.check(server, self.originals({"source": "Instagram", "source_id": "-Abc"},
                                                       {"source_id": "#NAME?"}))
        self.assertEqual(server.requests, [])
        self.assertEqual(rows["Instagram:-Abc"]["점검결과"], checker.MANUAL)
        self.assertEqual(rows["YouTube:#NAME?"]["점검결과"], checker.UNKNOWN)

    def test_bad_input_stops(self):
        for rows in ([{"source": "식품안전나라"}], [{"source_id": ""}], [{}, {}], [{"is_video_active": ""}], []):
            with self.subTest(rows=rows), self.assertRaises(ValueError):
                self.originals(*rows)

    def test_preview_and_trending_reminder(self):
        originals = self.originals({"is_trending": "true"}, {"source_id": vid(2), "title": "사라진 찜"})
        rows, folder, _ = self.check(FakeServer(videos=[video(1)]), originals)
        text = checker.show(list(rows.values()), originals, folder)
        self.assertIn("사라진 찜: 켜짐 -> 꺼짐", text)
        self.assertIn("인기 표시가 켜진 레시피 1개", text)
        self.assertIn("아직 아무것도 바꾸지 않았습니다", text)
        self.assertFalse((folder / "deactivate.sql").exists())

    def approve(self, folder, key, **answers):
        rows = read_csv(folder / "check.csv")
        for row in rows:
            if row["원본"] == key:
                row.update({"직접확인": checker.GONE, "확인자": "가짜 담당", "확인일": "2026-12-27", "승인": "끄기", **answers})
        write_csv(folder / "check.csv", checker.COLUMNS, rows)

    def make_sql(self):
        # 시험 결과가 돌리는 날짜에 따라 달라지지 않게 오늘을 고정한다.
        with mock.patch.object(checker, "now_kst", return_value=mock.Mock(date=lambda: date(2026, 12, 28))):
            return checker.make_sql(END, self.root / "check")

    def test_only_approved_links_get_sql(self):
        originals = self.originals({}, {"source_id": vid(2)}, {"source": "Instagram", "source_id": "a'b"})
        _, folder, _ = self.check(FakeServer(), originals)
        self.assertEqual(self.make_sql(), (None, []))
        self.approve(folder, f"YouTube:{vid(1)}")
        self.approve(folder, "Instagram:a'b")
        path, chosen = self.make_sql()
        sql = path.read_text(encoding="utf-8")
        self.assertEqual(len(chosen), 2)
        self.assertIn(f"('YouTube', '{vid(1)}')", sql)
        self.assertIn("('Instagram', 'a''b')", sql)
        self.assertNotIn(vid(2), sql)
        changed = re.findall(r"^(?:update|delete from|insert into) (\S+)", sql, re.MULTILINE)
        self.assertEqual(changed, ["sns_off", "public.recipe_social_metadata"])
        self.assertEqual(re.findall(r"^set (.+)$", sql, re.MULTILINE), ["is_video_active = false"])
        # 다시 점검하면 사람이 적은 칸은 남고, 전에 만든 SQL은 지워진다.
        rows, _, _ = self.check(FakeServer(), originals)
        self.assertEqual(rows[f"YouTube:{vid(1)}"]["승인"], "끄기")
        self.assertFalse(path.exists())
        # 사람이 확인한 인스타그램도 이제 바꿀 후보에 나온다.
        self.assertEqual(rows["Instagram:a'b"]["링크_제안"], "꺼짐")
        # 앞의 것을 끈 뒤 새 목록으로 이어서 하면 남은 승인만 들어간다.
        originals = self.originals({"is_video_active": "false"}, {"source": "Instagram", "source_id": "a'b"})
        self.check(FakeServer(), originals)
        self.assertEqual([video["source"] for video in self.make_sql()[1]], ["Instagram"])

    def test_person_who_sees_the_video_wins_over_the_api(self):
        originals = self.numbered(1)
        _, folder, _ = self.check(FakeServer(), originals)
        self.approve(folder, f"YouTube:{vid(1)}", 직접확인=checker.OK, 승인=None)
        rows, _, _ = self.check(FakeServer(), originals)
        self.assertEqual(rows[f"YouTube:{vid(1)}"]["링크_제안"], "켜짐")

    def test_incomplete_approval_makes_no_sql(self):
        originals = self.numbered(1, 2)
        _, folder, _ = self.check(FakeServer(videos=[video(2)]), originals)
        gone, normal = (f"YouTube:{vid(number)}" for number in (1, 2))
        for key, answers in ((gone, {"승인": "예"}), (gone, {"직접확인": None}), (gone, {"확인자": None}),
                             (gone, {"확인일": "어제"}), (gone, {"확인일": "2026-12-29"}), (normal, {})):
            self.approve(folder, gone)
            self.assertEqual(len(self.make_sql()[1]), 1)
            self.approve(folder, key, **answers)
            with self.subTest(key=key, answers=answers):
                with self.assertRaises(ValueError):
                    self.make_sql()
                self.assertFalse((folder / "deactivate.sql").exists())
            self.approve(folder, key, 직접확인=None, 확인자=None, 확인일=None, 승인=None)

    def test_typo_in_answer_stops_before_calling(self):
        originals = self.numbered(1)
        _, folder, _ = self.check(FakeServer(), originals)
        self.approve(folder, f"YouTube:{vid(1)}", 직접확인="비공개", 승인=None)
        server = FakeServer()
        with self.assertRaisesRegex(ValueError, "직접확인"):
            self.check(server, originals)
        self.assertEqual(server.requests, [])

    def test_unknown_result_cannot_be_approved(self):
        server = FakeServer()
        server.failures = [http_error(403, "quotaExceeded")]
        _, folder, _ = self.check(server, self.numbered(1))
        self.approve(folder, f"YouTube:{vid(1)}")
        with self.assertRaisesRegex(ValueError, "확인 불가"):
            self.make_sql()


if __name__ == "__main__":
    unittest.main()
