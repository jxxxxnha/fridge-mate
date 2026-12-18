-- MY-4: 탈퇴할 때 행동 기록과 인식 결과는 사용자와 끊어서 남긴다 (결정 로그 L2-2)
--
-- 지금까지는 계정(auth.users)을 지우면 profiles를 거쳐 모든 표가 연쇄로 지워졌다(on delete cascade).
-- L2-2는 행동 기록(event_logs)과 인식 결과(recognitions, recognition_items)를 익명으로 남기기로 했다.
-- 탈퇴한 사람의 기록이 빠지면 베타 지표와 인식 정확도 측정이 흔들리기 때문이다.
--
-- 탈퇴하면 (계정을 지우면)
-- | 표                                                                  | 어떻게 되나                                 |
-- |---------------------------------------------------------------------|---------------------------------------------|
-- | profiles, inventory, user_ingredient_prefs, push_subscriptions      | 지워진다 (그대로 연쇄 삭제)                 |
-- | event_logs                                                          | 남는다. user_id가 비워진다 (아래 1)         |
-- | recognitions                                                        | 남는다. user_id가 비워진다 (아래 1)         |
-- | recognition_items                                                   | 남는다 (recognitions에 딸려 있다)           |
-- | 사진 (Storage)                                                      | 서버가 계정을 지우기 전에 지운다 (아래 2)   |
--
-- recognitions.image_path는 경로의 첫 폴더가 사용자 번호라서, 서버가 사진을 지운 다음 계정을 지우기 전에 비운다
-- (web/src/app/(no-tabs)/my/withdraw/actions.ts). DB가 자동으로 비우지 않는 까닭은, 사진을 지우지 못했을 때
-- 경로까지 사라지면 어느 사진이 누구 것이었는지 다시 찾을 수 없기 때문이다.
--
-- 사용자 번호가 비어 있는 행은 로그인한 사용자 누구도 읽거나 고칠 수 없다.
-- 기존 RLS 규칙이 모두 user_id = auth.uid()라서 null과 비교하면 참이 되지 않는다 (supabase/tests/rls_check.sql에서 확인).
-- 분석은 지금처럼 service_role이나 대시보드에서 한다. 지표 쿼리에서 user_id가 비어 있는 행은 "탈퇴한 사용자"로 센다.
--
-- 기존 마이그레이션 파일은 고치지 않는다.


-- 1. 남길 표의 사용자 번호를 비워 둘 수 있게 하고, 계정을 지우면 지우는 대신 비운다.
--    외래 키는 profiles(id)를 가리킨다. auth.users를 지우면 profiles가 연쇄로 지워지고, 그때 아래 두 표는 user_id가 비워진다.
--    새로 넣는 행은 지금처럼 RLS(with check user_id = auth.uid())가 본인 번호를 요구하므로 로그인한 사용자가 빈 번호로 넣을 수는 없다.

alter table public.event_logs alter column user_id drop not null;
alter table public.event_logs drop constraint event_logs_user_id_fkey;
alter table public.event_logs
  add constraint event_logs_user_id_fkey
  foreign key (user_id) references public.profiles (id) on delete set null;

alter table public.recognitions alter column user_id drop not null;
alter table public.recognitions drop constraint recognitions_user_id_fkey;
alter table public.recognitions
  add constraint recognitions_user_id_fkey
  foreign key (user_id) references public.profiles (id) on delete set null;


-- 2. 탈퇴할 사람의 사진 경로 목록 (PRIV-4에서도 쓴다)
--    Storage 파일은 DB 행을 지워도 남는다. 사진 보관함에는 지우기 규칙이 없어서 서버가 비밀 열쇠로 지운다.
--    Storage API의 목록(list)은 폴더 한 단계씩만 보여 준다. 올리기 규칙은 첫 폴더만 확인하므로 규칙과 다른 깊이의 파일도 있을 수 있다.
--    그래서 경로 목록은 DB에서 한 번에 뽑고, 지우기는 Storage API로 한다 (storage.objects 행을 SQL로 직접 지우면 파일이 남는다).
--
--    찾는 것: 사진 보관함(recognition-images)에서 첫 폴더가 그 사람 번호인 파일, 또는 그 사람이 올린(owner_id) 파일.
--    두 번째 조건은 경로 규칙과 다르게 올라간 파일까지 찾으려는 것이다.
--
--    security definer: 로그인한 사용자는 storage.objects를 다른 사람 것까지 읽을 수 없으므로 함수 주인의 권한으로 읽는다.
--    그래서 아무나 부르면 남의 사진 경로가 보인다. 실행 권한은 service_role(서버의 비밀 열쇠)에만 준다.
--    search_path = '': 다른 스키마에 같은 이름의 표를 만들어 끼어드는 것을 막는다. 그래서 표 이름에 스키마를 꼭 붙인다.
--
--    받는 값: p_user_id 사용자 번호
--    돌려주는 값: 파일 경로(name) 목록. 없으면 빈 목록

create function public.user_image_paths(p_user_id uuid)
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select o.name
  from storage.objects o
  where o.bucket_id = 'recognition-images'
    and (
      (storage.foldername(o.name))[1] = p_user_id::text
      or o.owner_id = p_user_id::text
    )
  order by o.name;
$$;

revoke all on function public.user_image_paths(uuid) from public, anon, authenticated;
grant execute on function public.user_image_paths(uuid) to service_role;
