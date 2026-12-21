-- AI-13: 분석 요청 하루 횟수 제한 (PR #216 리뷰 반영)
-- 한 사람이 사진을 계속 올리면 LLM·VLM 비용이 바로 늘고, 월 한도(#77)에 걸리면 모든 사람의 인식이 멈춘다.
--
-- 처음에는 오늘 recognitions 행 수를 셌는데, 세 가지가 새서 사용량 표를 따로 둔다.
-- - AI 서버가 오류를 내거나 응답이 없으면 recognitions 행이 생기지 않아 횟수에 들어가지 않았다
-- - 세기와 저장 사이에 동시에 들어온 요청이 모두 통과했다
-- - recognitions에는 "본인 지우기" 규칙이 있어서 기록을 지우면 횟수가 돌아왔다
--
-- 1. 사용량 표 recognition_usage: 사용자와 한국 날짜마다 한 행, AI 서버를 부르려고 쓴 횟수(used).
--    로그인한 사용자는 본인 행을 읽을 수만 있다. 넣기·고치기·지우기는 아래 함수로만 한다.
--    탈퇴하면 같이 지운다(cascade). 지표에 쓰지 않는 표다.
--
-- 2. use_recognition_quota(p_limit): 오늘 횟수를 하나 쓴다. 분석 API가 AI 서버를 부르기 직전에 부른다.

create table public.recognition_usage (
  user_id uuid not null references public.profiles (id) on delete cascade,
  -- 한국 날짜. 날짜가 바뀌면 새 행이 생겨 다시 0부터 센다
  usage_date date not null,
  used int not null check (used > 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, usage_date)
);

alter table public.recognition_usage enable row level security;
create policy "본인 읽기" on public.recognition_usage
  for select to authenticated
  using (user_id = (select auth.uid()));
revoke all on public.recognition_usage from anon, authenticated;
grant select on public.recognition_usage to authenticated;


-- use_recognition_quota: 오늘(한국 날짜) 분석 횟수를 하나 쓴다.
--
-- 한 문장(insert ... on conflict do update)으로 센다. 같은 사람의 요청이 동시에 와도
-- 행 잠금 때문에 차례로 처리되어, p_limit을 넘겨 통과하는 요청이 없다.
-- 이미 p_limit만큼 썼으면 고치지 않고(where) false를 돌려준다. 거절된 요청은 횟수를 쓰지 않는다.
--
-- security definer: 로그인한 사용자는 이 표에 쓸 수 없으므로 함수 주인의 권한으로 쓴다.
-- 쓰는 행은 auth.uid() 본인 행으로 직접 제한한다.
-- search_path = '': 다른 스키마에 같은 이름의 표를 만들어 끼어드는 것을 막는다. 그래서 표 이름에 스키마를 꼭 붙인다.
--
-- 받는 값: p_limit 하루 횟수. 웹 서버의 상수(web/src/lib/recognition-limit.ts)를 넘긴다.
--   사용자가 이 함수를 직접 불러도 본인 횟수만 줄어들 뿐 AI 서버는 부르지 못한다.
--
-- 돌려주는 값: true 이번 요청이 횟수를 썼다(분석해도 된다), false 오늘 횟수를 다 썼다
--
-- 오류 (raise exception의 errcode로 나눈다):
-- - 28000 not_logged_in: 로그인하지 않음
-- - 22023 invalid_limit: p_limit이 비었거나 1보다 작음

create function public.use_recognition_quota(p_limit int)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_used int;
begin
  if v_user is null then
    raise exception 'not_logged_in' using errcode = '28000';
  end if;
  if p_limit is null or p_limit < 1 then
    raise exception 'invalid_limit' using errcode = '22023';
  end if;

  insert into public.recognition_usage as u (user_id, usage_date, used)
  values (v_user, (now() at time zone 'Asia/Seoul')::date, 1)
  on conflict (user_id, usage_date) do update
    set used = u.used + 1, updated_at = now()
    where u.used < p_limit
  returning u.used into v_used;

  return v_used is not null;
end;
$$;

revoke execute on function public.use_recognition_quota(int) from public, anon;
grant execute on function public.use_recognition_quota(int) to authenticated;
