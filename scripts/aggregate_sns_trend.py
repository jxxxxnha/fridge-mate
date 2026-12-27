"""SNS 수집표(xlsx)를 메뉴별로 집계하고 인기 표시 기준을 넘는지 판정한다.

기준과 근거는 docs/SNS_인기_메뉴_기준.md에 있다. 표준 라이브러리만 쓰고 파일이나 DB에 쓰지 않는다.

    python scripts/aggregate_sns_trend.py 수집표.xlsx --base-date 2026-12-26 --compare
"""

import argparse
import json
import re
import sys
import unicodedata
import xml.etree.ElementTree as ET
import zipfile
from datetime import date, timedelta
from pathlib import Path
from statistics import median

from sns_youtube import id_from_url, read_csv


MENUS = Path(__file__).with_name("sns_trend_menus.json")
AD_LABEL = "광고·먹방 등 표기"
NO_LABEL = "기타·미분류"
WINDOW_DAYS = 30
MIN_CHANNELS = 10
MIN_RECENT_CHANNELS = 2
SENSITIVITY = [(3, 2), (5, 2), (7, 2), (9, 2), (10, 1), (10, 2), (10, 3), (13, 2), (20, 2), (30, 2)]

MAIN = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
REL_ID = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"


def read_xlsx(path):
    """시트 이름마다 첫 행을 머리글로 삼은 dict 목록을 돌려준다. 빈 칸은 None이다."""
    with zipfile.ZipFile(path) as book:
        shared = []
        if "xl/sharedStrings.xml" in book.namelist():
            for item in ET.fromstring(book.read("xl/sharedStrings.xml")).iter(MAIN + "si"):
                shared.append("".join(node.text or "" for node in item.iter(MAIN + "t")))
        targets = {rel.get("Id"): rel.get("Target").lstrip("/").removeprefix("xl/")
                   for rel in ET.fromstring(book.read("xl/_rels/workbook.xml.rels"))}
        sheets = {}
        for sheet in ET.fromstring(book.read("xl/workbook.xml")).iter(MAIN + "sheet"):
            rows = []
            for row in ET.fromstring(book.read("xl/" + targets[sheet.get(REL_ID)])).iter(MAIN + "row"):
                cells = {}
                for cell in row.iter(MAIN + "c"):
                    value = cell.findtext(MAIN + "v")
                    if cell.get("t") == "inlineStr":
                        value = "".join(node.text or "" for node in cell.iter(MAIN + "t"))
                    elif cell.get("t") == "s":
                        value = shared[int(value)]
                    # 자음과 모음이 풀린 한글(NFD)이 섞여 있어 합친다. 그대로 두면 제목 검색에서 빠진다.
                    cells[re.match("[A-Z]+", cell.get("r")).group()] = value and unicodedata.normalize("NFC", value)
                rows.append(cells)
            header = rows[0] if rows else {}
            sheets[sheet.get("name")] = [
                {name: cells.get(column) or None for column, name in header.items()} for cells in rows[1:]]
        return sheets


def read_sample_csv(path):
    """collect_sns_candidates.py가 만든 sample.csv를 '전체 표본' 시트처럼 읽는다."""
    rows = read_csv(path, ("원본행", "분류", "주소", "제목", "채널", "채널ID", "게시일_KST", "조회수", "좋아요", "댓글"))
    return {"전체 표본": [{**row, "영상ID": id_from_url(row["주소"])} for row in rows]}


def to_int(value):
    return None if value is None else int(float(value))


def load_videos(sheets):
    """전체 표본을 영상 ID로 중복 제거하고 채널 ID를 붙인다. (영상 목록, 지운 중복 수)를 돌려준다."""
    evidence = {row["원본행"]: row for row in sheets.get("근거 영상", [])}
    ids_by_name = {}
    for row in [*evidence.values(), *sheets["전체 표본"]]:
        if row.get("채널ID"):
            ids_by_name.setdefault(row["채널"], set()).add(row["채널ID"])
    videos = {}
    duplicates = 0
    for row in sheets["전체 표본"]:
        video_id = row["영상ID"]
        if not video_id:
            raise ValueError(f"영상ID가 없습니다: 원본행 {row['원본행']}")
        label = row["분류"] or NO_LABEL
        if video_id in videos:
            if videos[video_id]["label"] != label:
                raise ValueError(f"같은 영상의 분류가 서로 다릅니다: {video_id}")
            duplicates += 1
            continue
        proof = evidence.get(row["원본행"])
        if proof and proof["제목"] != row["제목"]:
            raise ValueError(f"근거 영상과 전체 표본의 제목이 다릅니다: 원본행 {row['원본행']}")
        channel_id = row.get("채널ID") or (proof and proof["채널ID"])
        if not channel_id and len(ids_by_name.get(row["채널"], ())) == 1:
            channel_id = next(iter(ids_by_name[row["채널"]]))
        day = row["게시일_KST"]
        videos[video_id] = {
            "id": video_id, "row": row["원본행"], "label": label, "title": row["제목"] or "",
            # 채널 ID가 없는 행은 채널명으로 센다. 이름이 바뀌거나 겹치면 틀릴 수 있어 따로 표시한다.
            "channel": channel_id or f"이름:{row['채널']}",
            "day": date.fromisoformat(day[:10]) if day else None,
            "views": to_int(row["조회수"]), "likes": to_int(row["좋아요"]), "comments": to_int(row["댓글"]),
        }
    return list(videos.values()), duplicates


def in_period(videos, base, days, skip=0):
    """기준일에서 skip일 전에 끝나는 days일 동안 올라온 영상. 게시일을 모르면 넣지 않는다."""
    end = base - timedelta(days=skip)
    start = end - timedelta(days=days - 1)
    return [video for video in videos if video["day"] and start <= video["day"] <= end]


def split_menu(menu, videos):
    """메뉴로 확정한 영상과, 제목은 맞지만 아직 사람이 나누지 않은 영상을 돌려준다."""
    blank = r"[\s\u200b-\u200f\u2060\ufeff]"  # 눈에 안 보이는 글자도 지우고 찾는다
    included = set(menu.get("include", []))
    excluded = menu.get("exclude", {})
    confirmed, unsorted = [], []
    for video in videos:
        if video["label"] == AD_LABEL or video["id"] in excluded:
            continue
        if video["id"] in included or (menu.get("label") and video["label"] == menu["label"]):
            confirmed.append(video)
        elif video["label"] == NO_LABEL and re.search(menu["search"], re.sub(blank, "", video["title"])):
            unsorted.append(video)
    return confirmed, unsorted


def channels(videos):
    return len({video["channel"] for video in videos})


def rate(videos, key):
    """조회수 대비 비율의 중앙값. 조회수가 0이거나 어느 한쪽이 비공개인 영상은 뺀다."""
    values = [video[key] / video["views"] for video in videos if video["views"] and video[key] is not None]
    return median(values) if values else None


def summarize(menu, videos, base):
    confirmed, unsorted = split_menu(menu, in_period(videos, base, WINDOW_DAYS))
    views = [video["views"] for video in confirmed if video["views"] is not None]
    recent = in_period(confirmed, base, 7)
    return {
        "name": menu["name"], "videos": len(confirmed), "channels": channels(confirmed),
        "max_channels": channels(confirmed + unsorted),
        "max_recent_channels": channels(in_period(confirmed + unsorted, base, 7)),
        "recent": len(recent), "recent_channels": channels(recent),
        "previous": len(in_period(confirmed, base, 7, skip=7)),
        "median_views": median(views) if views else None, "max_views": max(views, default=None),
        "like_rate": rate(confirmed, "likes"), "comment_rate": rate(confirmed, "comments"),
        "no_rate": sum(not video["views"] or video["likes"] is None or video["comments"] is None
                       for video in confirmed),
        "by_name": len({v["channel"] for v in confirmed if v["channel"].startswith("이름:")}),
        "ids": [video["id"] for video in confirmed], "unsorted_ids": [video["id"] for video in unsorted],
    }


def passes(result, min_channels=MIN_CHANNELS, min_recent=MIN_RECENT_CHANNELS):
    return result["channels"] >= min_channels and result["recent_channels"] >= min_recent


def status(result):
    """확인 필요: 아직 나누지 않은 영상까지 더하면 기준을 넘을 수 있어 사람이 봐야 한다."""
    if passes(result):
        return "넘음"
    could_pass = (result["max_channels"] >= MIN_CHANNELS
                  and result["max_recent_channels"] >= MIN_RECENT_CHANNELS)
    return "확인 필요" if could_pass else "못 넘음"


def judge(candidate, result):
    """후보의 인기 표시를 켤지 정하고 이유를 붙인다."""
    reasons = []
    if result["channels"] < MIN_CHANNELS:
        reasons.append(f"채널 {result['channels']}곳으로 하한 {MIN_CHANNELS}곳에 못 미침")
    if result["recent_channels"] < MIN_RECENT_CHANNELS:
        reasons.append(f"최근 7일 채널 {result['recent_channels']}곳으로 하한 {MIN_RECENT_CHANNELS}곳에 못 미침")
    if candidate.get("video_checked") is not True:
        reasons.append(candidate.get("note") or "대표 영상과 AI 제작 표시를 확인하지 않음")
    return ("보류" if reasons else "켬"), reasons


def check_labels(menus, videos):
    """모르는 분류 이름은 조용히 빠지지 않게 멈춘다."""
    known = {menu.get("label") for menu in menus} | {AD_LABEL, NO_LABEL}
    unknown = sorted({video["label"] for video in videos} - known)
    if unknown:
        raise ValueError(f"메뉴 설정에 없는 분류입니다: {', '.join(unknown)}")


def compare(sheets, results, videos):
    """'선정 10'과 '근거 영상'에 적힌 기존 집계와 다른 점을 돌려준다."""
    differences = []
    by_name = {result["name"]: result for result in results}
    columns = {"채널": "channels", "영상": "videos", "최근7일": "recent", "직전7일": "previous",
               "중앙조회": "median_views", "최고조회": "max_views"}
    for row in sheets["선정 10"]:
        result = by_name.get(row["메뉴군"])
        if result is None:
            differences.append(f"{row['메뉴군']}: 메뉴 설정에 없음")
            continue
        for column, key in columns.items():
            if row[column] is None or result[key] is None or float(row[column]) != float(result[key]):
                differences.append(f"{row['메뉴군']} {column}: 기존 {row[column]}, 다시 계산 {result[key]}")
    labels = {row["메뉴군"] for row in sheets["선정 10"]}
    old = {(row["원본행"], row["메뉴군"]) for row in sheets["근거 영상"]}
    new = {(video["row"], video["label"]) for video in videos if video["label"] in labels}
    differences += [f"원본행 {row} {label}: 한쪽 시트에만 있음" for row, label in sorted(old ^ new)]
    return differences


def show(value, percent=False):
    if value is None:
        return "미확인"
    return f"{value * 100:.2f}%" if percent else f"{value:,.10g}"


def table(header, rows):
    return "\n".join(["| " + " | ".join(header) + " |", "|" + "---|" * len(header)]
                     + ["| " + " | ".join(map(str, row)) + " |" for row in rows])


def report(sheets, config, base, with_compare=False):
    videos, duplicates = load_videos(sheets)
    check_labels(config["menus"], videos)
    period = in_period(videos, base, WINDOW_DAYS)
    results = [summarize(menu, videos, base) for menu in config["menus"]]
    by_name = {result["name"]: result for result in results}
    start = base - timedelta(days=WINDOW_DAYS - 1)
    review = base + timedelta(days=WINDOW_DAYS)
    parts = [
        f"## 표본\n\n- 기간: {start} ~ {base} (한국 날짜, {WINDOW_DAYS}일)\n"
        f"- 영상 {len(period)}개. 중복 {duplicates}개, 기간 밖이거나 게시일을 모르는 {len(videos) - len(period)}개를 뺌\n"
        f"- 최근 7일 {len(in_period(videos, base, 7))}개, 직전 7일 {len(in_period(videos, base, 7, skip=7))}개\n"
        f"- 광고·먹방 표기 {sum(video['label'] == AD_LABEL for video in period)}개는 메뉴 집계에서 뺌\n"
        "- 릴스: 미확인",
        "## 메뉴별 집계\n\n" + table(
            ["메뉴", "영상", "채널", "최대 채널", "최근 7일 영상(채널)", "직전 7일 영상", "조회수 중앙값",
             "조회수 최댓값", "좋아요율", "댓글률", "반응률 계산에서 빠진 영상", "채널명으로 센 채널", "기준"],
            [[r["name"], r["videos"], r["channels"], r["max_channels"],
              f"{r['recent']}({r['recent_channels']})", r["previous"], show(r["median_views"]),
              show(r["max_views"]), show(r["like_rate"], True), show(r["comment_rate"], True),
              r["no_rate"], r["by_name"], status(r)] for r in results]),
    ]
    rows = []
    for candidate in config["candidates"]:
        result = by_name[candidate["menu"]]
        decision, reasons = judge(candidate, result)
        rows.append([candidate["name"], candidate["source_id"] or "미확인", decision,
                     ". ".join(reasons) or "기준을 모두 넘음", review,
                     ", ".join(result["ids"]) or "없음", ", ".join(result["unsorted_ids"]) or "없음"])
    parts.append("## 후보 판정\n\n" + table(
        ["후보", "대표 영상 ID", "인기 표시", "이유", "재평가 날짜", "근거 영상 ID", "확인 필요 영상 ID"], rows))
    parts.append("## 하한을 바꿨을 때 기준을 넘는 메뉴\n\n" + table(
        ["30일 채널 하한", "최근 7일 채널 하한", "넘는 메뉴"],
        [[low, recent, ", ".join(r["name"] for r in results if passes(r, low, recent)) or "없음"]
         for low, recent in SENSITIVITY]))
    if with_compare:
        differences = compare(sheets, results, videos)
        parts.append("## 기존 집계와 비교\n\n" + (
            "\n".join(f"- {line}" for line in differences) or "차이 없음"))
    return "\n\n".join(parts)


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("xlsx", type=Path, help="'전체 표본' 시트가 있는 수집표나 새 수집의 sample.csv")
    parser.add_argument("--base-date", type=date.fromisoformat, required=True, help="기간의 마지막 날 (YYYY-MM-DD)")
    parser.add_argument("--menus", type=Path, default=MENUS, help="메뉴를 묶는 설정 파일")
    parser.add_argument("--compare", action="store_true", help="'선정 10', '근거 영상' 시트의 기존 집계와 비교")
    args = parser.parse_args()
    sys.stdout.reconfigure(encoding="utf-8")
    config = json.loads(args.menus.read_text(encoding="utf-8"))
    sheets = read_sample_csv(args.xlsx) if args.xlsx.suffix.lower() == ".csv" else read_xlsx(args.xlsx)
    print(report(sheets, config, args.base_date, args.compare))


if __name__ == "__main__":
    main()
