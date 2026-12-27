"""기존 SNS 원본 영상이 아직 열리는지 점검하고, 담당자가 확인한 링크만 끄는 SQL을 만든다 (#295).

DB에 연결하지 않는다. 영상 목록은 CSV로 받고 결과도 파일로만 남긴다. 실행법은 docs/SNS_수집_점검_가이드.md에 있다.

    python scripts/check_sns_videos.py check 원본목록.csv --date 2027-01-25
    python scripts/check_sns_videos.py sql --date 2027-01-25
"""

import argparse
import sys
from collections import Counter
from datetime import date
from pathlib import Path

from build_seed import literal
from sns_youtube import (OUTPUT, VIDEO_ID, ApiError, LimitError, KeyProblem, YouTube, batches, keep_answers, load_json,
                         now_kst, read_csv, read_key, save_json, write_csv)


ROOT = OUTPUT / "sns_check"
OK, GONE, UNKNOWN, MANUAL = "정상", "비공개·삭제", "확인 불가", "직접 확인 필요"
APPROVE = "끄기"
INPUT = ("source", "source_id", "title", "video_url", "is_video_active", "is_trending")
ANSWERS = ["직접확인", "확인자", "확인일", "승인", "메모"]
COLUMNS = ["원본", "레시피", "주소", "점검결과", "이유", "확인시각", "링크_지금", "링크_제안", *ANSWERS]
ON_OFF = {True: "켜짐", False: "꺼짐"}


def read_originals(path):
    """DB에서 내려받은 원본 목록. {출처:ID: 정보}로 돌려준다."""
    flags = {"true": True, "t": True, "false": False, "f": False}
    originals = {}
    for row in read_csv(path, INPUT):
        source, source_id = row["source"], row["source_id"]
        key = f"{source}:{source_id}"
        if source not in ("YouTube", "Instagram") or not source_id:
            raise ValueError(f"source나 source_id가 잘못됐습니다: {key}")
        if key in originals:
            raise ValueError(f"같은 원본이 두 번 있습니다: {key}")
        values = [flags.get((row[name] or "").lower()) for name in ("is_video_active", "is_trending")]
        if None in values:
            raise ValueError(f"is_video_active와 is_trending은 true나 false여야 합니다: {key}")
        originals[key] = {"source": source, "source_id": source_id, "title": row["title"], "url": row["video_url"],
                          "active": values[0], "trending": values[1]}
    if not originals:
        raise ValueError("점검할 원본이 없습니다")
    return originals


def judge(item):
    """videos.list가 돌려준 영상의 상태. 남의 비공개 영상은 응답에 아예 없다."""
    status = item.get("status") if isinstance(item.get("status"), dict) else {}
    if status.get("privacyStatus") == "private" or status.get("uploadStatus") in ("deleted", "failed", "rejected"):
        return GONE, "유튜브가 비공개나 삭제로 알려 줌"
    if status.get("privacyStatus") in ("public", "unlisted"):
        return OK, None
    return UNKNOWN, "공개 상태가 응답에 없음"


def look_up(videos, client, save):
    """아직 결과가 없는 영상만 조회한다. 실패하면 확인 불가로 두고, 멈춘 이유를 돌려준다."""
    def mark(key, result, reason):
        videos[key].update(result=result, reason=reason, checked_at=now_kst().isoformat())

    waiting = {}
    for key, video in videos.items():
        if video["result"] in (OK, GONE):
            continue
        if video["source"] != "YouTube":
            mark(key, MANUAL, "인스타그램은 사람이 직접 연다")
        elif VIDEO_ID.fullmatch(video["source_id"]):
            waiting[video["source_id"]] = key
        else:
            mark(key, UNKNOWN, "영상 ID의 모양이 아님. 목록을 엑셀에서 열었다면 다시 내려받는다")
    problem = None
    for ids in batches(list(waiting)):
        try:
            if isinstance(problem, (LimitError, KeyProblem)):
                raise problem  # 남은 것도 같은 이유로 실패하므로 더 부르지 않는다
            found = client().videos(ids, "status")
        except ApiError as error:
            problem = error
            for video_id in ids:
                mark(waiting[video_id], UNKNOWN, str(error))
        else:
            for video_id in ids:
                mark(waiting[video_id], *(judge(found[video_id]) if video_id in found
                                          else (GONE, "정상 응답 두 번에 모두 없음")))
        save()
    return problem and str(problem)


def write_table(folder, videos, answers):
    order = [GONE, MANUAL, UNKNOWN, OK]
    rows = []
    for key, video in sorted(videos.items(), key=lambda pair: (order.index(pair[1]["result"]), pair[0])):
        # 사람이 확인한 결과를 적고 다시 돌리면 제안도 그 결과를 따른다.
        confirmed = answers.get(key, {}).get("직접확인")
        off = video["active"] and (video["result"] == GONE and confirmed in (None, GONE)
                                   or video["result"] == MANUAL and confirmed == GONE)
        rows.append({"원본": key, "레시피": video["title"], "주소": video["url"], "점검결과": video["result"],
                     "이유": video["reason"], "확인시각": video["checked_at"], "링크_지금": ON_OFF[video["active"]],
                     "링크_제안": ON_OFF[video["active"] and not off], **answers.get(key, {})})
    write_csv(folder / "check.csv", COLUMNS, rows)
    return rows


def check(originals, label, make_client, root=ROOT):
    """점검하고 (표, 폴더, 멈춘 이유)를 돌려준다. 같은 날짜로 다시 돌리면 확인 불가만 다시 조회한다."""
    folder = root / str(label)
    path = folder / "state.json"
    state = load_json(path) if path.exists() else {"date": str(label), "videos": {}, "runs": []}
    answers = keep_answers(folder / "check.csv", "원본", ANSWERS)
    wrong = {row["직접확인"] for row in answers.values()} - {None, OK, GONE, UNKNOWN}
    if wrong:
        raise ValueError(f"직접확인에는 {OK}, {GONE}, {UNKNOWN}만 적을 수 있습니다: {', '.join(sorted(wrong))}")
    (folder / "deactivate.sql").unlink(missing_ok=True)  # 표가 바뀌므로 전에 만든 SQL은 쓰지 않는다
    blank = {"result": None, "reason": None, "checked_at": None}
    state["videos"] = {key: {**blank, **state["videos"].get(key, {}), **original}
                       for key, original in originals.items()}
    clients = []

    def client():
        if not clients:
            clients.append(make_client())
        return clients[0]

    run = {"started_at": now_kst().isoformat(), "finished_at": None}
    state["runs"].append(run)
    problem = look_up(state["videos"], client, lambda: save_json(path, state))
    run.update(finished_at=now_kst().isoformat(), problem=problem, calls=clients[0].calls["videos"] if clients else 0,
               results=dict(Counter(video["result"] for video in state["videos"].values())))
    save_json(path, state)
    return write_table(folder, state["videos"], answers), folder, problem


def show(rows, originals, folder):
    counts = Counter(row["점검결과"] for row in rows)
    lines = [", ".join(f"{name} {counts[name]}개" for name in (OK, GONE, UNKNOWN, MANUAL)), "", "바꿀 후보 (지금 -> 제안)"]
    lines += [f"- {row['원본']} {row['레시피']}: {row['링크_지금']} -> {row['링크_제안']} ({row['이유']})"
              for row in rows if row["링크_지금"] != row["링크_제안"]] or ["- 없음"]
    trending = [video["title"] or key for key, video in originals.items() if video["trending"]]
    if trending:
        lines += ["", f"인기 표시가 켜진 레시피 {len(trending)}개는 #291 기준으로 따로 다시 계산하세요: {', '.join(trending)}"]
    if counts[UNKNOWN]:
        lines += ["", "확인 불가는 링크를 끄지 않습니다. 같은 명령을 다시 돌리면 이것만 다시 조회합니다"]
    return "\n".join([*lines, "", f"아직 아무것도 바꾸지 않았습니다. 결과: {folder / 'check.csv'}"])


def approved(rows, videos):
    """담당자가 끄기로 승인한 원본. 확인이 덜 된 승인이 하나라도 있으면 모두 멈춘다."""
    chosen, errors = [], []
    for row in rows:
        key = row["원본"]
        video = videos.get(key)
        # 이미 꺼진 링크에는 지난번 승인이 남아 있을 수 있다. 할 일이 없으니 넘어간다.
        if row["승인"] is None or (video and not video["active"]):
            continue
        try:
            confirmed_on = date.fromisoformat(row["확인일"] or "")
        except ValueError:
            confirmed_on = None
        if row["승인"] != APPROVE:
            errors.append(f"{key}: 승인 칸에는 '{APPROVE}'만 적습니다")
        elif video is None:
            errors.append(f"{key}: 점검한 적이 없는 원본입니다")
        elif video["result"] not in (GONE, MANUAL):
            errors.append(f"{key}: 점검 결과가 '{video['result']}'이라 끌 수 없습니다")
        elif row["직접확인"] != GONE:
            errors.append(f"{key}: 직접확인 칸이 '{GONE}'이 아닙니다")
        elif not row["확인자"] or confirmed_on is None or confirmed_on > now_kst().date():
            errors.append(f"{key}: 확인자와 확인일(YYYY-MM-DD, 오늘까지)을 적으세요")
        else:
            chosen.append(video)
    if errors:
        raise ValueError("SQL을 만들지 않았습니다\n" + "\n".join(f"- {line}" for line in errors))
    if len({(video["source"], video["source_id"]) for video in chosen}) != len(chosen):
        raise ValueError("check.csv에 같은 원본이 두 번 있습니다")
    return chosen


def build_sql(chosen):
    values = ",\n  ".join(f"({literal(video['source'])}, {literal(video['source_id'])})" for video in chosen)
    return f"""-- 담당자가 비공개·삭제를 확인한 영상 링크만 끈다 (#295). 레시피, 인기 표시, 추천 여부, 재고는 바꾸지 않는다.
begin;

create temp table sns_off (source text, source_id text) on commit drop;
insert into sns_off values
  {values};

do $$
declare
  missing text;
begin
  select string_agg(o.source || ' ' || o.source_id, ', ') into missing
  from sns_off o
  where not exists (
    select 1 from public.recipes r join public.recipe_social_metadata m on m.recipe_id = r.id
    where r.source = o.source and r.source_id = o.source_id
  );
  if missing is not null then
    raise exception '영상 정보가 없는 원본: %', missing;
  end if;
end;
$$;

update public.recipe_social_metadata m
set is_video_active = false
from public.recipes r
join sns_off o on o.source = r.source and o.source_id = r.source_id
where m.recipe_id = r.id and m.is_video_active;

commit;
"""


def make_sql(label, root=ROOT):
    """승인한 것이 있으면 (SQL 파일, 끌 영상 목록), 없으면 (None, [])을 돌려준다."""
    folder = root / str(label)
    target = folder / "deactivate.sql"
    target.unlink(missing_ok=True)
    if not (folder / "state.json").exists():
        raise ValueError(f"점검 결과가 없습니다: {folder}")
    chosen = approved(read_csv(folder / "check.csv", COLUMNS), load_json(folder / "state.json")["videos"])
    if not chosen:
        return None, []
    target.write_text(build_sql(chosen), encoding="utf-8", newline="\n")
    return target, chosen


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    commands = parser.add_subparsers(dest="command", required=True)
    checking = commands.add_parser("check", help="영상 상태를 조회해 바꿀 후보를 보여 준다")
    checking.add_argument("originals", type=Path, help="DB에서 내려받은 원본 목록 CSV")
    making = commands.add_parser("sql", help="check.csv에서 승인한 링크만 끄는 SQL 파일을 만든다")
    for command in (checking, making):
        command.add_argument("--date", type=date.fromisoformat, required=True,
                             help="점검 이름으로 쓸 날짜 (YYYY-MM-DD). 이어서 할 때도 같은 날짜를 쓴다")
    args = parser.parse_args(argv)
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    try:
        if args.command == "sql":
            path, chosen = make_sql(args.date)
            for video in chosen:
                print(f"- {video['source']}:{video['source_id']} {video['title']}: 켜짐 -> 꺼짐")
            print(f"링크 {len(chosen)}개를 끄는 SQL: {path}" if chosen else "끌 링크가 없어 SQL을 만들지 않았습니다")
            return 0
        originals = read_originals(args.originals)
        rows, folder, problem = check(originals, args.date, lambda: YouTube(read_key()))
    except (ValueError, OSError) as error:
        print(f"멈춤: {error}", file=sys.stderr)
        return 1
    print(show(rows, originals, folder))
    if problem:
        print(f"멈춤: {problem}", file=sys.stderr)
    return 1 if any(row["점검결과"] == UNKNOWN for row in rows) else 0


if __name__ == "__main__":
    sys.exit(main())
