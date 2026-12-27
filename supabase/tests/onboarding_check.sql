-- 온보딩 저장 함수 확인 (AUTH-3)
--
-- 쓰는 법
-- 1. Supabase 대시보드 Authentication > Users에 test-a@example.com, test-b@example.com이 있어야 한다 (rls_check.sql과 같은 테스트 사용자).
-- 2. SQL Editor에 이 파일 전체를 붙여 넣고 Run을 누른다.
-- 3. 결과 표의 pass 칸이 모두 true면 통과다.
--
-- test-a의 재료 설정과 온보딩 완료 시각을 바꿔 가며 시험하고, 끝나면 처음 상태로 되돌린다.
-- 냉장고에는 시험 재료를 넣었다가 그것만 지운다. 원래 있던 재고는 건드리지 않는다.
-- 직접 추가한 재료를 거절하는지 보려고 test-a와 test-b의 재료('__ob_test__')를 만들었다가 지운다.
-- 개발용 DB에서는 SQL Editor에 붙여 넣어 돌려도 된다. 베타용 DB에서는 이 파일을 직접 돌리지 않고
-- `python3 scripts/run_db_checks.py --remote <베타용 ref>`로 돌린다. 시험 사용자 만들기부터 끝까지를
-- 한 트랜잭션으로 묶고 되돌려서 시험 데이터가 남지 않는다 (supabase/README.md "베타용 DB").


-- 사용자를 바꿔서 complete_onboarding을 한 번 부르고 결과를 글자로 돌려준다.
-- 'saved', 'already_onboarded': 함수가 돌려준 status
-- 'error 22023' 등: 함수가 오류를 냈다 (그 호출이 한 일은 모두 되돌려진다)
-- 'denied': 부를 권한이 없다
-- ings를 넘기지 않으면 식재료 단계가 없던 화면처럼 값 두 개로 부른다
-- removed_staples, removed_excluded: 온보딩에서 직접 뺀 것
-- groups, removed_groups: 고른 묶음과 직접 푼 묶음 (#285). groups를 넘기지 않으면 묶음이 없던 화면처럼 부른다
create or replace function pg_temp.ob_call(who text, staples bigint[], excluded bigint[], ings bigint[] default null,
  removed_staples bigint[] default '{}', removed_excluded bigint[] default '{}',
  groups jsonb default null, removed_groups text[] default '{}')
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
    if ings is null then
      result := public.complete_onboarding(p_staple_ids => staples, p_excluded_ids => excluded);
    elsif groups is not null then
      result := public.complete_onboarding(p_staple_ids => staples, p_excluded_ids => excluded, p_ingredient_ids => ings,
        p_removed_staple_ids => removed_staples, p_removed_excluded_ids => removed_excluded,
        p_excluded_groups => groups, p_removed_group_keys => removed_groups);
    else
      result := public.complete_onboarding(p_staple_ids => staples, p_excluded_ids => excluded, p_ingredient_ids => ings,
        p_removed_staple_ids => removed_staples, p_removed_excluded_ids => removed_excluded);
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

-- 저장된 것을 한 줄로 센다: 설정 수, 시험 중에 냉장고에 들어간 재료 수, 완료 시각
create or replace function pg_temp.ob_saved(who uuid, inventory_before bigint)
returns text
language sql
as $$
  select '설정 ' || (select count(*) from public.user_ingredient_prefs where user_id = who) ||
    ' 냉장고 ' || (select count(*) from public.inventory where user_id = who and id > inventory_before) ||
    ' ' || (select case when onboarded_at is null then '비어 있음' else '채워짐' end from public.profiles where id = who);
$$;

-- 고른 묶음과 끈 재료를 'dairy{} seafood{3,5}' 같은 글자로 돌려준다
create or replace function pg_temp.ob_groups(who uuid)
returns text
language sql
as $$
  select coalesce(string_agg(group_key || off_ingredient_ids::text, ' ' order by group_key), '없음')
  from public.user_excluded_groups where user_id = who;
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
  b_uuid uuid;
  made_a boolean := false;
  made_b boolean := false;
  -- 시험 전 test-a의 상태. 끝나면 되돌린다
  orig_onboarded timestamptz;
  orig_prefs jsonb;
  orig_groups jsonb;
  s1 bigint;
  s2 bigint;
  not_seasoning bigint;
  missing_id bigint;
  -- 시험 전 inventory의 마지막 번호. 이보다 큰 것만 시험이 넣은 것이다
  inv_before bigint;
  water bigint;
  food1 bigint;
  food2 bigint;
  food3 bigint;
  custom_a bigint;
  custom_b bigint;
begin
  select id::text into a from auth.users where email = 'test-a@example.com';
  if a is null then
    raise exception 'Authentication > Users에서 test-a@example.com을 먼저 만든다';
  end if;
  a_uuid := a::uuid;
  select id into b_uuid from auth.users where email = 'test-b@example.com';
  if b_uuid is null then
    raise exception 'Authentication > Users에서 test-b@example.com을 먼저 만든다';
  end if;

  -- 준비 (관리자 권한으로): profiles 행, 시험 전 상태 저장, 깨끗한 상태로
  insert into public.profiles (id) values (a_uuid) on conflict do nothing;
  made_a := found;
  insert into public.profiles (id) values (b_uuid) on conflict do nothing;
  made_b := found;
  select onboarded_at into orig_onboarded from public.profiles where id = a_uuid;
  select coalesce(jsonb_agg(jsonb_build_object('ingredient_id', ingredient_id, 'kind', kind)), '[]')
    into orig_prefs from public.user_ingredient_prefs where user_id = a_uuid;
  select coalesce(jsonb_agg(to_jsonb(g)), '[]') into orig_groups from public.user_excluded_groups g where user_id = a_uuid;

  select id into s1 from public.ingredients where is_basic_seasoning and name <> '물' order by id limit 1;
  select id into s2 from public.ingredients where is_basic_seasoning and name <> '물' and id <> s1 order by id limit 1;
  select id into not_seasoning from public.ingredients where not is_basic_seasoning order by id limit 1;
  select coalesce(max(id), 0) + 1000 into missing_id from public.ingredients;
  if s1 is null or s2 is null or not_seasoning is null then
    raise exception '사전에 기본 양념 2개와 일반 재료 1개가 있어야 한다';
  end if;

  select coalesce(max(id), 0) into inv_before from public.inventory;
  select id into water from public.ingredients where is_always_available and owner_id is null order by id limit 1;
  select id into food1 from public.ingredients where name = '달걀' and owner_id is null;
  select id into food2 from public.ingredients where name = '양파' and owner_id is null;
  select id into food3 from public.ingredients where name = '대파' and owner_id is null;
  if water is null or food1 is null or food2 is null or food3 is null then
    raise exception '사전에 물, 달걀, 양파, 대파가 있어야 한다';
  end if;
  insert into public.ingredients (name, category, default_unit, storage_type, owner_id)
  values ('__ob_test__', 'etc', '개', 'room', a_uuid) returning id into custom_a;
  insert into public.ingredients (name, category, default_unit, storage_type, owner_id)
  values ('__ob_test__', 'etc', '개', 'room', b_uuid) returning id into custom_b;

  delete from public.user_ingredient_prefs where user_id = a_uuid;
  delete from public.user_excluded_groups where user_id = a_uuid;
  update public.profiles set onboarded_at = null where id = a_uuid;

  -- 1. 잘못된 값은 거절하고 아무것도 저장하지 않는다
  insert into ob_result (test, expected, actual) values
    ('일반 재료를 양념으로 보내면 거절', 'error 22023',
      pg_temp.ob_call(a, array[s1, not_seasoning], array[not_seasoning])),
    ('사전에 없는 재료를 못 먹는 재료로 보내면 거절', 'error 22023',
      pg_temp.ob_call(a, array[s1], array[missing_id])),
    ('사전에 없는 번호를 식재료로 보내면 거절', 'error 22023',
      pg_temp.ob_call(a, array[s1], array[not_seasoning], array[food1, missing_id])),
    ('기본 양념을 식재료로 보내면 거절', 'error 22023',
      pg_temp.ob_call(a, array[s1], array[not_seasoning], array[food1, s1])),
    ('물을 식재료로 보내면 거절', 'error 22023',
      pg_temp.ob_call(a, array[s1], array[not_seasoning], array[food1, water])),
    ('다른 사람이 추가한 재료를 식재료로 보내면 거절', 'error 22023',
      pg_temp.ob_call(a, array[s1], array[not_seasoning], array[food1, custom_b])),
    ('내가 추가한 재료를 식재료로 보내면 거절', 'error 22023',
      pg_temp.ob_call(a, array[s1], array[not_seasoning], array[food1, custom_a]));
  insert into ob_result (test, expected, actual) values
    ('거절된 뒤 아무것도 저장되지 않음', '설정 0 냉장고 0 비어 있음', pg_temp.ob_saved(a_uuid, inv_before));

  -- 2. 설정과 식재료를 넣은 뒤 마지막 단계(완료 시각 저장)에서 실패하면 모두 되돌린다.
  --    일부러 실패시키려고 profiles에 잠깐 방해 장치(트리거)를 단다. 이 블록이 끝나기 전에 떼므로 DB에 남지 않는다
  create function public.__onboarding_test_fail__() returns trigger language plpgsql as
    $f$ begin raise exception 'forced failure' using errcode = 'P0001'; end; $f$;
  create trigger __onboarding_test_fail__ before update on public.profiles
    for each row execute function public.__onboarding_test_fail__();

  insert into ob_result (test, expected, actual) values
    ('완료 시각 저장에서 실패하면 오류', 'error P0001',
      pg_temp.ob_call(a, array[s1, s2], array[not_seasoning], array[food1, food2, food3]));

  drop trigger __onboarding_test_fail__ on public.profiles;
  drop function public.__onboarding_test_fail__();

  insert into ob_result (test, expected, actual) values
    ('실패한 뒤 아무것도 저장되지 않음', '설정 0 냉장고 0 비어 있음', pg_temp.ob_saved(a_uuid, inv_before));

  -- 3. 정상 저장: 양념 2개(staple), 못 먹는 재료 2개(excluded), 식재료 3개(달걀은 두 번 보냄).
  --    양념 하나를 못 먹는 재료로도 고른다 (둘 다 허용)
  insert into ob_result (test, expected, actual) values
    ('정상 저장', 'saved',
      pg_temp.ob_call(a, array[s1, s2], array[not_seasoning, s1], array[food1, food2, food3, food1]));
  insert into ob_result (test, expected, actual)
  select '식재료 3개가 사전의 단위와 보관 위치로 들어감', '3',
    (select count(*) from public.inventory v join public.ingredients i on i.id = v.ingredient_id
      where v.user_id = a_uuid and v.id > inv_before and v.ingredient_id in (food1, food2, food3)
        and v.unit = i.default_unit and v.storage_type = i.storage_type
        and v.source = 'manual' and v.status = 'active')::text;
  insert into ob_result (test, expected, actual)
  select '수량, 산 날, 소비기한은 비어 있음', '3',
    (select count(*) from public.inventory v
      where v.user_id = a_uuid and v.id > inv_before and v.quantity is null and v.purchased_at is null
        and v.expires_at is null and v.expires_source is null and v.recognition_item_id is null)::text;
  insert into ob_result (test, expected, actual)
  select '양념 2개 staple, 재료 2개 excluded, 완료 시각 채워짐', 'staple 2 excluded 2 채워짐',
    'staple ' || (select count(*) from public.user_ingredient_prefs where user_id = a_uuid and kind = 'staple') ||
    ' excluded ' || (select count(*) from public.user_ingredient_prefs where user_id = a_uuid and kind = 'excluded') ||
    ' ' || (select case when onboarded_at is null then '비어 있음' else '채워짐' end from public.profiles where id = a_uuid);

  -- 4. 이미 마쳤으면 다시 저장하지 않는다 (두 번 누름, 다른 탭)
  insert into ob_result (test, expected, actual) values
    ('두 번째 저장은 이미 마침', 'already_onboarded',
      pg_temp.ob_call(a, array[s1], array[]::bigint[], array[food1, food2, food3]));
  insert into ob_result (test, expected, actual) values
    ('두 번째 저장 뒤 설정 4개, 식재료 3개 그대로', '설정 4 냉장고 3 채워짐', pg_temp.ob_saved(a_uuid, inv_before));

  -- 5. 아무것도 고르지 않고 넘어가도 완료 시각은 채운다
  delete from public.user_ingredient_prefs where user_id = a_uuid;
  delete from public.inventory where user_id = a_uuid and id > inv_before;
  update public.profiles set onboarded_at = null where id = a_uuid;
  insert into ob_result (test, expected, actual) values
    ('아무것도 고르지 않고 저장', 'saved', pg_temp.ob_call(a, array[]::bigint[], array[]::bigint[], array[]::bigint[]));
  insert into ob_result (test, expected, actual) values
    ('빈 저장 뒤 완료 시각만 채워짐', '설정 0 냉장고 0 채워짐', pg_temp.ob_saved(a_uuid, inv_before));

  -- 6. 식재료 단계가 없던 화면이 값 두 개만 보내도 저장된다 (마이그레이션을 먼저 올리고 화면을 나중에 올린다)
  update public.profiles set onboarded_at = null where id = a_uuid;
  insert into ob_result (test, expected, actual) values
    ('식재료 목록 없이 불러도 저장', 'saved', pg_temp.ob_call(a, array[s1], array[not_seasoning]));
  insert into ob_result (test, expected, actual) values
    ('식재료 목록 없이 부른 뒤', '설정 2 냉장고 0 채워짐', pg_temp.ob_saved(a_uuid, inv_before));
  insert into ob_result (test, expected, actual)
  select '이름이 같은 함수는 하나뿐', '1',
    (select count(*) from pg_catalog.pg_proc p
      where p.pronamespace = 'public'::regnamespace and p.proname = 'complete_onboarding')::text;

  -- 7. 온보딩 전에 재료 설정에서 고른 것은 온보딩에서 직접 뺀 것만 지운다
  delete from public.user_ingredient_prefs where user_id = a_uuid;
  insert into public.user_ingredient_prefs (user_id, ingredient_id, kind)
  values (a_uuid, s1, 'staple'), (a_uuid, food1, 'excluded'), (a_uuid, food2, 'excluded');
  update public.profiles set onboarded_at = null where id = a_uuid;
  insert into ob_result (test, expected, actual) values
    ('양념 목록이 null이면 거절', 'error 22023', pg_temp.ob_call(a, null, array[food1])),
    ('못 먹는 재료 목록이 null이면 거절', 'error 22023', pg_temp.ob_call(a, array[s1], null));
  insert into ob_result (test, expected, actual) values
    ('거절된 뒤 미리 고른 설정이 남음', '설정 3 냉장고 0 비어 있음', pg_temp.ob_saved(a_uuid, inv_before));
  insert into ob_result (test, expected, actual) values
    ('미리 고른 것을 빼고 다른 것을 더해 저장', 'saved', 
      pg_temp.ob_call(a, array[s2], array[food2, food3], array[]::bigint[], array[s1], array[food1]));
  insert into ob_result (test, expected, actual)
  select '뺀 것은 지워지고 남긴 것과 더한 것만 있음', '3 / 3',
    count(*) filter (where (kind, ingredient_id) in (('staple', s2), ('excluded', food2), ('excluded', food3)))::text ||
    ' / ' || count(*)::text
  from public.user_ingredient_prefs where user_id = a_uuid;

  -- 온보딩을 열어 둔 사이 다른 기기에서 고른 것(s1, food1)은 화면이 모른다. 빼라고 하지 않았으니 남아야 한다
  delete from public.user_ingredient_prefs where user_id = a_uuid;
  insert into public.user_ingredient_prefs (user_id, ingredient_id, kind)
  values (a_uuid, s1, 'staple'), (a_uuid, food1, 'excluded'), (a_uuid, food2, 'excluded');
  update public.profiles set onboarded_at = null where id = a_uuid;
  insert into ob_result (test, expected, actual) values
    ('화면이 모르는 설정이 있어도 저장', 'saved',
      pg_temp.ob_call(a, array[]::bigint[], array[food3], array[]::bigint[], array[]::bigint[], array[food2]));
  insert into ob_result (test, expected, actual)
  select '화면이 모르는 설정은 남고 직접 뺀 것만 지워짐', '3 / 3',
    count(*) filter (where (kind, ingredient_id) in (('staple', s1), ('excluded', food1), ('excluded', food3)))::text ||
    ' / ' || count(*)::text
  from public.user_ingredient_prefs where user_id = a_uuid;

  -- 뺀 목록이 null이거나 고른 목록에도 있으면 지우지 않는다
  update public.profiles set onboarded_at = null where id = a_uuid;
  insert into ob_result (test, expected, actual) values
    ('뺀 목록이 null이거나 고른 목록과 겹쳐도 저장', 'saved',
      pg_temp.ob_call(a, array[]::bigint[], array[food3], array[]::bigint[], null, array[food3]));
  insert into ob_result (test, expected, actual) values
    ('겹친 것은 남음', '설정 3 냉장고 0 채워짐', pg_temp.ob_saved(a_uuid, inv_before));

  -- 8. 못 먹는 재료 묶음 (#285). 고른 묶음과 끈 재료만 저장하고, 묶음에 든 재료를 설정에 하나씩 넣지 않는다
  delete from public.user_ingredient_prefs where user_id = a_uuid;
  update public.profiles set onboarded_at = null where id = a_uuid;
  insert into ob_result (test, expected, actual) values
    ('모르는 묶음 코드는 거절', 'error 23514', pg_temp.ob_call(a, array[s1], array[food1], array[food2], '{}', '{}',
      '[{"group_key": "dairy"}, {"group_key": "__ob_test__"}]')),
    ('묶음 목록이 배열이 아니면 거절', 'error 22023', pg_temp.ob_call(a, array[s1], array[food1], array[food2], '{}', '{}',
      '{"group_key": "dairy"}'));
  insert into ob_result (test, expected, actual) values
    ('묶음이 거절되면 다른 것도 저장되지 않음', '설정 0 냉장고 0 비어 있음 없음',
      pg_temp.ob_saved(a_uuid, inv_before) || ' ' || pg_temp.ob_groups(a_uuid));
  insert into ob_result (test, expected, actual) values
    ('묶음을 골라 저장', 'saved', pg_temp.ob_call(a, array[s1], array[]::bigint[], array[]::bigint[], '{}', '{}',
      jsonb_build_array(jsonb_build_object('group_key', 'seafood', 'off_ingredient_ids', jsonb_build_array(food2, food1, food1)),
        jsonb_build_object('group_key', 'dairy'))));
  insert into ob_result (test, expected, actual) values
    ('고른 묶음과 끈 재료가 저장됨', format('dairy{} seafood{%s,%s}', least(food1, food2), greatest(food1, food2)), pg_temp.ob_groups(a_uuid)),
    ('묶음에 든 재료는 설정에 들어가지 않음', '설정 1 냉장고 0 채워짐', pg_temp.ob_saved(a_uuid, inv_before));

  update public.profiles set onboarded_at = null where id = a_uuid;
  insert into ob_result (test, expected, actual) values
    ('묶음을 풀고 다른 묶음을 더해 저장', 'saved', pg_temp.ob_call(a, array[s1], array[]::bigint[], array[]::bigint[], '{}', '{}',
      '[{"group_key": "egg"}]', array['seafood']));
  insert into ob_result (test, expected, actual) values
    ('직접 푼 묶음만 지워지고 화면이 모르는 묶음은 남음', 'dairy{} egg{}', pg_temp.ob_groups(a_uuid));

  update public.profiles set onboarded_at = null where id = a_uuid;
  insert into ob_result (test, expected, actual) values
    ('묶음을 모르는 화면이 저장', 'saved', pg_temp.ob_call(a, array[s1], array[]::bigint[], array[]::bigint[]));
  insert into ob_result (test, expected, actual) values
    ('묶음을 모르는 화면이 저장해도 묶음은 남음', 'dairy{} egg{}', pg_temp.ob_groups(a_uuid));

  -- 9. 로그인하지 않으면 부를 수 없다
  insert into ob_result (test, expected, actual) values
    ('로그인 안 하면 못 부름', 'denied', pg_temp.ob_call('anon', array[]::bigint[], array[]::bigint[])),
    ('로그인 안 하면 식재료도 못 넣음', 'denied',
      pg_temp.ob_call('anon', array[]::bigint[], array[]::bigint[], array[food1]));

  -- 정리: test-a를 시험 전 상태로 되돌리고 시험 재료를 지운다
  delete from public.inventory where user_id = a_uuid and id > inv_before;
  delete from public.ingredients where id in (custom_a, custom_b);
  delete from public.user_ingredient_prefs where user_id = a_uuid;
  insert into public.user_ingredient_prefs (user_id, ingredient_id, kind)
  select a_uuid, (p ->> 'ingredient_id')::bigint, p ->> 'kind' from jsonb_array_elements(orig_prefs) as p;
  delete from public.user_excluded_groups where user_id = a_uuid;
  insert into public.user_excluded_groups select * from jsonb_populate_recordset(null::public.user_excluded_groups, orig_groups);
  update public.profiles set onboarded_at = orig_onboarded where id = a_uuid;
  if made_a then delete from public.profiles where id = a_uuid; end if;
  if made_b then delete from public.profiles where id = b_uuid; end if;
end;
$$;

select no, test, expected, actual, pass from ob_result order by no;
