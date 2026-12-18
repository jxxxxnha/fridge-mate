-- MY-4: 탈퇴한 사람의 기록을 사람별로 묶을 수 있게 임의 번호를 남긴다
--
-- 앞 마이그레이션(20261217150000)은 탈퇴하면 event_logs와 recognitions의 user_id를 비워서 남긴다.
-- 그런데 설계 문서 6-6의 재사용률과 요리 전환율은 같은 사람의 기록끼리 묶어서 "사용자마다 한 번만" 센다.
-- user_id가 모두 비면 탈퇴한 사람의 기록은 누가 누구인지 묶을 수 없어 두 지표에서 빠진다.
-- 베타 인원이 10~20명(L2-8)이라 한두 명만 빠져도 숫자가 크게 흔들린다.
--
-- 그래서 탈퇴할 때 그 사람에게 임의 번호(anon_id) 하나를 새로 만들어 남는 기록에 붙인다.
-- - 임의 번호는 사용자 번호, 이메일, 닉네임 어디에서도 만들어 낼 수 없고, 둘을 잇는 표도 남기지 않는다.
--   그래서 탈퇴한 뒤에는 누구의 기록인지 알 수 없다는 처리방침 문구("계정과의 연결을 끊어")와 맞는다.
-- - 재사용률에 필요한 가입일은 withdrawn_users에 임의 번호와 함께 남긴다 (profiles는 지워지므로).
-- - user_id는 지금처럼 계정을 지울 때 비워진다(on delete set null). 지표에서 사람을 셀 때는
--   coalesce(user_id::text, anon_id::text)를 사람 기준으로 쓴다 (설계 문서 6-6).
--
-- 기존 마이그레이션 파일은 고치지 않는다.


-- 1. 남는 기록에 붙일 임의 번호 칸. 탈퇴하기 전에는 늘 비어 있다.
--    로그인한 사용자는 이 칸을 쓸 수 없다. 넣기는 RLS가 본인 user_id만 허락하고, 아래 2의 함수만 채운다.

alter table public.event_logs add column anon_id uuid;
alter table public.recognitions add column anon_id uuid;

revoke insert, update on public.event_logs from authenticated;
grant insert (user_id, event_name, properties) on public.event_logs to authenticated;
revoke update on public.recognitions from authenticated;
grant update (user_id, source_type, image_path, store_name, purchased_at, total_price, ai_result) on public.recognitions to authenticated;
revoke insert on public.recognitions from authenticated;
grant insert (user_id, source_type, image_path, store_name, purchased_at, total_price, ai_result) on public.recognitions to authenticated;


-- 2. 탈퇴한 사람 (임의 번호와 가입일만)
--    분석은 service_role이나 대시보드에서 한다. 로그인한 사용자는 아무것도 읽거나 쓰지 못한다.
--    규칙이 없는 표가 생기지 않게(rls_check "규칙 없는 표 없음") 아무도 통과하지 못하는 읽기 규칙을 하나 둔다.

create table public.withdrawn_users (
  anon_id uuid primary key,
  signed_up_at timestamptz not null,
  withdrawn_at timestamptz not null default now()
);
alter table public.withdrawn_users enable row level security;
create policy "아무도 못 읽음" on public.withdrawn_users
  for select to authenticated
  using (false);
revoke all on public.withdrawn_users from anon, authenticated;


-- 3. 탈퇴 준비: 임의 번호를 만들어 남는 기록에 붙이고, 사진 경로를 비운다.
--    탈퇴 서버(web/src/app/(no-tabs)/my/withdraw/actions.ts)가 사진을 지운 다음, 계정을 지우기 전에 부른다.
--    함수 하나가 트랜잭션 하나라서 중간에 실패하면 아무것도 바뀌지 않는다.
--
--    다시 불러도 된다 (계정 지우기가 실패해 [탈퇴]를 다시 누른 경우).
--    이미 붙은 임의 번호가 있으면 그것을 다시 쓰고, 그 뒤에 생긴 기록에도 같은 번호를 붙인다.
--
--    security definer: anon_id와 withdrawn_users는 로그인한 사용자가 쓸 수 없으므로 함수 주인의 권한으로 쓴다.
--    RLS를 건너뛰니 아무나 부르면 남의 기록을 익명으로 바꿀 수 있다. 실행 권한은 service_role에만 준다.
--    search_path = '': 다른 스키마에 같은 이름의 표를 만들어 끼어드는 것을 막는다.
--
--    받는 값: p_user_id 탈퇴할 사용자 번호
--    돌려주는 값: 붙인 임의 번호
--    오류: P0002 profile_not_found (profiles 행이 없음. 가입일을 알 수 없다)

create function public.anonymize_user(p_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_anon uuid;
  v_signed_up timestamptz;
begin
  select p.created_at into v_signed_up from public.profiles p where p.id = p_user_id;
  if not found then
    raise exception 'profile_not_found' using errcode = 'P0002';
  end if;

  select coalesce(
    (select e.anon_id from public.event_logs e where e.user_id = p_user_id and e.anon_id is not null limit 1),
    (select r.anon_id from public.recognitions r where r.user_id = p_user_id and r.anon_id is not null limit 1),
    gen_random_uuid()
  ) into v_anon;

  insert into public.withdrawn_users (anon_id, signed_up_at)
  values (v_anon, v_signed_up)
  on conflict (anon_id) do nothing;

  update public.event_logs set anon_id = v_anon
  where user_id = p_user_id and anon_id is distinct from v_anon;

  update public.recognitions set anon_id = v_anon, image_path = null
  where user_id = p_user_id and (anon_id is distinct from v_anon or image_path is not null);

  return v_anon;
end;
$$;

revoke all on function public.anonymize_user(uuid) from public, anon, authenticated;
grant execute on function public.anonymize_user(uuid) to service_role;
