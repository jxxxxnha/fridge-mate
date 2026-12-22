-- 온보딩 저장 함수 확인 (AUTH-3)
--
-- 쓰는 법
-- 1. Supabase 대시보드 Authentication > Users에 test-a@example.com이 있어야 한다 (rls_check.sql과 같은 테스트 사용자).
-- 2. SQL Editor에 이 파일 전체를 붙여 넣고 Run을 누른다.
-- 3. 결과 표의 pass 칸이 모두 true면 통과다.
--
-- test-a의 재료 설정과 온보딩 완료 시각을 바꿔 가며 시험하고, 끝나면 처음 상태로 되돌린다.
-- 개발용 DB에서는 SQL Editor에 붙여 넣어 돌려도 된다. 베타용 DB에서는 이 파일을 직접 돌리지 않고
-- `python3 scripts/run_db_checks.py --remote <베타용 ref>`로 돌린다. 시험 사용자 만들기부터 끝까지를
-- 한 트랜잭션으로 묶고 되돌려서 시험 데이터가 남지 않는다 (supabase/README.md "베타용 DB").


-- 사용자를 바꿔서 complete_onboarding을 한 번 부르고 결과를 글자로 돌려준다.
-- 'saved', 'already_onboarded': 함수가 돌려준 status
-- 'error 22023' 등: 함수가 오류를 냈다 (그 호출이 한 일은 모두 되돌려진다)
-- 'denied': 부를 권한이 없다
create or replace function pg_temp.ob_call(who text, staples bigint[], excluded bigint[])
returns text
language plpgsql
as $$
declare
  prev_role text := current_setting('role');
  result jsonb;
begin
  begin
    if who = 'anon' then
      perform set_config('request.jwt.claim.sub', '', true);
      perform set_config('request.jwt.claims', '{"role":"anon"}', true);
      perform set_config('role', 'anon', true);
    else
      perform set_config('request.jwt.claim.sub', who, true);
      perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true);
      perform set_config('role', 'authenticated', true);
    end if;
    result := public.complete_onboarding(staples, excluded);
    perform set_config('role', prev_role, true);
    return result ->> 'status';
  exception
    when insufficient_privilege then
      return 'denied';
    when others then
      return 'error ' || sqlstate;
  end;
end;
$$;

create temp table ob_result (
  no serial,
  test text,
  expected text,
  actual text,
  pass boolean generated always as (expected = actual) stored
);

do $$
declare
  a text;
  a_uuid uuid;
  made_a boolean := false;
  -- 시험 전 test-a의 상태. 끝나면 되돌린다
  orig_onboarded timestamptz;
  orig_prefs jsonb;
  s1 bigint;
  s2 bigint;
  not_seasoning bigint;
  missing_id bigint;
begin
  select id::text into a from auth.users where email = 'test-a@example.com';
  if a is null then
    raise exception 'Authentication > Users에서 test-a@example.com을 먼저 만든다';
  end if;
  a_uuid := a::uuid;

  -- 준비 (관리자 권한으로): profiles 행, 시험 전 상태 저장, 깨끗한 상태로
  insert into public.profiles (id) values (a_uuid) on conflict do nothing;
  made_a := found;
  select onboarded_at into orig_onboarded from public.profiles where id = a_uuid;
  select coalesce(jsonb_agg(jsonb_build_object('ingredient_id', ingredient_id, 'kind', kind)), '[]')
    into orig_prefs from public.user_ingredient_prefs where user_id = a_uuid;

  select id into s1 from public.ingredients where is_basic_seasoning and name <> '물' order by id limit 1;
  select id into s2 from public.ingredients where is_basic_seasoning and name <> '물' and id <> s1 order by id limit 1;
  select id into not_seasoning from public.ingredients where not is_basic_seasoning order by id limit 1;
  select coalesce(max(id), 0) + 1000 into missing_id from public.ingredients;
  if s1 is null or s2 is null or not_seasoning is null then
    raise exception '사전에 기본 양념 2개와 일반 재료 1개가 있어야 한다';
  end if;

  delete from public.user_ingredient_prefs where user_id = a_uuid;
  update public.profiles set onboarded_at = null where id = a_uuid;

  -- 1. 잘못된 값은 거절하고 아무것도 저장하지 않는다
  insert into ob_result (test, expected, actual) values
    ('일반 재료를 양념으로 보내면 거절', 'error 22023',
      pg_temp.ob_call(a, array[s1, not_seasoning], array[not_seasoning])),
    ('사전에 없는 재료를 못 먹는 재료로 보내면 거절', 'error 22023',
      pg_temp.ob_call(a, array[s1], array[missing_id]));
  insert into ob_result (test, expected, actual)
  select '거절된 뒤 설정 0개, 완료 시각 비어 있음', '0 비어 있음',
    (select count(*) from public.user_ingredient_prefs where user_id = a_uuid)::text || ' ' ||
    (select case when onboarded_at is null then '비어 있음' else '채워짐' end from public.profiles where id = a_uuid);

  -- 2. 설정을 넣은 뒤 마지막 단계(완료 시각 저장)에서 실패하면 설정도 같이 되돌린다.
  --    일부러 실패시키려고 profiles에 잠깐 방해 장치(트리거)를 단다. 이 블록이 끝나기 전에 떼므로 DB에 남지 않는다
  create function public.__onboarding_test_fail__() returns trigger language plpgsql as
    $f$ begin raise exception 'forced failure' using errcode = 'P0001'; end; $f$;
  create trigger __onboarding_test_fail__ before update on public.profiles
    for each row execute function public.__onboarding_test_fail__();

  insert into ob_result (test, expected, actual) values
    ('완료 시각 저장에서 실패하면 오류', 'error P0001',
      pg_temp.ob_call(a, array[s1, s2], array[not_seasoning]));

  drop trigger __onboarding_test_fail__ on public.profiles;
  drop function public.__onboarding_test_fail__();

  insert into ob_result (test, expected, actual)
  select '실패한 뒤 설정 0개, 완료 시각 비어 있음', '0 비어 있음',
    (select count(*) from public.user_ingredient_prefs where user_id = a_uuid)::text || ' ' ||
    (select case when onboarded_at is null then '비어 있음' else '채워짐' end from public.profiles where id = a_uuid);

  -- 3. 정상 저장: 양념 2개(staple), 못 먹는 재료 2개(excluded). 양념 하나를 못 먹는 재료로도 고른다 (둘 다 허용)
  insert into ob_result (test, expected, actual) values
    ('정상 저장', 'saved', pg_temp.ob_call(a, array[s1, s2], array[not_seasoning, s1]));
  insert into ob_result (test, expected, actual)
  select '양념 2개 staple, 재료 2개 excluded, 완료 시각 채워짐', 'staple 2 excluded 2 채워짐',
    'staple ' || (select count(*) from public.user_ingredient_prefs where user_id = a_uuid and kind = 'staple') ||
    ' excluded ' || (select count(*) from public.user_ingredient_prefs where user_id = a_uuid and kind = 'excluded') ||
    ' ' || (select case when onboarded_at is null then '비어 있음' else '채워짐' end from public.profiles where id = a_uuid);

  -- 4. 이미 마쳤으면 다시 저장하지 않는다 (두 번 누름, 다른 탭)
  insert into ob_result (test, expected, actual) values
    ('두 번째 저장은 이미 마침', 'already_onboarded', pg_temp.ob_call(a, array[s1], array[]::bigint[]));
  insert into ob_result (test, expected, actual)
  select '두 번째 저장 뒤 설정 그대로 4개', '4',
    (select count(*) from public.user_ingredient_prefs where user_id = a_uuid)::text;

  -- 5. 아무것도 고르지 않고 넘어가도 완료 시각은 채운다
  delete from public.user_ingredient_prefs where user_id = a_uuid;
  update public.profiles set onboarded_at = null where id = a_uuid;
  insert into ob_result (test, expected, actual) values
    ('아무것도 고르지 않고 저장', 'saved', pg_temp.ob_call(a, array[]::bigint[], array[]::bigint[]));
  insert into ob_result (test, expected, actual)
  select '빈 저장 뒤 설정 0개, 완료 시각 채워짐', '0 채워짐',
    (select count(*) from public.user_ingredient_prefs where user_id = a_uuid)::text || ' ' ||
    (select case when onboarded_at is null then '비어 있음' else '채워짐' end from public.profiles where id = a_uuid);

  -- 6. 로그인하지 않으면 부를 수 없다
  insert into ob_result (test, expected, actual) values
    ('로그인 안 하면 못 부름', 'denied', pg_temp.ob_call('anon', array[]::bigint[], array[]::bigint[]));

  -- 정리: test-a를 시험 전 상태로 되돌린다
  delete from public.user_ingredient_prefs where user_id = a_uuid;
  insert into public.user_ingredient_prefs (user_id, ingredient_id, kind)
  select a_uuid, (p ->> 'ingredient_id')::bigint, p ->> 'kind' from jsonb_array_elements(orig_prefs) as p;
  update public.profiles set onboarded_at = orig_onboarded where id = a_uuid;
  if made_a then delete from public.profiles where id = a_uuid; end if;
end;
$$;

select no, test, expected, actual, pass from ob_result order by no;
