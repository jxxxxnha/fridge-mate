-- MY-4: 탈퇴한 사람의 기록을 익명으로 바꾸는 일을 계정 삭제와 같은 트랜잭션에서 한다
--
-- 앞 마이그레이션(20261217160000)은 탈퇴 서버가 anonymize_user를 먼저 부르고, 그다음 계정을 따로 지웠다.
-- 둘이 서로 다른 트랜잭션이라 생기는 문제가 있었다 (PR #198 리뷰).
-- - 그 사이에 다른 기기나 탭에서 분석이 끝나면, 새 인식 기록은 임의 번호 없이 사진 경로(첫 폴더가 사용자 번호)를 단 채 남는다.
-- - 계정 삭제가 실패하고 다시 시도하지 않으면, 계정은 살아 있는데 withdrawn_users에 행이 남는다.
--   두 탭에서 동시에 탈퇴하면 임의 번호가 두 개 생겨 withdrawn_users에 두 행이 들어간다. 재사용률 분모에서 한 사람이 두 번 세진다.
-- - profiles 행이 없는 사람은 anonymize_user가 늘 실패해서 탈퇴할 수 없었다.
--
-- 그래서 익명화를 profiles 행이 지워질 때 도는 트리거로 옮긴다.
-- 계정(auth.users)을 지우면 profiles가 연쇄로 지워지고, 그 직전에 이 트리거가 돈다. 계정 삭제와 한 트랜잭션이다.
-- - 트리거는 BEFORE DELETE라서 event_logs·recognitions의 user_id가 비워지기(on delete set null) 전에 돈다. 그래서 user_id로 행을 찾을 수 있다.
-- - 지우는 동안 profiles 행이 잠긴다. 그 사람 번호로 기록을 넣던 트랜잭션은 먼저 끝나 같이 익명화되거나, 뒤에 와서 외래 키에 걸려 실패한다.
-- - profiles 행은 한 번만 지워지므로 임의 번호와 withdrawn_users 행도 한 사람에 하나다. 계정 삭제가 실패하면 모두 되돌려진다.
-- - profiles 행이 없으면 트리거가 돌 일이 없다. 그 사람 번호를 단 기록도 있을 수 없다 (외래 키가 profiles를 가리킨다).
--
-- 탈퇴 서버(web/src/app/(no-tabs)/my/withdraw/actions.ts)는 사진을 지운 다음 계정을 지우기만 한다.
-- 기존 마이그레이션 파일은 고치지 않는다.


-- 1. 서버 코드(service_role)도 withdrawn_users를 다룰 수 있게 한다.
--    이 프로젝트는 새 표에 권한을 자동으로 주지 않는다 (20261208000000_mvp_tables.sql). 지표를 낼 때 service_role로 읽는다.
grant select, insert, update, delete on public.withdrawn_users to service_role;


-- 2. 서버가 부르던 함수는 지운다. 남겨 두면 계정을 지우지 않고 익명화만 하는 길이 생긴다.
drop function public.anonymize_user(uuid);


-- 3. profiles 행을 지우기 직전에 남길 기록을 익명으로 바꾼다.
--    - 그 사람에게 임의 번호(anon_id)를 새로 만들어 event_logs, recognitions에 붙인다.
--      임의 번호는 사용자 번호, 이메일, 닉네임 어디에서도 만들어 낼 수 없고, 둘을 잇는 표도 남기지 않는다.
--    - recognitions.image_path를 비운다. 경로의 첫 폴더가 사용자 번호라서 남기면 누구 것인지 알 수 있다.
--      사진 파일은 이보다 먼저 서버가 Storage에서 지운다.
--    - 가입일은 withdrawn_users에 임의 번호와 함께 남긴다 (재사용률, 설계 문서 6-6).
--
--    security definer: anon_id 칸과 withdrawn_users는 로그인한 사용자가 쓸 수 없으므로 함수 주인의 권한으로 쓴다.
--    계정 삭제는 Supabase 인증 서버의 역할로 일어나므로, 그 역할에 권한이 없어도 돌아야 한다.
--    search_path = '': 다른 스키마에 같은 이름의 표를 만들어 끼어드는 것을 막는다. 그래서 표 이름에 스키마를 꼭 붙인다.

create function public.anonymize_withdrawn_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_anon uuid := gen_random_uuid();
begin
  insert into public.withdrawn_users (anon_id, signed_up_at)
  values (v_anon, old.created_at);

  update public.event_logs set anon_id = v_anon
  where user_id = old.id;

  update public.recognitions set anon_id = v_anon, image_path = null
  where user_id = old.id;

  return old;
end;
$$;

revoke all on function public.anonymize_withdrawn_profile() from public, anon, authenticated;

create trigger anonymize_withdrawn_profile
  before delete on public.profiles
  for each row execute function public.anonymize_withdrawn_profile();
