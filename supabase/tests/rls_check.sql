-- RLS 규칙 확인 (DB-2)
--
-- 쓰는 법
-- 1. Supabase 대시보드 Authentication > Users에서 테스트 사용자 두 명을 만든다.
--    test-a@example.com, test-b@example.com
-- 2. SQL Editor에 이 파일 전체를 붙여 넣고 Run을 누른다.
-- 3. 결과 표의 pass 칸이 모두 true면 통과다.
--
-- 두 계정으로 번갈아 데이터를 넣고 읽어 본다. 끝나면 이 파일이 넣은 데이터를 모두 지운다.
-- 사전에 넣는 테스트 재료 이름은 '__rls_test__'로 시작한다.
-- 개발용 DB에서는 SQL Editor에 붙여 넣어 돌려도 된다. 베타용 DB에서는 이 파일을 직접 돌리지 않고
-- `python3 scripts/run_db_checks.py --remote <베타용 ref>`로 돌린다. 시험 사용자 만들기부터 끝까지를
-- 한 트랜잭션으로 묶고 되돌려서 시험 데이터가 남지 않는다 (supabase/README.md "베타용 DB").


-- 역할과 사용자를 바꿔서 SQL 한 줄을 실행하고 결과를 글자로 돌려준다.
-- 'ok 숫자': 실행됐고 숫자만큼 행이 읽히거나 바뀌었다
-- 'denied': 권한이나 규칙에 막혔다
create or replace function pg_temp.rls_try(who text, q text)
returns text
language plpgsql
as $$
declare
  n int;
  result text;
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
    execute q;
    get diagnostics n = row_count;
    result := 'ok ' || n;
    -- 결과와 상관없이 이 안에서 한 일을 되돌리려고 일부러 오류를 낸다.
    raise exception using errcode = 'P0001', message = '__rls_try_done__';
  exception
    when others then
      if sqlerrm <> '__rls_try_done__' then
        result := 'denied';
      end if;
  end;
  return result;
end;
$$;

-- 위 함수는 한 일을 항상 되돌린다. 데이터를 남겨야 하는 준비 단계는 아래 함수로 한다.
create or replace function pg_temp.rls_keep(who text, q text)
returns text
language plpgsql
as $$
declare
  n int;
  prev_role text := current_setting('role');
begin
  perform set_config('request.jwt.claim.sub', who, true);
  perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  execute q;
  get diagnostics n = row_count;
  perform set_config('role', prev_role, true);
  return 'ok ' || n;
exception
  when others then
    perform set_config('role', prev_role, true);
    return 'denied: ' || sqlerrm;
end;
$$;

-- 초대 코드 넣기(redeem_invite_code)를 그 사용자로 부르고 돌려준 status를 글자로 준다 (BETA-6).
-- 한 일을 되돌리지 않는다. 부르는 쪽이 블록 끝에 오류를 내서 되돌린다
create or replace function pg_temp.invite_as(who text, code text)
returns text
language plpgsql
as $$
declare
  prev_role text := current_setting('role');
  result text;
begin
  perform set_config('request.jwt.claim.sub', who, true);
  perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  select public.redeem_invite_code(code) ->> 'status' into result;
  perform set_config('role', prev_role, true);
  return result;
exception
  when others then
    perform set_config('role', prev_role, true);
    return 'error: ' || sqlerrm;
end;
$$;

-- 값 하나를 돌려주는 SQL을 그 사용자로 실행하고 그 값을 글자로 준다. 막히면 'error 오류번호'다 (#303).
-- 한 일을 되돌리지 않는다. 부르는 쪽이 블록 끝에 오류를 내서 되돌린다
create or replace function pg_temp.value_as(who text, q text)
returns text
language plpgsql
as $$
declare
  prev_role text := current_setting('role');
  result text;
begin
  perform set_config('request.jwt.claim.sub', who, true);
  perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  execute q into result;
  perform set_config('role', prev_role, true);
  return coalesce(result, 'null');
exception
  when others then
    perform set_config('role', prev_role, true);
    return 'error ' || sqlstate;
end;
$$;

-- 오늘 분석 횟수 쓰기(use_recognition_quota)를 그 사용자로 부르고 결과를 글자로 준다 (AI-13).
-- 한 일을 되돌리지 않는다. 부르는 쪽이 블록 끝에 오류를 내서 되돌린다
create or replace function pg_temp.quota_as(who text, lim int)
returns text
language plpgsql
as $$
declare
  prev_role text := current_setting('role');
  result text;
begin
  perform set_config('request.jwt.claim.sub', who, true);
  perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  select public.use_recognition_quota(lim)::text into result;
  perform set_config('role', prev_role, true);
  return result;
exception
  when others then
    perform set_config('role', prev_role, true);
    return 'error ' || sqlstate;
end;
$$;

-- 관리자 권한으로 SQL 한 줄을 실행하고 'ok' 또는 오류 코드를 준다. 표의 제약에 걸리는지 볼 때 쓴다 (#289).
-- 한 일은 항상 되돌린다
create or replace function pg_temp.admin_try(q text)
returns text
language plpgsql
as $$
begin
  execute q;
  raise exception using errcode = 'P0001', message = '__admin_try_done__';
exception
  when others then
    if sqlerrm = '__admin_try_done__' then
      return 'ok';
    end if;
    return 'error ' || sqlstate;
end;
$$;

create temp table rls_result (
  no serial,
  test text,
  expected text,
  actual text,
  pass boolean generated always as (expected = actual) stored
);

do $$
declare
  a text;
  b text;
  ing bigint;
  rec bigint;
  item bigint;
  made_a boolean := false;
  made_b boolean := false;
  consent_a timestamptz;
  anon_rec bigint;
  -- A의 묶음을 이 파일이 넣었는지. 원래 있던 것이면 지우지 않는다
  made_group boolean := false;
  b_rec bigint;
  c_a bigint;
  c_b bigint;
  c_recipe bigint;
  c_official bigint;
  c_rows text[] := '{}';
  c_error text;
  c_add constant text := $q$select public.add_custom_ingredient(%L, 'vegetable', 'g', 'fridge') ->> 'status'$q$;
  c_item constant text := $q$insert into public.recognition_items (recognition_id, raw_name, ingredient_id) values (%s, '__rls_test__', %s) returning 'ok'$q$;
  c_inv constant text := $q$insert into public.inventory (user_id, ingredient_id, source, quantity, unit, storage_type) values (%L, %s, 'manual', 100, 'g', 'fridge') returning 'ok'$q$;
  c_pref constant text := $q$insert into public.user_ingredient_prefs (user_id, ingredient_id, kind) values (%L, %s, 'excluded') returning 'ok'$q$;
  c_log constant text := $q$insert into public.event_logs (user_id, event_name, properties) values (%L, 'cooking_completed', jsonb_build_object('request_id', '00000000-0000-0000-0000-000000000303', 'ingredients', jsonb_build_array(jsonb_build_object('ingredient_id', %s))))$q$;
  w_paths int;
  w_other_paths int;
  w_users_before int;
  w_users_added int;
  w_users_match int;
  w_signed_up timestamptz;
  w_anon uuid;
  w_logs int;
  w_items int;
  w_error text;
  i_code bigint;
  i_joined text;
  i_again text;
  i_used_up text;
  i_invalid text;
  i_inactive text;
  i_used int;
  i_b_ok boolean;
  i_meta text;
  i_a_still boolean;
  i_error text;
  i_short text;
  q_1 text;
  q_2 text;
  q_3 text;
  q_b text;
  q_bad text;
  q_used int;
  q_read_a text;
  q_read_b text;
  q_update text;
  q_delete text;
  q_error text;
  s_rec bigint;
  s_plain bigint;
  s_col text;
  s_before jsonb;
  s_after jsonb;
  s_recipe jsonb;
begin
  select id::text into a from auth.users where email = 'test-a@example.com';
  select id::text into b from auth.users where email = 'test-b@example.com';
  if a is null or b is null then
    raise exception 'Authentication > Users에서 test-a@example.com, test-b@example.com을 먼저 만든다';
  end if;

  -- 준비: profiles 행과 테스트용 사전·레시피 (관리자 권한으로)
  insert into public.profiles (id) values (a::uuid) on conflict do nothing;
  made_a := found;
  insert into public.profiles (id) values (b::uuid) on conflict do nothing;
  made_b := found;
  insert into public.ingredients (name, category, default_unit, storage_type)
    values ('__rls_test__달걀', 'egg_dairy', '개', 'fridge') returning id into ing;
  insert into public.recipes (title, source, source_id) values ('__rls_test__달걀말이', '__rls_test__', '1');

  -- A가 자기 데이터를 만든다
  insert into rls_result (test, expected, actual) values
    ('A 인식 기록 추가', 'ok 1', pg_temp.rls_keep(a, format(
      $q$insert into public.recognitions (user_id, source_type, ai_result) values (%L, 'receipt', '{}')$q$, a)));
  select id into rec from public.recognitions where user_id = a::uuid order by id desc limit 1;

  insert into rls_result (test, expected, actual) values
    ('A 인식 품목 추가', 'ok 1', pg_temp.rls_keep(a, format(
      $q$insert into public.recognition_items (recognition_id, raw_name) values (%s, '__rls_test__우유')$q$, rec)));
  select id into item from public.recognition_items where recognition_id = rec;

  insert into rls_result (test, expected, actual) values
    ('A 냉장고 추가 (인식 품목 연결)', 'ok 1', pg_temp.rls_keep(a, format(
      $q$insert into public.inventory (user_id, ingredient_id, recognition_item_id, source, quantity, unit, storage_type)
         values (%L, %s, %s, 'receipt', 2, '개', 'fridge')$q$, a, ing, item))),
    ('A 재료 설정 추가', 'ok 1', pg_temp.rls_keep(a, format(
      $q$insert into public.user_ingredient_prefs (user_id, ingredient_id, kind) values (%L, %s, 'staple')$q$, a, ing))),
    ('A 알림 기기 추가', 'ok 1', pg_temp.rls_keep(a, format(
      $q$insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values (%L, 'https://__rls_test__', 'p', 'k')$q$, a))),
    ('A 행동 기록 남기기', 'ok 1', pg_temp.rls_keep(a, format(
      $q$insert into public.event_logs (user_id, event_name) values (%L, '__rls_test__')$q$, a)));

  -- 주문내역 캡처도 등록 경로로 넣을 수 있고, 정해지지 않은 값은 막힌다 (#250)
  insert into rls_result (test, expected, actual) values
    ('A 주문내역 캡처 인식 기록 추가', 'ok 1', pg_temp.rls_try(a, format(
      $q$insert into public.recognitions (user_id, source_type, ai_result) values (%L, 'order_capture', '{}')$q$, a))),
    ('A 주문내역 캡처 냉장고 추가', 'ok 1', pg_temp.rls_try(a, format(
      $q$insert into public.inventory (user_id, ingredient_id, source, quantity, unit, storage_type)
         values (%L, %s, 'order_capture', 1, '개', 'fridge')$q$, a, ing))),
    ('A 없는 종류의 인식 기록 추가', 'denied', pg_temp.rls_try(a, format(
      $q$insert into public.recognitions (user_id, source_type, ai_result) values (%L, 'manual', '{}')$q$, a))),
    ('A 없는 등록 경로로 냉장고 추가', 'denied', pg_temp.rls_try(a, format(
      $q$insert into public.inventory (user_id, ingredient_id, source, quantity, unit, storage_type)
         values (%L, %s, 'barcode', 1, '개', 'fridge')$q$, a, ing)));

  -- A는 자기 것을 본다
  insert into rls_result (test, expected, actual) values
    ('A가 자기 냉장고를 봄', 'ok 1', pg_temp.rls_try(a, format(
      $q$select * from public.inventory where ingredient_id = %s$q$, ing))),
    ('A가 자기 인식 품목을 봄', 'ok 1', pg_temp.rls_try(a, format(
      $q$select * from public.recognition_items where id = %s$q$, item))),
    ('A가 profiles에서 자기 것만 봄', 'ok 1', pg_temp.rls_try(a, 'select * from public.profiles')),
    ('A가 자기 온보딩 완료 표시', 'ok 1', pg_temp.rls_try(a, format(
      $q$update public.profiles set onboarded_at = now() where id = %L$q$, a))),
    ('A가 자기 알림 설정 고치기', 'ok 1', pg_temp.rls_try(a, format(
      $q$update public.profiles set notify_days_before = 5, expiry_notify_enabled = false where id = %L$q$, a))),
    ('알림 시작 0일은 거절', 'denied', pg_temp.rls_try(a, format(
      $q$update public.profiles set notify_days_before = 0 where id = %L$q$, a))),
    ('알림 시작 11일은 거절', 'denied', pg_temp.rls_try(a, format(
      $q$update public.profiles set notify_days_before = 11 where id = %L$q$, a))),
    ('A가 자기 닉네임·알림 시각 고치기', 'ok 1', pg_temp.rls_try(a, format(
      $q$update public.profiles set nickname = '__rls_test__', notify_hour = 9 where id = %L$q$, a))),
    ('A가 자기 레시피 추천 알림 설정 고치기', 'ok 1', pg_temp.rls_try(a, format(
      $q$update public.profiles set recipe_notify_enabled = false, breakfast_notify_enabled = true,
         breakfast_notify_hour = 7, lunch_notify_enabled = false, lunch_notify_hour = 12,
         dinner_notify_enabled = false, dinner_notify_hour = 19 where id = %L$q$, a))),
    ('아침 알림 11시는 거절', 'denied', pg_temp.rls_try(a, format(
      $q$update public.profiles set breakfast_notify_hour = 11 where id = %L$q$, a))),
    ('점심 알림 10시는 거절', 'denied', pg_temp.rls_try(a, format(
      $q$update public.profiles set lunch_notify_hour = 10 where id = %L$q$, a))),
    ('저녁 알림 22시는 거절', 'denied', pg_temp.rls_try(a, format(
      $q$update public.profiles set dinner_notify_hour = 22 where id = %L$q$, a)));

  -- 사진 보관 동의 시각(PRIV-2)은 본인도 직접 고치지 못하고 give_image_consent()로만 채운다.
  -- test-a의 원래 동의 시각을 적어 두고 비운 뒤 시험하고, 끝나면 되돌린다
  select p.image_consent_at into consent_a from public.profiles p where p.id = a::uuid;
  update public.profiles set image_consent_at = null where id = a::uuid;
  insert into rls_result (test, expected, actual) values
    ('A가 자기 동의 시각 직접 채우기', 'denied', pg_temp.rls_try(a, format(
      $q$update public.profiles set image_consent_at = now() where id = %L$q$, a))),
    ('A가 다른 칸과 같이 동의 시각 채우기', 'denied', pg_temp.rls_try(a, format(
      $q$update public.profiles set nickname = 'x', image_consent_at = '2000-01-01' where id = %L$q$, a))),
    ('로그인 안 하면 동의 함수 못 부름', 'denied', pg_temp.rls_try('anon',
      'select public.give_image_consent()')),
    ('A가 동의 함수로 동의 (saved)', 'ok 1', pg_temp.rls_try(a,
      $q$select 1 from (select public.give_image_consent() as r) t where t.r ->> 'status' = 'saved'$q$));

  -- 동의한 뒤에도 지우거나 바꾸지 못하고, 함수를 다시 불러도 처음 시각이 그대로다
  update public.profiles set image_consent_at = '2026-01-01 00:00:00+00' where id = a::uuid;
  insert into rls_result (test, expected, actual) values
    ('A가 자기 동의 시각 지우기', 'denied', pg_temp.rls_try(a, format(
      $q$update public.profiles set image_consent_at = null where id = %L$q$, a))),
    ('A가 자기 동의 시각 바꾸기', 'denied', pg_temp.rls_try(a, format(
      $q$update public.profiles set image_consent_at = now() where id = %L$q$, a))),
    ('이미 동의했으면 함수가 already_consented', 'ok 1', pg_temp.rls_keep(a,
      $q$select 1 from (select public.give_image_consent() as r) t where t.r ->> 'status' = 'already_consented'$q$));
  insert into rls_result (test, expected, actual)
  select '다시 불러도 처음 동의 시각 유지', 'ok 1', 'ok ' || count(*)
  from public.profiles p where p.id = a::uuid and p.image_consent_at = '2026-01-01 00:00:00+00';
  update public.profiles set image_consent_at = consent_a where id = a::uuid;

  -- 못 먹는 재료 묶음 (#285): 본인 것만 넣고 보고 고치고 지운다
  insert into public.user_excluded_groups (user_id, group_key) values (a::uuid, 'tomato') on conflict do nothing;
  made_group := found;
  insert into rls_result (test, expected, actual) values
    ('A가 자기 묶음을 봄', 'ok 1', pg_temp.rls_try(a, $q$select * from public.user_excluded_groups where group_key = 'tomato'$q$)),
    ('A가 자기 묶음을 고침', 'ok 1', pg_temp.rls_try(a, $q$update public.user_excluded_groups set off_ingredient_ids = '{1}' where group_key = 'tomato'$q$)),
    ('A가 자기 묶음을 지움', 'ok 1', pg_temp.rls_try(a, $q$delete from public.user_excluded_groups where group_key = 'tomato'$q$)),
    ('B에게 A 묶음 안 보임', 'ok 0', pg_temp.rls_try(b, format($q$select * from public.user_excluded_groups where user_id = %L$q$, a))),
    ('B가 A 묶음을 못 고침', 'ok 0', pg_temp.rls_try(b, format($q$update public.user_excluded_groups set off_ingredient_ids = '{1}' where user_id = %L$q$, a))),
    ('B가 A 묶음을 못 지움', 'ok 0', pg_temp.rls_try(b, format($q$delete from public.user_excluded_groups where user_id = %L$q$, a))),
    ('B가 A 이름으로 묶음을 못 넣음', 'denied', pg_temp.rls_try(b, format($q$insert into public.user_excluded_groups (user_id, group_key) values (%L, 'nut')$q$, a))),
    ('로그인 안 하면 묶음 못 읽음', 'denied', pg_temp.rls_try('anon', 'select * from public.user_excluded_groups'));

  -- B는 A 것을 못 본다
  insert into rls_result (test, expected, actual) values
    ('B에게 A 냉장고 안 보임', 'ok 0', pg_temp.rls_try(b, format(
      $q$select * from public.inventory where ingredient_id = %s$q$, ing))),
    ('B에게 A 인식 기록 안 보임', 'ok 0', pg_temp.rls_try(b, 'select * from public.recognitions')),
    ('B에게 A 인식 품목 안 보임', 'ok 0', pg_temp.rls_try(b, 'select * from public.recognition_items')),
    ('B에게 A 재료 설정 안 보임', 'ok 0', pg_temp.rls_try(b, 'select * from public.user_ingredient_prefs')),
    ('B에게 A 알림 기기 안 보임', 'ok 0', pg_temp.rls_try(b, 'select * from public.push_subscriptions')),
    ('B에게 A profiles 안 보임', 'ok 0', pg_temp.rls_try(b, format(
      $q$select * from public.profiles where id = %L$q$, a)));

  -- 알림 발송 선점 기록 (NOTI-7). 발송 작업(service_role)만 쓰고, 사용자는 읽지도 만들지도 못한다
  insert into rls_result (test, expected, actual) values
    ('A가 알림 발송 선점 기록 읽기', 'denied', pg_temp.rls_try(a, 'select * from public.notification_delivery_claims')),
    ('A가 자기 알림 발송 선점 만들기', 'denied', pg_temp.rls_try(a, format(
      $q$insert into public.notification_delivery_claims (user_id, notification_date) values (%L, current_date)$q$, a))),
    ('로그인 안 하면 알림 발송 선점 기록 못 읽음', 'denied', pg_temp.rls_try('anon', 'select * from public.notification_delivery_claims'));

  -- B가 A 이름으로 만들거나 A 것을 고치려 하면 막힌다
  insert into rls_result (test, expected, actual) values
    ('B가 A user_id로 냉장고 추가', 'denied', pg_temp.rls_try(b, format(
      $q$insert into public.inventory (user_id, ingredient_id, source, quantity, unit, storage_type)
         values (%L, %s, 'manual', 1, '개', 'fridge')$q$, a, ing))),
    ('B가 A 인식 기록에 품목 추가', 'denied', pg_temp.rls_try(b, format(
      $q$insert into public.recognition_items (recognition_id, raw_name) values (%s, '가짜')$q$, rec))),
    ('B가 자기 냉장고에 A 인식 품목 연결', 'denied', pg_temp.rls_try(b, format(
      $q$insert into public.inventory (user_id, ingredient_id, recognition_item_id, source, quantity, unit, storage_type)
         values (%L, %s, %s, 'receipt', 1, '개', 'fridge')$q$, b, ing, item))),
    ('B가 A 냉장고 고치기 (0행)', 'ok 0', pg_temp.rls_try(b, format(
      $q$update public.inventory set quantity = 0 where ingredient_id = %s$q$, ing))),
    ('B가 A 냉장고 지우기 (0행)', 'ok 0', pg_temp.rls_try(b, format(
      $q$delete from public.inventory where ingredient_id = %s$q$, ing))),
    ('B가 A profiles 고치기 (0행)', 'ok 0', pg_temp.rls_try(b, format(
      $q$update public.profiles set nickname = '해킹' where id = %L$q$, a))),
    ('B가 A 알림 설정 고치기 (0행)', 'ok 0', pg_temp.rls_try(b, format(
      $q$update public.profiles set notify_days_before = 1, expiry_notify_enabled = false where id = %L$q$, a))),
    ('B가 A 레시피 추천 알림 고치기 (0행)', 'ok 0', pg_temp.rls_try(b, format(
      $q$update public.profiles set recipe_notify_enabled = false, dinner_notify_hour = 20 where id = %L$q$, a))),
    ('B가 A user_id로 행동 기록', 'denied', pg_temp.rls_try(b, format(
      $q$insert into public.event_logs (user_id, event_name) values (%L, 'x')$q$, a))),
    ('A가 자기 냉장고 주인을 B로 바꾸기', 'denied', pg_temp.rls_try(a, format(
      $q$update public.inventory set user_id = %L$q$, b))),
    ('A도 행동 기록은 못 읽음', 'denied', pg_temp.rls_try(a, 'select * from public.event_logs'));

  -- 탈퇴한 사람의 남은 기록 (MY-4, 결정 로그 L2-2): user_id가 비어 있는 행은 아무도 읽거나 고치지 못한다
  -- 관리자 권한으로 탈퇴 뒤 모습(user_id, image_path가 빈 인식 기록)을 만든다
  insert into public.recognitions (user_id, source_type, ai_result) values (null, 'receipt', '{}') returning id into anon_rec;
  insert into public.recognition_items (recognition_id, raw_name) values (anon_rec, '__rls_test__탈퇴');
  insert into rls_result (test, expected, actual) values
    ('A에게 탈퇴한 사람 인식 기록 안 보임', 'ok 0', pg_temp.rls_try(a, format(
      $q$select * from public.recognitions where id = %s$q$, anon_rec))),
    ('A에게 탈퇴한 사람 인식 품목 안 보임', 'ok 0', pg_temp.rls_try(a, format(
      $q$select * from public.recognition_items where recognition_id = %s$q$, anon_rec))),
    ('A가 탈퇴한 사람 인식 기록을 자기 것으로 (0행)', 'ok 0', pg_temp.rls_try(a, format(
      $q$update public.recognitions set user_id = %L where id = %s$q$, a, anon_rec))),
    ('A가 탈퇴한 사람 인식 기록 지우기 (0행)', 'ok 0', pg_temp.rls_try(a, format(
      $q$delete from public.recognitions where id = %s$q$, anon_rec))),
    ('A가 탈퇴한 사람 인식 품목 고치기 (0행)', 'ok 0', pg_temp.rls_try(a, format(
      $q$update public.recognition_items set raw_name = 'x' where recognition_id = %s$q$, anon_rec))),
    ('A가 빈 user_id로 인식 기록 추가', 'denied', pg_temp.rls_try(a,
      $q$insert into public.recognitions (user_id, source_type, ai_result) values (null, 'receipt', '{}')$q$)),
    ('A가 빈 user_id로 행동 기록', 'denied', pg_temp.rls_try(a,
      $q$insert into public.event_logs (user_id, event_name) values (null, '__rls_test__')$q$));

  -- 사진 경로 목록 함수(user_image_paths)는 서버의 비밀 열쇠로만 부른다. 남의 사진 경로가 보이기 때문이다
  insert into rls_result (test, expected, actual) values
    ('로그인 사용자가 사진 경로 목록 함수 부름', 'denied', pg_temp.rls_try(a, format(
      $q$select public.user_image_paths(%L)$q$, b))),
    ('로그인 안 하면 사진 경로 목록 함수 못 부름', 'denied', pg_temp.rls_try('anon', format(
      $q$select public.user_image_paths(%L)$q$, b)));

  -- 임의 번호(anon_id)는 탈퇴할 때 트리거만 붙인다. 로그인한 사용자가 직접 넣거나 바꾸면 다른 사람 기록과 섞일 수 있다
  insert into rls_result (test, expected, actual) values
    ('A가 임의 번호를 달아 행동 기록', 'denied', pg_temp.rls_try(a, format(
      $q$insert into public.event_logs (user_id, event_name, anon_id) values (%L, '__rls_test__', gen_random_uuid())$q$, a))),
    ('A가 자기 인식 기록에 임의 번호 달기', 'denied', pg_temp.rls_try(a, format(
      $q$update public.recognitions set anon_id = gen_random_uuid() where id = %s$q$, rec))),
    ('A가 자기 인식 기록 사진 경로는 고칠 수 있음', 'ok 1', pg_temp.rls_try(a, format(
      $q$update public.recognitions set image_path = null where id = %s$q$, rec))),
    ('A에게 탈퇴한 사람 목록 안 보임', 'denied', pg_temp.rls_try(a, 'select * from public.withdrawn_users')),
    ('로그인 안 하면 탈퇴한 사람 목록 못 읽음', 'denied', pg_temp.rls_try('anon', 'select * from public.withdrawn_users'));
  insert into rls_result (test, expected, actual) values
    ('서버(service_role)는 탈퇴한 사람 목록을 읽음', 'true',
      has_table_privilege('service_role', 'public.withdrawn_users', 'select')::text);

  -- 실제로 탈퇴하면 (profiles 행이 지워지면) 일어나는 일. 계정을 지우면 profiles가 연쇄로 지워지므로 같은 일이 일어난다.
  -- B로 해 보고, 끝에 일부러 오류를 내서 이 안에서 한 일(B의 profiles 삭제 포함)을 모두 되돌린다
  begin
    insert into public.recognitions (user_id, source_type, image_path, ai_result)
      values (b::uuid, 'photo', b || '/2026-01-01/__rls_test__.jpg', '{}') returning id into b_rec;
    insert into public.recognition_items (recognition_id, raw_name) values (b_rec, '__rls_test__탈퇴');
    insert into public.event_logs (user_id, event_name) values (b::uuid, '__rls_test__');
    insert into storage.objects (bucket_id, name, owner_id)
      values ('recognition-images', b || '/2026-01-01/__rls_test__.jpg', b);
    -- 첫 폴더가 B가 아닌 곳에 B가 올린 파일도 찾는지
    insert into storage.objects (bucket_id, name, owner_id)
      values ('recognition-images', '__rls_test__/2026-01-01/__rls_test__.jpg', b);
    -- 다른 사용자(A)의 파일은 B의 목록에 나오면 안 된다 (탈퇴할 때 남의 사진을 지우지 않게, PRIV-4)
    insert into storage.objects (bucket_id, name, owner_id)
      values ('recognition-images', a || '/2026-01-01/__rls_test__.jpg', a);

    select count(*) into w_paths from public.user_image_paths(b::uuid) p
    where p in (b || '/2026-01-01/__rls_test__.jpg', '__rls_test__/2026-01-01/__rls_test__.jpg');
    select count(*) into w_other_paths from public.user_image_paths(b::uuid) p
    where p like a || '/%';
    select count(*) into w_users_before from public.withdrawn_users;
    select p.created_at into w_signed_up from public.profiles p where p.id = b::uuid;

    delete from public.profiles where id = b::uuid;

    select r.anon_id into w_anon from public.recognitions r
    where r.id = b_rec and r.user_id is null and r.image_path is null;
    select count(*) into w_logs from public.event_logs e
    where e.event_name = '__rls_test__' and e.user_id is null and e.anon_id = w_anon;
    select count(*) into w_items from public.recognition_items where recognition_id = b_rec;
    select count(*) - w_users_before into w_users_added from public.withdrawn_users;
    select count(*) into w_users_match from public.withdrawn_users u
    where u.anon_id = w_anon and u.signed_up_at = w_signed_up;

    raise exception using errcode = 'P0001', message = '__withdraw_try_done__';
  exception
    when others then
      if sqlerrm <> '__withdraw_try_done__' then
        w_error := sqlerrm;
      end if;
  end;
  insert into rls_result (test, expected, actual) values
    ('탈퇴 시험이 오류 없이 돎', 'null', coalesce(w_error, 'null')),
    ('사진 경로 목록: 본인 폴더와 본인이 올린 파일', '2', w_paths::text),
    ('사진 경로 목록: 다른 사용자 파일은 안 나옴', '0', w_other_paths::text),
    ('탈퇴하면 인식 기록은 남고 user_id·사진 경로 비고 임의 번호 붙음', 'true', (w_anon is not null)::text),
    ('탈퇴하면 행동 기록에 같은 임의 번호', '1', w_logs::text),
    ('탈퇴하면 인식 품목은 남음', '1', w_items::text),
    ('탈퇴하면 탈퇴한 사람 목록에 한 행', '1', w_users_added::text),
    ('탈퇴한 사람 목록에 임의 번호와 가입일', '1', w_users_match::text);

  -- 계정을 지우면: 남길 표는 user_id를 비우고(set null), 나머지 사용자 표는 같이 지운다(cascade).
  -- 표 이름을 모아 비교해서, 표가 빠지거나 늘어도 걸리게 한다
  insert into rls_result (test, expected, actual)
  select '탈퇴하면 user_id를 비울 표', 'event_logs,recognitions',
    coalesce(string_agg(conrelid::regclass::text, ',' order by conrelid::regclass::text), '')
  from pg_constraint
  where contype = 'f' and confrelid = 'public.profiles'::regclass and confdeltype = 'n';
  insert into rls_result (test, expected, actual)
  select '탈퇴하면 같이 지울 표', 'ingredients,inventory,notification_delivery_claims,push_subscriptions,recognition_usage,user_excluded_groups,user_ingredient_prefs',
    coalesce(string_agg(conrelid::regclass::text, ',' order by conrelid::regclass::text), '')
  from pg_constraint
  where contype = 'f' and confrelid = 'public.profiles'::regclass and confdeltype = 'c';

  -- 베타 초대 코드 (BETA-6). 코드 표는 관리자만, 초대 시각은 함수로만 바뀐다
  insert into rls_result (test, expected, actual) values
    ('A가 초대 코드 표 읽기', 'denied', pg_temp.rls_try(a, 'select * from public.invite_codes')),
    ('로그인 안 하면 초대 코드 표 못 읽음', 'denied', pg_temp.rls_try('anon', 'select * from public.invite_codes')),
    ('A가 자기 초대 시각 고치기', 'denied', pg_temp.rls_try(a, format(
      $q$update public.profiles set invited_at = now() where id = %L$q$, a))),
    ('A가 초대 표시 함수를 직접 부름', 'denied', pg_temp.rls_try(a, format(
      $q$select public.mark_beta_invited(%L)$q$, a))),
    ('로그인 안 하면 초대 코드 못 넣음', 'denied', pg_temp.rls_try('anon',
      $q$select public.redeem_invite_code('__RLS_TEST__1')$q$));

  -- 실제로 코드를 넣어 본다. 한 번만 쓸 수 있는 코드를 B가 넣고, A는 다 쓴 코드·없는 코드·막은 코드를 넣는다.
  -- 끝에 일부러 오류를 내서 이 안에서 한 일(초대 시각, 토큰용 표시 포함)을 모두 되돌린다
  begin
    insert into public.invite_codes (code, max_uses) values ('__RLS_TEST__1', 1) returning id into i_code;
    insert into public.invite_codes (code, max_uses, active) values ('__RLS_TEST__OFF', 5, false);
    update public.profiles set invited_at = null, invite_code_id = null where id in (a::uuid, b::uuid);
    update auth.users set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) - 'beta_invited'
    where id = b::uuid;

    -- 소문자와 앞뒤 빈칸이 있어도 같은 코드로 본다
    i_joined := pg_temp.invite_as(b, ' __rls_test__1 ');
    i_again := pg_temp.invite_as(b, '__RLS_TEST__1');
    i_used_up := pg_temp.invite_as(a, '__RLS_TEST__1');
    i_invalid := pg_temp.invite_as(a, '__RLS_TEST__NONE');
    i_inactive := pg_temp.invite_as(a, '__RLS_TEST__OFF');

    select c.used_count into i_used from public.invite_codes c where c.id = i_code;
    select (p.invited_at is not null and p.invite_code_id = i_code) into i_b_ok
    from public.profiles p where p.id = b::uuid;
    select u.raw_app_meta_data ->> 'beta_invited' into i_meta from auth.users u where u.id = b::uuid;
    select (p.invited_at is null) into i_a_still from public.profiles p where p.id = a::uuid;

    raise exception using errcode = 'P0001', message = '__invite_try_done__';
  exception
    when others then
      if sqlerrm <> '__invite_try_done__' then
        i_error := sqlerrm;
      end if;
  end;
  insert into rls_result (test, expected, actual) values
    ('초대 코드 시험이 오류 없이 돎', 'null', coalesce(i_error, 'null')),
    ('B가 코드 넣음 (소문자·빈칸)', 'joined', coalesce(i_joined, 'null')),
    ('B가 같은 코드 다시 넣음', 'already_invited', coalesce(i_again, 'null')),
    ('두 번 넣어도 쓴 횟수는 1', '1', coalesce(i_used::text, 'null')),
    ('B의 초대 시각과 코드가 남음', 'true', coalesce(i_b_ok::text, 'null')),
    ('B의 로그인 토큰용 표시가 남음', 'true', coalesce(i_meta, 'null')),
    ('A가 다 쓴 코드 넣음', 'used_up', coalesce(i_used_up, 'null')),
    ('A가 없는 코드 넣음', 'invalid', coalesce(i_invalid, 'null')),
    ('A가 막은 코드 넣음', 'invalid', coalesce(i_inactive, 'null')),
    ('거절된 A는 초대되지 않음', 'true', coalesce(i_a_still::text, 'null'));

  -- 짧은 코드는 넣을 수 없다 (10자 이상, 20261219130000). 계속 넣어 보면 맞힐 수 있기 때문이다
  begin
    insert into public.invite_codes (code, max_uses) values ('__RLS_TS_', 1);
    i_short := 'inserted';
    raise exception using errcode = 'P0001', message = '__short_try_done__';
  exception
    when check_violation then
      i_short := 'rejected';
    when others then
      if sqlerrm <> '__short_try_done__' then
        i_short := sqlerrm;
      end if;
  end;
  insert into rls_result (test, expected, actual) values
    ('9자 초대 코드는 못 넣음', 'rejected', coalesce(i_short, 'null'));

  -- 사용자가 추가한 재료 (#303). A와 B가 하나씩 추가하고 서로의 번호를 써 본다. 끝에 일부러 오류를 내서 되돌린다
  begin
    insert into public.ingredient_aliases (alias, ingredient_id) values ('__rls_test__계란', ing);
    c_rows := c_rows || array['A가 재료 추가', 'added', pg_temp.value_as(a, format(c_add, ' __rls_test__인삼  A '))];
    select id into c_a from public.ingredients where owner_id = a::uuid and name = '__rls_test__인삼 A';
    c_rows := c_rows || array['띄어쓰기·대소문자만 다른 이름은 다시 만들지 않음', 'exists', pg_temp.value_as(a, format(c_add, '__RLS_test__인 삼a'))];
    c_rows := c_rows || array['A에게 1개만 생김', '1', (select count(*)::text from public.ingredients where owner_id = a::uuid and name like '\_\_rls%')];
    c_rows := c_rows || array['공식 이름은 만들지 않고 그 번호를 줌', ing::text, pg_temp.value_as(a,
      $q$select public.add_custom_ingredient('__rls_test__ 달걀', 'etc', '개', 'room') ->> 'ingredient_id'$q$)];
    c_rows := c_rows || array['별명은 만들지 않고 그 번호를 줌', ing::text, pg_temp.value_as(a,
      $q$select public.add_custom_ingredient('__rls_test__계란', 'etc', '개', 'room') ->> 'ingredient_id'$q$)];
    c_rows := c_rows || array['B는 같은 이름을 따로 추가함', 'added', pg_temp.value_as(b, format(c_add, '__rls_test__인삼 A'))];
    select id into c_b from public.ingredients where owner_id = b::uuid and name = '__rls_test__인삼 A';

    c_rows := c_rows || array['빈 이름', 'error 22023', pg_temp.value_as(a, format(c_add, '  '))];
    c_rows := c_rows || array['글자 없는 이름', 'error 22023', pg_temp.value_as(a, format(c_add, '123 !'))];
    c_rows := c_rows || array['31자 이름', 'error 22023', pg_temp.value_as(a, format(c_add, repeat('가', 31)))];
    c_rows := c_rows || array['보이지 않는 문자가 든 이름', 'error 22023', pg_temp.value_as(a, format(c_add, '인' || chr(8203) || '삼'))];
    c_rows := c_rows || array['빈칸으로 보이는 한글 채움 문자', 'error 22023', pg_temp.value_as(a, format(c_add, chr(12644)))];
    c_rows := c_rows || array['안 보이는 하이픈이 든 이름', 'error 22023', pg_temp.value_as(a, format(c_add, '인' || chr(173) || '삼'))];
    c_rows := c_rows || array['없는 분류', 'error 22023', pg_temp.value_as(a,
      $q$select public.add_custom_ingredient('__rls_test__분류', 'x', '개', 'room')::text$q$)];
    c_rows := c_rows || array['비어 있는 단위', 'error 22023', pg_temp.value_as(a,
      $q$select public.add_custom_ingredient('__rls_test__단위', 'etc', null, 'room')::text$q$)];

    c_rows := c_rows || array['A가 자기 재료를 봄', 'ok 1', pg_temp.rls_try(a, format('select 1 from public.ingredients where id = %s', c_a))];
    c_rows := c_rows || array['B에게 A의 재료 안 보임', 'ok 0', pg_temp.rls_try(b, format('select 1 from public.ingredients where id = %s', c_a))];
    c_rows := c_rows || array['로그인 안 하면 추가한 재료 안 보임', 'ok 0', pg_temp.rls_try('anon', 'select 1 from public.ingredients where owner_id is not null')];
    c_rows := c_rows || array['로그인 안 하면 재료 추가 못 함', 'denied', pg_temp.rls_try('anon', format(c_add, '__rls_test__가짜'))];
    c_rows := c_rows || array['A가 함수 없이 자기 재료 추가', 'error 42501', pg_temp.value_as(a, format(
      $q$insert into public.ingredients (name, category, default_unit, storage_type, owner_id) values ('__rls_test__직접', 'etc', '개', 'room', %L) returning 'ok'$q$, a))];
    c_rows := c_rows || array['A가 자기 재료 고치기', 'error 42501', pg_temp.value_as(a, format(
      $q$update public.ingredients set name = 'x' where id = %s returning 'ok'$q$, c_a))];
    c_rows := c_rows || array['A가 자기 재료 지우기', 'error 42501', pg_temp.value_as(a, format(
      $q$delete from public.ingredients where id = %s returning 'ok'$q$, c_a))];

    c_rows := c_rows || array['A가 자기 재료를 냉장고에 넣음', 'ok', pg_temp.value_as(a, format(c_inv, a, c_a))];
    c_rows := c_rows || array['A가 자기 재료를 제외 재료로 넣음', 'ok', pg_temp.value_as(a, format(c_pref, a, c_a))];
    c_rows := c_rows || array['A가 자기 재료로 인식 품목 저장', 'ok', pg_temp.value_as(a, format(c_item, rec, c_a))];
    c_rows := c_rows || array['A가 B의 재료를 냉장고에 넣음', 'error 42501', pg_temp.value_as(a, format(c_inv, a, c_b))];
    c_rows := c_rows || array['없는 번호도 똑같이 거절됨', 'error 42501', pg_temp.value_as(a, format(c_inv, a, 999999999))];
    c_rows := c_rows || array['A가 B의 재료를 제외 재료로 넣음', 'error 42501', pg_temp.value_as(a, format(c_pref, a, c_b))];
    c_rows := c_rows || array['A가 B의 재료로 인식 품목 저장', 'error 42501', pg_temp.value_as(a, format(c_item, rec, c_b))];
    c_rows := c_rows || array['A가 냉장고 재료를 B의 재료로 바꿈', 'error 42501', pg_temp.value_as(a, format(
      $q$update public.inventory set ingredient_id = %s where ingredient_id = %s returning 'ok'$q$, c_b, c_a))];
    c_rows := c_rows || array['A가 재료 설정을 B의 재료로 바꿈', 'error 42501', pg_temp.value_as(a, format(
      $q$update public.user_ingredient_prefs set ingredient_id = %s where ingredient_id = %s returning 'ok'$q$, c_b, c_a))];
    c_rows := c_rows || array['A가 인식 품목을 B의 재료로 바꿈', 'error 42501', pg_temp.value_as(a, format(
      $q$update public.recognition_items set ingredient_id = %s where ingredient_id = %s returning 'ok'$q$, c_b, c_a))];
    c_rows := c_rows || array['A가 재료 설정 함수에 B의 재료를 보냄', 'error 22023', pg_temp.value_as(a, format(
      $q$select public.update_ingredient_prefs('{}', array[%s]::bigint[])::text$q$, c_b))];
    c_rows := c_rows || array['추가한 재료는 보유 양념이 될 수 없음', 'error 22023', pg_temp.value_as(a, format(
      $q$select public.update_ingredient_prefs(array[%s]::bigint[], '{}')::text$q$, c_a))];

    -- 행동 기록에는 본인이 아무 번호나 적을 수 있다. 그 번호로 남의 재료 이름을 읽지 못한다
    c_rows := c_rows || array['A가 요리 기록에 B의 번호를 적음', 'ok 1', pg_temp.rls_keep(a, format(c_log, a, c_b))];
    c_rows := c_rows || array['소비 기록에 B의 재료 이름 안 나옴', '[]', pg_temp.value_as(a,
      $q$select public.consumption_calendar(date_trunc('month', now() at time zone 'Asia/Seoul')::date) #>> '{cooked,-1,ingredients}'$q$)];
    c_rows := c_rows || array['냉털 티켓에 B의 재료 이름 안 나옴', '[]', pg_temp.value_as(a,
      $q$select public.cooking_ticket('00000000-0000-0000-0000-000000000303') ->> 'ingredients'$q$)];
    c_rows := c_rows || array['B가 요리 기록에 자기 번호를 적음', 'ok 1', pg_temp.rls_keep(b, format(c_log, b, c_b))];
    c_rows := c_rows || array['냉털 티켓에 자기 재료 이름은 나옴', '__rls_test__인삼 A', pg_temp.value_as(b,
      $q$select public.cooking_ticket('00000000-0000-0000-0000-000000000303') #>> '{ingredients,0,name}'$q$)];

    -- 사전에 없는 레시피 재료를 이름이 같은 내 재료와 잇는다. A와 B의 재료 이름이 같아도 자기 것과만 이어진다
    insert into public.recipes (title, source, source_id) values ('__rls_test__인삼찜', '__rls_test_custom__', '1')
      returning id into c_recipe;
    insert into public.recipe_ingredients (recipe_id, ingredient_id, raw_text, recipe_name, is_optional) values
      (c_recipe, null, '__rls_test__인삼a(50g)', '__rls_test__인삼a', false),
      (c_recipe, null, '__rls_test__수삼 10g', '__rls_test__수삼', false),
      (c_recipe, ing, '__rls_test__인삼 A 1개', '__rls_test__인삼 A', false);
    c_rows := c_rows || array['레시피 재료가 A의 재료와 하나만 이어짐', c_a::text, pg_temp.value_as(a, format(
      'select string_agg(ingredient_id::text, '','') from public.my_recipe_ingredient_links where recipe_id = %s', c_recipe))];
    c_rows := c_rows || array['같은 레시피 재료가 B에게는 B의 재료와 이어짐', c_b::text, pg_temp.value_as(b, format(
      'select string_agg(ingredient_id::text, '','') from public.my_recipe_ingredient_links where recipe_id = %s', c_recipe))];
    c_rows := c_rows || array['로그인 안 하면 이어진 재료 못 읽음', 'denied', pg_temp.rls_try('anon', 'select 1 from public.my_recipe_ingredient_links')];
    c_rows := c_rows || array['A가 이은 재료로 요리 완료', 'completed', pg_temp.value_as(a, format(
      $q$select public.complete_cooking(gen_random_uuid(), %s, '[{"ingredient_id": %s, "mode": "quantity", "quantity": 50, "unit": "g"}]') ->> 'status'$q$, c_recipe, c_a))];
    c_rows := c_rows || array['쓴 만큼만 줄어듦', '50', (
      select trim_scale(sum(quantity))::text from public.inventory where user_id = a::uuid and ingredient_id = c_a)];
    c_rows := c_rows || array['A가 B의 재료로 요리 완료', 'error 22023', pg_temp.value_as(a, format(
      $q$select public.complete_cooking(gen_random_uuid(), %s, '[{"ingredient_id": %s, "mode": "all"}]')::text$q$, c_recipe, c_b))];
    c_rows := c_rows || array['사용자가 옮기기 함수 실행', 'error 42501', pg_temp.value_as(a, 'select public.merge_custom_ingredients()::text')];

    -- 한 사람이 100개까지
    insert into public.ingredients (name, category, default_unit, storage_type, owner_id)
      select '__rls_test__' || n, 'etc', '개', 'room', a::uuid
      from generate_series(1, 100 - (select count(*)::int from public.ingredients where owner_id = a::uuid)) n;
    c_rows := c_rows || array['101번째 재료', 'error 54000', pg_temp.value_as(a, format(c_add, '__rls_test__더'))];
    c_rows := c_rows || array['다 찼어도 있는 이름은 그 번호를 줌', 'exists', pg_temp.value_as(a, format(c_add, '__rls_test__인삼 A'))];

    -- 탈퇴
    delete from auth.users where id = a::uuid;
    c_rows := c_rows || array['탈퇴하면 추가한 재료도 지워짐', '0', (select count(*)::text from public.ingredients where owner_id = a::uuid)];
    c_rows := c_rows || array['익명으로 남은 인식 품목은 재료 번호가 빔', '1', (select count(*)::text from public.recognition_items
      where recognition_id = rec and raw_name = '__rls_test__' and ingredient_id is null)];
    c_rows := c_rows || array['다른 사람의 재료는 남음', '1', (select count(*)::text from public.ingredients where id = c_b)];

    -- 같은 이름이 공식 사전에 들어오면 관리자가 번호를 옮긴다
    insert into public.inventory (user_id, ingredient_id, source, quantity, unit, storage_type, updated_at)
      values (b::uuid, c_b, 'manual', 30, 'g', 'fridge', '2026-01-01');
    insert into public.user_ingredient_prefs (user_id, ingredient_id, kind) values (b::uuid, c_b, 'excluded');
    insert into public.ingredients (name, category, default_unit, storage_type) values ('__rls_test__인삼 A', 'vegetable', 'g', 'fridge')
      returning id into c_official;
    insert into public.user_ingredient_prefs (user_id, ingredient_id, kind) values (b::uuid, c_official, 'excluded');
    perform public.merge_custom_ingredients();
    c_rows := c_rows || array['옮긴 냉장고 재료의 양과 고친 시각은 그대로', '30 2026-01-01', (
      select trim_scale(quantity)::text || ' ' || updated_at::date::text from public.inventory where user_id = b::uuid and ingredient_id = c_official)];
    c_rows := c_rows || array['재료 설정은 하나로 합쳐짐', '1', (
      select count(*)::text from public.user_ingredient_prefs where user_id = b::uuid and ingredient_id = c_official)];
    c_rows := c_rows || array['요리 기록의 번호도 옮겨짐', '1', (
      select count(*)::text from public.event_logs where user_id = b::uuid
        and properties -> 'ingredients' @> jsonb_build_array(jsonb_build_object('ingredient_id', c_official)))];
    c_rows := c_rows || array['옮긴 뒤 개인 재료는 지워짐', '0', (select count(*)::text from public.ingredients where id = c_b)];
    raise exception using errcode = 'P0001', message = '__custom_try_done__';
  exception
    when others then
      if sqlerrm <> '__custom_try_done__' then
        c_error := sqlerrm;
      end if;
  end;
  insert into rls_result (test, expected, actual) values
    ('추가한 재료 시험이 오류 없이 돎', 'null', coalesce(c_error, 'null'));
  insert into rls_result (test, expected, actual)
  select c_rows[n], c_rows[n + 1], c_rows[n + 2] from generate_series(1, coalesce(array_length(c_rows, 1), 0), 3) n;

  -- 하루 분석 횟수 (AI-13). 사용량 표는 함수로만 바뀐다
  insert into rls_result (test, expected, actual) values
    ('A가 사용량 직접 넣기', 'denied', pg_temp.rls_try(a, format(
      $q$insert into public.recognition_usage (user_id, usage_date, used) values (%L, current_date, 1)$q$, a))),
    ('로그인 안 하면 횟수 함수 못 부름', 'denied', pg_temp.rls_try('anon',
      'select public.use_recognition_quota(2)'));

  -- 하루 2회로 불러 본다. A는 세 번, B는 한 번. 끝에 일부러 오류를 내서 이 안에서 한 일을 되돌린다
  begin
    delete from public.recognition_usage where user_id in (a::uuid, b::uuid);
    q_1 := pg_temp.quota_as(a, 2);
    q_2 := pg_temp.quota_as(a, 2);
    q_3 := pg_temp.quota_as(a, 2);
    q_b := pg_temp.quota_as(b, 2);
    q_bad := pg_temp.quota_as(a, 0);
    select u.used into q_used from public.recognition_usage u
    where u.user_id = a::uuid and u.usage_date = (now() at time zone 'Asia/Seoul')::date;
    q_read_a := pg_temp.rls_try(a, 'select * from public.recognition_usage');
    q_read_b := pg_temp.rls_try(b, format($q$select * from public.recognition_usage where user_id = %L$q$, a));
    q_update := pg_temp.rls_try(a, 'update public.recognition_usage set used = 1');
    q_delete := pg_temp.rls_try(a, 'delete from public.recognition_usage');
    raise exception using errcode = 'P0001', message = '__quota_try_done__';
  exception
    when others then
      if sqlerrm <> '__quota_try_done__' then
        q_error := sqlerrm;
      end if;
  end;
  insert into rls_result (test, expected, actual) values
    ('횟수 시험이 오류 없이 돎', 'null', coalesce(q_error, 'null')),
    ('A 첫째 분석', 'true', coalesce(q_1, 'null')),
    ('A 둘째 분석', 'true', coalesce(q_2, 'null')),
    ('A 셋째 분석은 거절', 'false', coalesce(q_3, 'null')),
    ('거절된 요청은 횟수를 안 씀', '2', coalesce(q_used::text, 'null')),
    ('B의 횟수는 A와 따로', 'true', coalesce(q_b, 'null')),
    ('하루 횟수 0은 오류', 'error 22023', coalesce(q_bad, 'null')),
    ('A가 자기 사용량 읽기', 'ok 1', coalesce(q_read_a, 'null')),
    ('B에게 A 사용량 안 보임', 'ok 0', coalesce(q_read_b, 'null')),
    ('A가 자기 사용량 고치기', 'denied', coalesce(q_update, 'null')),
    ('A가 자기 사용량 지우기', 'denied', coalesce(q_delete, 'null'));

  -- 로그인하지 않은 사람
  insert into rls_result (test, expected, actual) values
    ('로그인 안 해도 테스트 재료 읽힘', 'ok 1', pg_temp.rls_try('anon',
      $q$select * from public.ingredients where name = '__rls_test__달걀'$q$)),
    ('로그인 안 해도 테스트 레시피 읽힘', 'ok 1', pg_temp.rls_try('anon',
      $q$select * from public.recipes where source = '__rls_test__'$q$)),
    ('로그인 안 하면 냉장고 못 읽음', 'denied', pg_temp.rls_try('anon', 'select * from public.inventory')),
    ('로그인 안 하면 profiles 못 읽음', 'denied', pg_temp.rls_try('anon', 'select * from public.profiles'));

  -- 사전과 레시피는 로그인해도 못 고친다
  insert into rls_result (test, expected, actual) values
    ('로그인 사용자가 사전 추가', 'denied', pg_temp.rls_try(a,
      $q$insert into public.ingredients (name, category, default_unit, storage_type) values ('__rls_test__가짜', 'etc', '개', 'room')$q$)),
    ('로그인 사용자가 레시피 고치기', 'denied', pg_temp.rls_try(a,
      $q$update public.recipes set title = 'x' where source = '__rls_test__'$q$));

  -- SNS 레시피의 원본 영상 정보 (#289). 누구나 읽고, 추가·수정·삭제는 관리자만 한다.
  -- s_rec은 영상 정보가 있는 레시피, s_plain은 없는 레시피다.
  -- 두 레시피의 source_id가 '1'로 같아도 source가 달라서 들어간다
  select id into s_plain from public.recipes where source = '__rls_test__';
  insert into public.recipes (title, source, source_id) values ('__rls_test__두부칩', '__rls_test_sns__', '1')
    returning id into s_rec;
  insert into public.recipe_social_metadata (recipe_id, video_url, video_title, channel_name, reviewed_at, is_video_active)
    values (s_rec, 'https://example.com/__rls_test__', '__rls_test__영상', '__rls_test__채널', '2026-12-26', true);

  insert into rls_result (test, expected, actual)
  select '영상 정보 기본값: 인기 꺼짐, 추천 켜짐, 게시일 빈칸', 'false,true,true',
    concat_ws(',', m.is_trending::text, m.is_recommendable::text, (m.published_at is null)::text)
  from public.recipe_social_metadata m where m.recipe_id = s_rec;
  insert into rls_result (test, expected, actual) values
    ('로그인 안 해도 영상 정보 읽힘', 'ok 1', pg_temp.rls_try('anon', format(
      $q$select * from public.recipe_social_metadata where recipe_id = %s$q$, s_rec))),
    ('로그인 사용자가 영상 정보 읽기', 'ok 1', pg_temp.rls_try(a, format(
      $q$select * from public.recipe_social_metadata where recipe_id = %s$q$, s_rec))),
    ('영상 정보가 없는 레시피도 같이 읽힘', 'ok 1', pg_temp.rls_try(a, format(
      $q$select * from public.recipes r left join public.recipe_social_metadata m on m.recipe_id = r.id
         where r.id = %s and m.recipe_id is null$q$, s_plain))),
    -- 관리자는 똑같은 SQL이 되는데 사용자만 막히는지 같이 본다
    ('관리자는 영상 정보 추가됨', 'ok', pg_temp.admin_try(format(
      $q$insert into public.recipe_social_metadata (recipe_id, video_url, video_title, channel_name, reviewed_at, is_video_active)
         values (%s, 'https://example.com/x', 'x', 'x', '2026-12-26', true)$q$, s_plain))),
    ('로그인 사용자가 영상 정보 추가', 'denied', pg_temp.rls_try(a, format(
      $q$insert into public.recipe_social_metadata (recipe_id, video_url, video_title, channel_name, reviewed_at, is_video_active)
         values (%s, 'https://example.com/x', 'x', 'x', '2026-12-26', true)$q$, s_plain))),
    ('로그인 사용자가 영상 정보 고치기', 'denied', pg_temp.rls_try(a, format(
      $q$update public.recipe_social_metadata set is_trending = true where recipe_id = %s$q$, s_rec))),
    ('로그인 사용자가 영상 정보 지우기', 'denied', pg_temp.rls_try(a, format(
      $q$delete from public.recipe_social_metadata where recipe_id = %s$q$, s_rec))),
    ('로그인 안 하면 영상 정보 추가 못 함', 'denied', pg_temp.rls_try('anon', format(
      $q$insert into public.recipe_social_metadata (recipe_id, video_url, video_title, channel_name, reviewed_at, is_video_active)
         values (%s, 'https://example.com/x', 'x', 'x', '2026-12-26', true)$q$, s_plain))),
    ('로그인 안 하면 영상 정보 못 고침', 'denied', pg_temp.rls_try('anon', format(
      $q$update public.recipe_social_metadata set is_trending = true where recipe_id = %s$q$, s_rec))),
    ('로그인 안 하면 영상 정보 못 지움', 'denied', pg_temp.rls_try('anon', format(
      $q$delete from public.recipe_social_metadata where recipe_id = %s$q$, s_rec))),
    ('서버(service_role)는 영상 정보를 읽고 넣고 고치고 지움', 'true', (
      has_table_privilege('service_role', 'public.recipe_social_metadata', 'select')
      and has_table_privilege('service_role', 'public.recipe_social_metadata', 'insert')
      and has_table_privilege('service_role', 'public.recipe_social_metadata', 'update')
      and has_table_privilege('service_role', 'public.recipe_social_metadata', 'delete'))::text),
    ('영상 정보 표에 행 단위 보안이 켜져 있음', 'true', (
      select c.relrowsecurity::text from pg_class c where c.oid = 'public.recipe_social_metadata'::regclass));

  -- 23505: 중복, 23503: 가리키는 레시피가 없음, 23502: 꼭 넣을 칸이 빔, 23514: 값 규칙에 안 맞음
  insert into rls_result (test, expected, actual) values
    ('같은 recipe_id로 영상 정보 두 번', 'error 23505', pg_temp.admin_try(format(
      $q$insert into public.recipe_social_metadata (recipe_id, video_url, video_title, channel_name, reviewed_at, is_video_active)
         values (%s, 'https://example.com/x', 'x', 'x', '2026-12-26', true)$q$, s_rec))),
    ('없는 recipe_id로 영상 정보', 'error 23503', pg_temp.admin_try(
      $q$insert into public.recipe_social_metadata (recipe_id, video_url, video_title, channel_name, reviewed_at, is_video_active)
         values (-1, 'https://example.com/x', 'x', 'x', '2026-12-26', true)$q$)),
    ('영상 링크 표시 여부를 안 넣음 (기본값 없음)', 'error 23502', pg_temp.admin_try(format(
      $q$insert into public.recipe_social_metadata (recipe_id, video_url, video_title, channel_name, reviewed_at)
         values (%s, 'https://example.com/x', 'x', 'x', '2026-12-26')$q$, s_plain))),
    ('https가 아닌 영상 주소', 'error 23514', pg_temp.admin_try(format(
      $q$update public.recipe_social_metadata set video_url = 'http://example.com/x' where recipe_id = %s$q$, s_rec))),
    ('같은 출처와 원본 ID로 레시피 두 번', 'error 23505', pg_temp.admin_try(
      $q$insert into public.recipes (title, source, source_id) values ('__rls_test__중복', '__rls_test_sns__', '1')$q$));

  -- 인기 해제, 링크 비활성화, 추천 중지를 하나씩 한다. 매번 셋 다 켠 상태에서 시작해서,
  -- 바꾼 칸만 false가 되고 나머지 칸과 recipes 행(recipes.is_recommendable 포함)은 그대로인지 본다
  select to_jsonb(r) into s_recipe from public.recipes r where r.id = s_rec;
  foreach s_col in array array['is_trending', 'is_video_active', 'is_recommendable'] loop
    update public.recipe_social_metadata set is_trending = true, is_video_active = true, is_recommendable = true
      where recipe_id = s_rec;
    select to_jsonb(m) into s_before from public.recipe_social_metadata m where m.recipe_id = s_rec;
    execute format('update public.recipe_social_metadata set %I = false where recipe_id = %s', s_col, s_rec);
    select to_jsonb(m) into s_after from public.recipe_social_metadata m where m.recipe_id = s_rec;
    insert into rls_result (test, expected, actual)
    select s_col || '만 끄면 다른 값은 그대로', 'true',
      (s_after = s_before || jsonb_build_object(s_col, false) and to_jsonb(r) = s_recipe)::text
    from public.recipes r where r.id = s_rec;
  end loop;

  -- 규칙이 하나도 없는 표가 없다
  insert into rls_result (test, expected, actual)
  select '규칙 없는 표 없음', 'ok 0', 'ok ' || count(*)
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r'
    and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname);

  -- 정리: 이 파일이 넣은 것만 지운다
  delete from public.inventory where user_id in (a::uuid, b::uuid) and ingredient_id = ing;
  delete from public.recognitions where id in (rec, anon_rec);
  delete from public.user_ingredient_prefs where ingredient_id = ing;
  if made_group then delete from public.user_excluded_groups where user_id = a::uuid and group_key = 'tomato'; end if;
  delete from public.push_subscriptions where endpoint = 'https://__rls_test__';
  delete from public.event_logs where event_name = '__rls_test__' and user_id = a::uuid;
  delete from public.recipes where source in ('__rls_test__', '__rls_test_sns__');
  insert into rls_result (test, expected, actual)
  select '레시피를 지우면 영상 정보도 지워짐', '0', count(*)::text
  from public.recipe_social_metadata m where m.recipe_id = s_rec;
  delete from public.ingredients where id = ing;
  if made_a then delete from public.profiles where id = a::uuid; end if;
  if made_b then delete from public.profiles where id = b::uuid; end if;
end;
$$;

select no, test, expected, actual, pass from rls_result order by no;
