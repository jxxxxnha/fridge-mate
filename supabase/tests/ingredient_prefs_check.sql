-- 재료 설정 다시 고르기 함수 확인 (MY-3)
--
-- 쓰는 법
-- 1. Supabase 대시보드 Authentication > Users에 test-a@example.com, test-b@example.com이 있어야 한다 (rls_check.sql과 같은 테스트 사용자).
-- 2. SQL Editor에 이 파일 전체를 붙여 넣고 Run을 누른다.
-- 3. 결과 표의 pass 칸이 모두 true면 통과다.
--
-- 두 테스트 사용자의 재료 설정을 바꿔 가며 시험하고, 끝나면 처음 상태로 되돌린다.
-- 개발용 DB에서는 SQL Editor에 붙여 넣어 돌려도 된다. 베타용 DB에서는 이 파일을 직접 돌리지 않고
-- `python3 scripts/run_db_checks.py --remote <베타용 ref>`로 돌린다. 시험 사용자 만들기부터 끝까지를
-- 한 트랜잭션으로 묶고 되돌려서 시험 데이터가 남지 않는다 (supabase/README.md "베타용 DB").


-- 사용자를 바꿔서 update_ingredient_prefs를 한 번 부르고 결과를 글자로 돌려준다.
-- 'saved': 함수가 돌려준 status
-- 'error 22023' 등: 함수가 오류를 냈다 (그 호출이 한 일은 모두 되돌려진다)
-- 'denied': 부를 권한이 없다
-- groups를 넘기지 않으면 묶음(#285)을 모르는 화면처럼 값 두 개로 부른다
create or replace function pg_temp.ip_call(who text, staples bigint[], excluded bigint[], groups jsonb default null)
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
    if groups is null then
      result := public.update_ingredient_prefs(staples, excluded);
    else
      result := public.update_ingredient_prefs(staples, excluded, groups);
    end if;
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

-- 한 사용자의 설정을 'excluded:3 staple:1 staple:2' 같은 글자로 돌려준다
create or replace function pg_temp.ip_prefs(who uuid)
returns text
language sql
as $$
  select coalesce(string_agg(kind || ':' || ingredient_id, ' ' order by kind, ingredient_id), '없음')
  from public.user_ingredient_prefs where user_id = who;
$$;

-- 한 사용자가 고른 묶음과 끈 재료를 'dairy{} seafood{3,5}' 같은 글자로 돌려준다
create or replace function pg_temp.ip_groups(who uuid)
returns text
language sql
as $$
  select coalesce(string_agg(group_key || off_ingredient_ids::text, ' ' order by group_key), '없음')
  from public.user_excluded_groups where user_id = who;
$$;

create temp table ip_result (
  no serial,
  test text,
  expected text,
  actual text,
  pass boolean generated always as (expected = actual) stored
);

do $$
declare
  a uuid;
  b uuid;
  made_a boolean := false;
  made_b boolean := false;
  -- 시험 전 설정. 끝나면 되돌린다
  orig_prefs jsonb;
  orig_groups jsonb;
  s1 bigint;
  s2 bigint;
  food bigint;
  missing_id bigint;
  before_fail text;
  kept_id bigint;
begin
  select id into a from auth.users where email = 'test-a@example.com';
  select id into b from auth.users where email = 'test-b@example.com';
  if a is null or b is null then
    raise exception 'Authentication > Users에서 test-a@example.com과 test-b@example.com을 먼저 만든다';
  end if;

  -- 준비 (관리자 권한으로): profiles 행, 시험 전 설정 저장
  insert into public.profiles (id) values (a) on conflict do nothing;
  made_a := found;
  insert into public.profiles (id) values (b) on conflict do nothing;
  made_b := found;
  select coalesce(jsonb_agg(jsonb_build_object('user_id', user_id, 'ingredient_id', ingredient_id, 'kind', kind)), '[]')
    into orig_prefs from public.user_ingredient_prefs where user_id in (a, b);
  select coalesce(jsonb_agg(to_jsonb(g)), '[]') into orig_groups from public.user_excluded_groups g where user_id in (a, b);
  delete from public.user_excluded_groups where user_id in (a, b);

  select id into s1 from public.ingredients where is_basic_seasoning and name <> '물' order by id limit 1;
  select id into s2 from public.ingredients where is_basic_seasoning and name <> '물' and id > s1 order by id limit 1;
  select id into food from public.ingredients where not is_basic_seasoning order by id limit 1;
  select coalesce(max(id), 0) + 1000 into missing_id from public.ingredients;
  if s1 is null or s2 is null or food is null then
    raise exception '사전에 기본 양념 2개와 일반 재료 1개가 있어야 한다';
  end if;

  -- a는 양념 s1과 못 먹는 재료 food, b는 양념 s2로 시작한다
  delete from public.user_ingredient_prefs where user_id in (a, b);
  insert into public.user_ingredient_prefs (user_id, ingredient_id, kind) values
    (a, s1, 'staple'), (a, food, 'excluded'), (b, s2, 'staple');
  select id into kept_id from public.user_ingredient_prefs where user_id = a and kind = 'staple';

  -- 1. 보낸 목록과 똑같이 맞춘다: 있던 것은 남고, 새것은 들어가고, 빠진 것은 지워진다
  insert into ip_result (test, expected, actual) values
    ('양념 추가, 못 먹는 재료 교체', 'saved', pg_temp.ip_call(a::text, array[s1, s2, s2], array[s1]));
  insert into ip_result (test, expected, actual) values
    ('보낸 목록과 같아짐 (두 번 보낸 번호는 한 번만)', format('excluded:%s staple:%s staple:%s', s1, s1, s2), pg_temp.ip_prefs(a)),
    ('그대로인 설정은 지웠다 다시 넣지 않음', kept_id::text,
      (select id::text from public.user_ingredient_prefs where user_id = a and kind = 'staple' and ingredient_id = s1)),
    ('다른 사용자의 설정은 그대로', format('staple:%s', s2), pg_temp.ip_prefs(b));

  -- 2. 잘못된 값은 거절하고 아무것도 바꾸지 않는다
  before_fail := pg_temp.ip_prefs(a);
  insert into ip_result (test, expected, actual) values
    ('일반 재료를 양념으로 보내면 거절', 'error 22023', pg_temp.ip_call(a::text, array[food], array[]::bigint[])),
    ('사전에 없는 재료를 보내면 거절', 'error 22023', pg_temp.ip_call(a::text, array[]::bigint[], array[missing_id])),
    ('목록이 null이면 거절', 'error 22023', pg_temp.ip_call(a::text, null, array[]::bigint[]));
  insert into ip_result (test, expected, actual) values
    ('거절된 뒤 설정 그대로', before_fail, pg_temp.ip_prefs(a));

  -- 3. 기존 설정을 지운 뒤 넣기에서 실패하면 지운 것도 되돌린다.
  --    일부러 실패시키려고 잠깐 방해 장치(트리거)를 단다. 이 블록이 끝나기 전에 떼므로 DB에 남지 않는다
  create function public.__prefs_test_fail__() returns trigger language plpgsql as
    $f$ begin raise exception 'forced failure' using errcode = 'P0001'; end; $f$;
  create trigger __prefs_test_fail__ before insert on public.user_ingredient_prefs
    for each row execute function public.__prefs_test_fail__();

  insert into ip_result (test, expected, actual) values
    ('넣기에서 실패하면 오류', 'error P0001', pg_temp.ip_call(a::text, array[]::bigint[], array[food]));

  drop trigger __prefs_test_fail__ on public.user_ingredient_prefs;
  drop function public.__prefs_test_fail__();

  insert into ip_result (test, expected, actual) values
    ('실패한 뒤 설정 그대로', before_fail, pg_temp.ip_prefs(a));

  -- 4. 모두 빼기, 로그인하지 않음
  insert into ip_result (test, expected, actual) values
    ('모두 빼고 저장', 'saved', pg_temp.ip_call(a::text, array[]::bigint[], array[]::bigint[]));
  insert into ip_result (test, expected, actual) values
    ('모두 뺀 뒤 설정 없음', '없음', pg_temp.ip_prefs(a)),
    ('다른 사용자의 설정은 끝까지 그대로', format('staple:%s', s2), pg_temp.ip_prefs(b)),
    ('로그인 안 하면 못 부름', 'denied', pg_temp.ip_call('anon', array[]::bigint[], array[]::bigint[]));

  -- 5. 못 먹는 재료 묶음 (#285)
  insert into public.user_excluded_groups (user_id, group_key) values (b, 'meat');
  insert into ip_result (test, expected, actual) values
    ('묶음 두 개를 골라 저장', 'saved', pg_temp.ip_call(a::text, array[]::bigint[], array[food],
      jsonb_build_array(jsonb_build_object('group_key', 'seafood', 'off_ingredient_ids', jsonb_build_array(food, food)),
        jsonb_build_object('group_key', 'dairy', 'off_ingredient_ids', '[]'::jsonb))));
  insert into ip_result (test, expected, actual) values
    ('고른 묶음과 끈 재료가 저장됨', format('dairy{} seafood{%s}', food), pg_temp.ip_groups(a)),
    ('묶음에 든 재료는 설정에 들어가지 않음', format('excluded:%s', food), pg_temp.ip_prefs(a));
  insert into ip_result (test, expected, actual) values
    ('묶음을 모르는 화면이 저장', 'saved', pg_temp.ip_call(a::text, array[s1], array[]::bigint[]));
  insert into ip_result (test, expected, actual) values
    ('묶음을 모르는 화면이 저장해도 묶음은 남음', format('dairy{} seafood{%s}', food), pg_temp.ip_groups(a));
  insert into ip_result (test, expected, actual) values
    ('모르는 묶음 코드는 거절', 'error 23514', pg_temp.ip_call(a::text, array[]::bigint[], array[]::bigint[], '[{"group_key": "__ip_test__"}]')),
    ('같은 묶음을 두 번 보내면 거절', 'error 22023', pg_temp.ip_call(a::text, array[]::bigint[], array[]::bigint[], '[{"group_key": "egg"}, {"group_key": "egg"}]')),
    ('묶음 목록이 배열이 아니면 거절', 'error 22023', pg_temp.ip_call(a::text, array[]::bigint[], array[]::bigint[], '{"group_key": "egg"}')),
    ('묶음 코드가 없으면 거절', 'error 22023', pg_temp.ip_call(a::text, array[]::bigint[], array[]::bigint[], '[{}]')),
    ('끈 재료가 번호가 아니면 거절', 'error 22023', pg_temp.ip_call(a::text, array[]::bigint[], array[]::bigint[], '[{"group_key": "egg", "off_ingredient_ids": ["1", 1.5]}]'));
  insert into ip_result (test, expected, actual) values
    ('거절된 뒤 설정과 묶음 그대로', format('staple:%s dairy{} seafood{%s}', s1, food), pg_temp.ip_prefs(a) || ' ' || pg_temp.ip_groups(a));
  insert into ip_result (test, expected, actual) values
    ('묶음을 바꿔 저장', 'saved', pg_temp.ip_call(a::text, array[]::bigint[], array[]::bigint[], '[{"group_key": "seafood"}, {"group_key": "egg"}]'));
  insert into ip_result (test, expected, actual) values
    ('보낸 묶음과 같아짐', 'egg{} seafood{}', pg_temp.ip_groups(a));
  insert into ip_result (test, expected, actual) values
    ('묶음을 모두 풀고 저장', 'saved', pg_temp.ip_call(a::text, array[]::bigint[], array[]::bigint[], '[]'));
  insert into ip_result (test, expected, actual) values
    ('모두 푼 뒤 묶음 없음', '없음', pg_temp.ip_groups(a)),
    ('다른 사용자의 묶음은 그대로', 'meat{}', pg_temp.ip_groups(b)),
    ('로그인 안 하면 묶음도 저장 못 함', 'denied', pg_temp.ip_call('anon', array[]::bigint[], array[]::bigint[], '[]'));

  -- 정리: 두 사용자를 시험 전 상태로 되돌린다
  delete from public.user_excluded_groups where user_id in (a, b);
  insert into public.user_excluded_groups select * from jsonb_populate_recordset(null::public.user_excluded_groups, orig_groups);
  delete from public.user_ingredient_prefs where user_id in (a, b);
  insert into public.user_ingredient_prefs (user_id, ingredient_id, kind)
  select (p ->> 'user_id')::uuid, (p ->> 'ingredient_id')::bigint, p ->> 'kind' from jsonb_array_elements(orig_prefs) as p;
  if made_a then delete from public.profiles where id = a; end if;
  if made_b then delete from public.profiles where id = b; end if;
end;
$$;

select no, test, expected, actual, pass from ip_result order by no;
