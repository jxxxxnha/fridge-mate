"""한 주 동안 올라온 유튜브 영상을 검색어로 모아 검수할 후보 표를 만든다 (#295).

DB에 연결하지 않고 레시피를 공개하지도 않는다. 실행법은 docs/SNS_수집_점검_가이드.md에 있다.

    python scripts/collect_sns_candidates.py --base-date 2027-01-03
"""

import argparse
import re
import sys
import unicodedata
from collections import Counter
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path

from aggregate_sns_trend import AD_LABEL
from sns_youtube import (BATCH, KST, ORDERS, OUTPUT, VIDEO_ID, WATCH_URL, ApiError, PageTokenError, YouTube, batches,
                         id_from_url, keep_answers, load_json, now_kst, read_key, save_json, write_csv)


HERE = Path(__file__).resolve().parent
CONFIG = HERE / "sns_collect_config.json"
MENUS = HERE / "sns_trend_menus.json"
REVIEWED = HERE.parent / "supabase/seed-data/sns"
SEARCHES_PER_DAY = 100  # search.list는 다른 요청과 따로 하루 100번이다 (2026-12-27 확인)
TARGET = "5~10개"

AI_MARKS = ("미확인", "있음", "없음")
INFO = ["주소", "제목", "채널", "채널ID", "게시일_KST", "초", "조회수", "좋아요", "댓글", "검색어"]
ANSWERS = ["AI표시", "인스타그램", "선택", "메모"]
SAMPLE = ["원본행", "분류", *INFO]
# "광고/협찬 문의: 메일 주소"는 연락처일 뿐이라 광고 낱말을 찾기 전에 지운다.
CONTACT = re.compile(r"(?:광고|협찬|공구|제휴|협업|비즈니스|및|[ \t/·,&|+])+문의")


def load_settings(config_path=CONFIG, menus_path=MENUS):
    """설정을 읽고, #291 후보의 메뉴 이름을 검색어에 더한다."""
    config = load_json(config_path)
    menus = [candidate["menu"] for candidate in load_json(menus_path)["candidates"]]
    if not isinstance(config, dict) or config.keys() != {"queries", "orders", "max_pages", "max_seconds", "ad_words"}:
        raise ValueError(f"설정 이름이 빠졌거나 잘못됐습니다: {config_path}")
    for name in ("queries", "orders", "ad_words"):
        values = config[name]
        if (not isinstance(values, list) or len(set(map(str, values))) != len(values)
                or not all(isinstance(value, str) and value.strip() == value != "" for value in values)):
            raise ValueError(f"{name}는 겹치지 않는 글자 목록이어야 합니다")
    if not config["queries"] or any("," in query for query in config["queries"]):
        raise ValueError("queries는 비울 수 없고 쉼표를 넣을 수 없습니다")
    if not config["orders"] or not set(config["orders"]) <= ORDERS.keys():
        raise ValueError(f"orders에는 {', '.join(ORDERS)}만 넣을 수 있습니다")
    # videoDuration=short가 4분 미만만 주므로 그보다 길게 잡으면 일부가 조용히 빠진다.
    for name, limit in (("max_pages", 10), ("max_seconds", 239)):
        if type(config[name]) is not int or not 1 <= config[name] <= limit:
            raise ValueError(f"{name}는 1~{limit} 사이 정수여야 합니다")
    return {**config, "queries": list(dict.fromkeys(config["queries"] + menus))}


def load_reviewed(folder=REVIEWED):
    """{영상 ID: 뺄 이유}. #288 검수 파일이 아직 없으면 비어 있다."""
    reviewed = {}
    for path in sorted(folder.glob("*/review-metadata.json")):
        for row in load_json(path):
            if row["source"] == "YouTube":
                reviewed[row["source_id"]] = "이미 검수한 영상"
    if (folder / "excluded-ai.json").exists():
        for row in load_json(folder / "excluded-ai.json"):
            if row["source"] == "YouTube":
                reviewed[row["source_id"]] = "AI 제작 표시"
    return reviewed


def seconds(value):
    """PT1M5S를 65로 바꾼다. 예정된 생방송(P0D)처럼 길이를 모르면 None이다."""
    match = re.fullmatch(r"P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?", value or "")
    if not match:
        return None
    days, hours, minutes, rest = (int(part or 0) for part in match.groups())
    return ((days * 24 + hours) * 60 + minutes) * 60 + rest or None


def utc(moment):
    return moment.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def details(item, ad_words):
    snippet, stats = item["snippet"], item.get("statistics", {})
    # 자음과 모음이 풀린 한글(NFD)이 섞여 있으면 낱말을 놓친다.
    text = unicodedata.normalize(
        "NFC", f"{snippet['title']} {snippet.get('description', '')} {' '.join(snippet.get('tags', []))}")
    published = datetime.fromisoformat(snippet["publishedAt"].replace("Z", "+00:00"))
    return {
        "title": snippet["title"], "channel": snippet["channelTitle"], "channel_id": snippet["channelId"],
        "published": published.astimezone(KST).strftime("%Y-%m-%d %H:%M"),
        "seconds": seconds(item["contentDetails"].get("duration")),
        # 숨긴 수치는 응답에 없다. 0으로 채우지 않는다.
        **{name: int(stats[key]) if key in stats else None
           for name, key in (("views", "viewCount"), ("likes", "likeCount"), ("comments", "commentCount"))},
        "ad_words": [word for word in ad_words if word in CONTACT.sub(" ", text)],
    }


def new_state(start, end, settings):
    jobs = [{"query": query, "order": order, "pages": 0, "next": None, "done": False, "ids": []}
            for query in settings["queries"] for order in settings["orders"]]
    return {"start": str(start), "end": str(end), "settings": settings, "jobs": jobs, "videos": {}, "runs": []}


def open_state(path, start, end, settings, refresh):
    fresh = new_state(start, end, settings)
    if not path.exists():
        return fresh
    state = load_json(path)
    if refresh:
        # 전에 찾은 영상은 남기고 검색과 상세 조회만 처음부터 다시 한다.
        videos = {video_id: {**video, "checked": False} for video_id, video in state["videos"].items()}
        return {**fresh, "videos": videos, "runs": state["runs"]}
    if not any(job["pages"] for job in state["jobs"]) and not state["videos"]:
        return {**fresh, "runs": state["runs"]}  # 키가 없어 멈춘 경우처럼 아직 모은 것이 없다
    # 그사이 설정이나 #291 후보가 바뀌어도, 이미 모으기 시작한 기간은 그때 설정으로 끝낸다.
    return state


def search(state, client, save):
    """끝나지 않은 검색만 이어서 한다. 한 쪽을 받을 때마다 저장한다."""
    first = datetime.combine(date.fromisoformat(state["start"]), time(), KST)
    last = datetime.combine(date.fromisoformat(state["end"]) + timedelta(days=1), time(), KST)
    for job in state["jobs"]:
        restarted = False
        while not job["done"]:
            params = {"part": "snippet", "type": "video", "videoDuration": "short", "maxResults": BATCH,
                      "q": job["query"], "order": job["order"], "regionCode": "KR", "relevanceLanguage": "ko",
                      # 경계 시각이 포함되는지 문서에 없어 1초 넓게 묻고, 게시일로 다시 거른다.
                      "publishedAfter": utc(first - timedelta(seconds=1)), "publishedBefore": utc(last)}
            if job["next"]:
                params["pageToken"] = job["next"]
            try:
                page = client().get("search", **params)
            except PageTokenError:
                if not job["next"] or restarted:
                    raise
                restarted = True
                job.update(pages=0, next=None, ids=[])
                continue
            for item in page["items"]:
                found = item["id"] if isinstance(item.get("id"), dict) else {}
                video_id = found.get("videoId")
                if found.get("kind") != "youtube#video" or not VIDEO_ID.fullmatch(video_id or ""):
                    continue
                job["ids"].append(video_id)
                video = state["videos"].setdefault(video_id, {"queries": [], "checked": False, "detail": None})
                if job["query"] not in video["queries"]:
                    video["queries"].append(job["query"])
            job["pages"] += 1
            job["next"] = page.get("nextPageToken")
            job["done"] = not job["next"] or job["pages"] >= state["settings"]["max_pages"]
            save()


def look_up(state, client, save):
    waiting = [video_id for video_id, video in state["videos"].items() if not video["checked"]]
    for ids in batches(waiting):
        found = client().videos(ids, "snippet,contentDetails,statistics")
        for video_id in ids:
            item = found.get(video_id)
            try:
                detail, broken = details(item, state["settings"]["ad_words"]) if item else None, False
            except (KeyError, TypeError, ValueError, AttributeError):
                detail, broken = None, True  # 한 영상 때문에 그 기간 전체가 멈추지 않게 이유를 남기고 뺀다
            state["videos"][video_id].update(checked=True, detail=detail, broken=broken)
        save()


def exclusion(video_id, state, reviewed, ai_mark):
    """후보에서 뺄 첫 번째 이유. 없으면 None이다."""
    detail = state["videos"][video_id]["detail"]
    if state["videos"][video_id].get("broken"):
        return "상세 정보를 읽지 못함"
    if detail is None:
        return "상세 정보 없음 (비공개·삭제)"
    if ai_mark == "있음":
        return "AI 제작 표시"
    if video_id in reviewed:
        return reviewed[video_id]
    if not state["start"] <= detail["published"][:10] <= state["end"]:
        return "기간 밖"
    if detail["seconds"] is None:
        return "길이를 모름"
    if detail["seconds"] > state["settings"]["max_seconds"]:
        return f"{state['settings']['max_seconds']}초 초과"
    if detail["ad_words"]:
        return f"광고·먹방 낱말 ({', '.join(detail['ad_words'])})"
    return None


def read_answers(folder, state):
    """사람이 표에 적은 칸을 state에 옮긴다. 표를 쓰다 멈춰도 적은 내용이 없어지지 않는다."""
    answers = {id_from_url(url): row for name in ("excluded.csv", "candidates.csv")
               for url, row in keep_answers(folder / name, "주소", ANSWERS).items()}
    labels = {id_from_url(url): row["분류"]
              for url, row in keep_answers(folder / "sample.csv", "주소", ["분류"]).items()}
    wrong = {row["AI표시"] for row in answers.values()} - {None, *AI_MARKS}
    if wrong:
        raise ValueError(f"AI표시에는 {', '.join(AI_MARKS)}만 적을 수 있습니다: {', '.join(sorted(wrong))}")
    for video_id, video in state["videos"].items():
        video["answer"] = answers.get(video_id) or video.get("answer") or {}
        # 스크립트가 붙인 광고 표기는 사람이 적은 분류로 보지 않는다. 낱말 설정이 바뀌면 다시 정한다.
        if video_id in labels and not (video.get("auto_ad") and labels[video_id] == AD_LABEL):
            video["label"] = labels[video_id]


def write_tables(folder, state, reviewed):
    """후보, 제외, 인기 집계용 표를 만든다."""
    candidates, excluded, sample = [], [], []
    ordered = sorted(state["videos"].items(), key=lambda pair: (-((pair[1]["detail"] or {}).get("views") or 0), pair[0]))
    for video_id, video in ordered:
        detail = video["detail"]
        answer = video["answer"]
        info = {"주소": WATCH_URL + video_id, "검색어": ", ".join(video["queries"])}
        if detail:
            info |= {"제목": detail["title"], "채널": detail["channel"], "채널ID": detail["channel_id"],
                     "게시일_KST": detail["published"], "초": detail["seconds"], "조회수": detail["views"],
                     "좋아요": detail["likes"], "댓글": detail["comments"]}
        reason = exclusion(video_id, state, reviewed, answer.get("AI표시"))
        row = {**info, **answer, "AI표시": answer.get("AI표시") or "미확인", "제외이유": reason}
        (excluded if reason else candidates).append(row)
        if (detail and state["start"] <= detail["published"][:10] <= state["end"]
                and detail["seconds"] and detail["seconds"] <= state["settings"]["max_seconds"]):
            video["auto_ad"] = not video.get("label") and bool(detail["ad_words"])
            sample.append({**info, "원본행": len(sample) + 1,
                           "분류": AD_LABEL if video["auto_ad"] else video.get("label")})
    write_csv(folder / "candidates.csv", [*INFO, *ANSWERS], candidates)
    write_csv(folder / "excluded.csv", ["제외이유", *INFO, *ANSWERS], excluded)
    write_csv(folder / "sample.csv", SAMPLE, sample)
    return {"candidates": len(candidates),
            "excluded": dict(Counter(row["제외이유"].split(" (")[0] for row in excluded).most_common())}


def resume_point(state):
    for number, job in enumerate(state["jobs"], 1):
        if not job["done"]:
            return (f"검색 {number}/{len(state['jobs'])} '{job['query']}' {ORDERS[job['order']]} "
                    f"{job['pages'] + 1}쪽부터")
    waiting = sum(not video["checked"] for video in state["videos"].values())
    return f"상세 조회 {waiting}개부터" if waiting else None


def progress(state):
    """지금까지의 검색 건수, 중복 수, 이어서 할 곳. 실행마다 남긴다."""
    found = [video_id for job in state["jobs"] for video_id in job["ids"]]
    return {"search_results": len(found), "duplicates": len(found) - len(set(found)),
            "videos": len(state["videos"]), "resume_from": resume_point(state)}


def record(state, settings):
    """실행 기록 파일의 내용. 맨 위는 마지막 상태이고 runs에는 실행마다의 숫자가 있다."""
    last = state["runs"][-1]
    return {
        "period": {"timezone": "Asia/Seoul", "from": f"{state['start']}T00:00:00+09:00",
                   "to": f"{state['end']}T23:59:59+09:00"},
        "finished": last["resume_from"] is None, **progress(state), "resume_from": last["resume_from"],
        "candidates": last["candidates"], "excluded": last["excluded"],
        "settings": state["settings"], "settings_changed_since": state["settings"] != settings,
        "searches": [{"query": job["query"], "order": job["order"], "pages": job["pages"], "results": len(job["ids"]),
                      "more_results_left": bool(job["done"] and job["next"])} for job in state["jobs"]],
        "runs": state["runs"],
    }


def show(run, folder):
    lines = [f"기간: {run['period']['from'][:10]} ~ {run['period']['to'][:10]} (한국 날짜)",
             f"검색 결과 {run['search_results']}건, 중복 {run['duplicates']}건, 모은 영상 {run['videos']}개"]
    if run["settings_changed_since"]:
        lines.append("그사이 설정이 바뀌었지만 이 기간은 처음 모을 때 설정을 씁니다. 새 설정으로 다시 모으려면 --refresh를 붙이세요")
    cut = sum(search["more_results_left"] for search in run["searches"])
    if cut:
        lines.append(f"결과가 더 있지만 max_pages까지만 받은 검색: {cut}개")
    if run["finished"]:
        lines += [f"제외: {reason} {count}개" for reason, count in run["excluded"].items()]
        lines += [f"검수할 후보 {run['candidates']}개. 이 중 {TARGET}를 고르고, 모자라도 기준을 낮추지 않습니다",
                  "길이로만 추린 짧은 영상이라 쇼츠인지는 확정하지 않았습니다. AI 제작 표시는 사람이 확인해야 합니다"]
    else:
        lines.append(f"끝나지 않았습니다. 같은 명령을 다시 돌리면 이어서 합니다: {run['resume_from']}")
    return "\n".join([*lines, f"결과 폴더: {folder}"])


def collect(start, end, settings, make_client, root=OUTPUT / "sns_collect", refresh=False, reviewed=None):
    """수집하고 (실행 기록, 폴더, 멈춘 이유)를 돌려준다. 끝난 기간을 다시 돌리면 API를 부르지 않고 표만 다시 쓴다."""
    folder = root / f"{start}_{end}"
    state = open_state(folder / "state.json", start, end, settings, refresh)
    clients = []

    def client():
        if not clients:
            clients.append(make_client())
        return clients[0]

    def save():
        run["search_calls"], run["video_calls"] = (clients[0].calls[name] if clients else 0
                                                   for name in ("search", "videos"))
        run.update(progress(state))
        if run["resume_from"] is None and run["candidates"] is None:
            run["resume_from"] = "표 만들기부터"
        save_json(folder / "state.json", state)

    for old in state["runs"]:
        if old["result"] == "실행 중":
            old["result"] = "중간에 끊김"
    run = {"started_at": now_kst().isoformat(), "finished_at": None, "result": "실행 중",
           "candidates": None, "excluded": None}
    state["runs"].append(run)
    save()
    problem = None
    try:
        search(state, client, save)
        look_up(state, client, save)
        read_answers(folder, state)
        save()
        run.update(write_tables(folder, state, load_reviewed() if reviewed is None else reviewed))
        run["result"] = "완료"
    except (ApiError, ValueError, OSError) as error:
        problem = str(error)
        run["result"] = f"멈춤: {problem}"
    except KeyboardInterrupt:
        problem = "사용자가 멈춤"
        run["result"] = problem
    run["finished_at"] = now_kst().isoformat()
    save()
    result = record(state, settings)
    save_json(folder / "run.json", result)
    return result, folder, problem


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--base-date", type=date.fromisoformat, required=True,
                        help="기간의 마지막 날, 한국 날짜 (YYYY-MM-DD). 어제까지만 됩니다")
    parser.add_argument("--days", type=int, default=7, help="기준일을 포함해 며칠을 모을지 (기본 7)")
    parser.add_argument("--config", type=Path, default=CONFIG, help="검색어와 정렬 조건 파일")
    parser.add_argument("--refresh", action="store_true", help="이미 모은 기간을 처음부터 다시 검색해 더한다")
    parser.add_argument("--dry-run", action="store_true", help="API를 부르지 않고 무엇을 할지만 보여 준다")
    args = parser.parse_args(argv)
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    if not 1 <= args.days <= 31:
        parser.error("--days는 1~31이어야 합니다")
    if args.base_date >= now_kst().date():
        parser.error("--base-date는 어제까지만 됩니다. 오늘은 아직 영상이 더 올라옵니다")
    start = args.base_date - timedelta(days=args.days - 1)
    try:
        settings = load_settings(args.config)
        searches = len(settings["queries"]) * len(settings["orders"]) * settings["max_pages"]
        if args.dry_run:
            print(f"기간: {start} ~ {args.base_date} (한국 날짜)\n검색어 {len(settings['queries'])}개: "
                  f"{', '.join(settings['queries'])}\n검색 호출 최대 {searches}번 (하루 한도 {SEARCHES_PER_DAY}번)")
            return 0
        result, folder, problem = collect(start, args.base_date, settings, lambda: YouTube(read_key()),
                                          refresh=args.refresh)
    except (ValueError, OSError, KeyError) as error:
        print(f"멈춤: {error}", file=sys.stderr)
        return 1
    print(show(result, folder))
    if problem:
        print(f"멈춤: {problem}", file=sys.stderr)
    return 1 if problem else 0


if __name__ == "__main__":
    sys.exit(main())
