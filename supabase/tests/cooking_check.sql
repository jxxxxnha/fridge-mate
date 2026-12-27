-- 요리 완료 재고 차감 확인 (#294)
--
-- 쓰는 법
-- 1. Supabase 대시보드 Authentication > Users에 test-a@example.com, test-b@example.com이 있어야 한다 (rls_check.sql과 같은 테스트 사용자).
-- 2. SQL Editor에 이 파일 전체를 붙여 넣고 Run을 누른다.
-- 3. 결과 표의 pass 칸이 모두 true면 통과다.
--
-- 시험용 재료('__cook_test__'로 시작)와 레시피를 만들어 complete_cooking을 부르고, 끝나면 만든 것을 모두 지운다.
-- 재료를 따로 만드는 이유는 테스트 사용자가 원래 갖고 있던 재고를 건드리지 않으려는 것이다.
-- 개발용 DB에서는 SQL Editor에 붙여 넣어 돌려도 된다. 베타용 DB에서는 이 파일을 직접 돌리지 않고
-- `python3 scripts/run_db_checks.py --remote <베타용 ref>`로 돌린다. 시험 사용자 만들기부터 끝까지를
-- 한 트랜잭션으로 묶고 되돌려서 시험 데이터가 남지 않는다 (supabase/README.md "베타용 DB").


-- 사용자를 바꿔서 complete_cooking을 한 번 부르고 결과를 글자로 돌려준다.
-- 'completed', 'already_completed': 함수가 돌려준 status
-- 'error 22023' 등: 함수가 오류를 냈다 (그 호출이 한 일은 모두 되돌려진다)
-- 'denied': 부를 권한이 없다
create or replace function pg_temp.ck_call(who text, request uuid, recipe bigint, items jsonb)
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
    result := public.complete_cooking(request, recipe, items);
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

-- 한 사용자의 시험용 재고를 '달걀 6개, 두부 1모' 같은 글자로 돌려준다
create or replace function pg_temp.ck_stock(who uuid)
returns text
language sql
as $$
  select string_agg(format('%s %s%s%s', replace(i.name, '__cook_test__', ''), coalesce(trim_scale(inv.quantity)::text, '수량없음'), inv.unit,
    case when inv.status = 'active' then '' else '(' || inv.status || ')' end), ', ' order by i.name collate "C", inv.expires_at nulls last, inv.id)
  from public.inventory inv join public.ingredients i on i.id = inv.ingredient_id
  where inv.user_id = who and i.name like '\_\_cook\_test\_\_%';
$$;

create temp table ck_result (
  no serial,
  test text,
  expected text,
  actual text,
  pass boolean generated always as (expected is not distinct from actual) stored
);

do $$
declare
  a uuid;
  b uuid;
  made_a boolean := false;
  made_b boolean := false;
  tofu bigint;
  egg bigint;
  carrot bigint;
  leek bigint;
  cabbage bigint;
  chip bigint;
  roll bigint;
  mixed bigint;
  first_request uuid := gen_random_uuid();
  all_request uuid := gen_random_uuid();
  start_stock constant text := '달걀 6개, 당근 30g, 대파 30g, 두부 1모, 양배추 1개';
begin
  select id into a from auth.users where email = 'test-a@example.com';
  select id into b from auth.users where email = 'test-b@example.com';
  if a is null or b is null then
    raise exception 'Authentication > Users에서 test-a@example.com과 test-b@example.com을 먼저 만든다';
  end if;

  -- 준비 (관리자 권한으로)
  insert into public.profiles (id) values (a) on conflict do nothing;
  made_a := found;
  insert into public.profiles (id) values (b) on conflict do nothing;
  made_b := found;

  insert into public.ingredients (name, category, default_unit, storage_type) values
    ('__cook_test__두부', 'tofu_bean', 'g', 'fridge'), ('__cook_test__달걀', 'egg_dairy', '개', 'fridge'),
    ('__cook_test__당근', 'vegetable', '개', 'fridge'), ('__cook_test__대파', 'vegetable', '개', 'fridge'),
    ('__cook_test__양배추', 'vegetable', '개', 'fridge');
  select id into tofu from public.ingredients where name = '__cook_test__두부';
  select id into egg from public.ingredients where name = '__cook_test__달걀';
  select id into carrot from public.ingredients where name = '__cook_test__당근';
  select id into leek from public.ingredients where name = '__cook_test__대파';
  select id into cabbage from public.ingredients where name = '__cook_test__양배추';
  -- 환산값은 초기 데이터와 같은 값이다. 양배추는 일부러 넣지 않는다
  insert into public.ingredient_unit_conversions (ingredient_id, unit, amount, base_unit) values
    (tofu, '모', 300, 'g'), (egg, '개', 60, 'g'), (carrot, '개', 200, 'g'), (leek, '개', 70, 'g');

  insert into public.recipes (title, source, source_id) values ('__cook_test__두부칩', '__cook_test__', '1') returning id into chip;
  insert into public.recipes (title, source, source_id) values ('__cook_test__달걀말이', '__cook_test__', '2') returning id into roll;
  insert into public.recipes (title, source, source_id) values ('__cook_test__두부양배추', '__cook_test__', '3') returning id into mixed;
  insert into public.recipe_ingredients (recipe_id, ingredient_id, raw_text, quantity, unit) values
    (chip, tofu, '두부 150g', 150, 'g'),
    (roll, egg, '달걀 4개', 4, '개'), (roll, carrot, '당근 10g', 10, 'g'), (roll, leek, '대파 10g', 10, 'g'),
    (mixed, tofu, '두부 60g', 60, 'g'), (mixed, cabbage, '양배추 150g', 150, 'g');

  insert into public.inventory (user_id, ingredient_id, source, quantity, unit, storage_type)
  select u, s.id, 'manual', s.quantity, s.unit, 'fridge'
  from unnest(array[a, b]) u
  cross join (values (tofu, 1, '모'), (egg, 6, '개'), (carrot, 30, 'g'), (leek, 30, 'g'), (cabbage, 1, '개')) s(id, quantity, unit);
  insert into ck_result (test, expected, actual) values
    ('시작 재고', start_stock, pg_temp.ck_stock(a));

  -- 1. 두부 1모에서 150g(0.5모)을 쓰면 반 모가 남는다. 같은 요청을 다시 보내면 아무것도 바뀌지 않는다
  insert into ck_result (test, expected, actual) values
    ('두부칩: 0.5모 사용', 'completed', pg_temp.ck_call(a::text, first_request, chip,
      jsonb_build_array(jsonb_build_object('ingredient_id', tofu, 'mode', 'quantity', 'quantity', 0.5, 'unit', '모'))));
  insert into ck_result (test, expected, actual) values
    ('두부 반 모가 남음', '달걀 6개, 당근 30g, 대파 30g, 두부 0.5모, 양배추 1개', pg_temp.ck_stock(a)),
    ('같은 request_id로 다시 요청', 'already_completed', pg_temp.ck_call(a::text, first_request, chip,
      jsonb_build_array(jsonb_build_object('ingredient_id', tofu, 'mode', 'quantity', 'quantity', 0.5, 'unit', '모'))));
  insert into ck_result (test, expected, actual) values
    ('다시 요청해도 재고 그대로', '달걀 6개, 당근 30g, 대파 30g, 두부 0.5모, 양배추 1개', pg_temp.ck_stock(a)),
    ('요리 완료 기록은 한 줄이고 뺀 양은 0.5모', format('1 [{"mode": "quantity", "unit": "모", "quantity": 0.500000, "ingredient_id": %s}]', tofu),
      (select count(*) || ' ' || min((properties -> 'ingredients')::text) from public.event_logs
       where user_id = a and event_name = 'cooking_completed' and properties ->> 'request_id' = first_request::text)),
    ('다른 계정의 재고는 그대로', start_stock, pg_temp.ck_stock(b));

  -- 2. 개와 g이 섞인 레시피. g으로 보내도 개 재고에서 바꿔 뺀다
  insert into ck_result (test, expected, actual) values
    ('달걀말이: 달걀 4개, 당근과 대파 10g', 'completed', pg_temp.ck_call(a::text, gen_random_uuid(), roll, jsonb_build_array(
      jsonb_build_object('ingredient_id', egg, 'mode', 'quantity', 'quantity', 4, 'unit', '개'),
      jsonb_build_object('ingredient_id', carrot, 'mode', 'quantity', 'quantity', 10, 'unit', 'g'),
      jsonb_build_object('ingredient_id', leek, 'mode', 'quantity', 'quantity', 10, 'unit', 'g'))));
  insert into ck_result (test, expected, actual) values
    ('달걀 2개, 당근과 대파 20g이 남음', '달걀 2개, 당근 20g, 대파 20g, 두부 0.5모, 양배추 1개', pg_temp.ck_stock(a)),
    ('달걀 60g 사용', 'completed', pg_temp.ck_call(a::text, gen_random_uuid(), roll,
      jsonb_build_array(jsonb_build_object('ingredient_id', egg, 'mode', 'quantity', 'quantity', 60, 'unit', 'g'))));
  insert into ck_result (test, expected, actual) values
    ('달걀 1개가 남음', '달걀 1개, 당근 20g, 대파 20g, 두부 0.5모, 양배추 1개', pg_temp.ck_stock(a));

  -- 3. 환산값이 없는 재료는 다 썼다고 할 때만 뺀다
  insert into ck_result (test, expected, actual) values
    ('양배추를 고르지 않고 두부만 0.2모', 'completed', pg_temp.ck_call(a::text, gen_random_uuid(), mixed,
      jsonb_build_array(jsonb_build_object('ingredient_id', tofu, 'mode', 'quantity', 'quantity', 0.2, 'unit', '모'))));
  insert into ck_result (test, expected, actual) values
    ('양배추는 그대로', '달걀 1개, 당근 20g, 대파 20g, 두부 0.3모, 양배추 1개', pg_temp.ck_stock(a)),
    ('개 재고에서 양배추 150g을 빼 달라고 하면 거절', 'error 22023', pg_temp.ck_call(a::text, gen_random_uuid(), mixed, jsonb_build_array(
      jsonb_build_object('ingredient_id', tofu, 'mode', 'quantity', 'quantity', 0.1, 'unit', '모'),
      jsonb_build_object('ingredient_id', cabbage, 'mode', 'quantity', 'quantity', 150, 'unit', 'g'))));
  insert into ck_result (test, expected, actual) values
    ('거절되면 앞에서 뺀 두부도 그대로', '달걀 1개, 당근 20g, 대파 20g, 두부 0.3모, 양배추 1개', pg_temp.ck_stock(a)),
    ('양배추를 다 씀', 'completed', pg_temp.ck_call(a::text, gen_random_uuid(), mixed,
      jsonb_build_array(jsonb_build_object('ingredient_id', cabbage, 'mode', 'all'))));
  insert into ck_result (test, expected, actual) values
    ('다 썼다고 하면 양배추가 끝남', '달걀 1개, 당근 20g, 대파 20g, 두부 0.3모, 양배추 0개(consumed)', pg_temp.ck_stock(a));

  -- 4. 계정마다 따로 센다. 남의 request_id와 같아도 본인 재고에서 한 번 뺀다
  insert into ck_result (test, expected, actual) values
    ('다른 계정이 같은 request_id로 요청', 'completed', pg_temp.ck_call(b::text, first_request, chip,
      jsonb_build_array(jsonb_build_object('ingredient_id', tofu, 'mode', 'quantity', 'quantity', 0.5, 'unit', '모'))));
  insert into ck_result (test, expected, actual) values
    ('요청한 계정의 재고만 바뀜', '달걀 6개, 당근 30g, 대파 30g, 두부 0.5모, 양배추 1개', pg_temp.ck_stock(b)),
    ('먼저 쓴 계정의 재고는 그대로', '달걀 1개, 당근 20g, 대파 20g, 두부 0.3모, 양배추 0개(consumed)', pg_temp.ck_stock(a)),
    ('로그인 안 하면 못 부름', 'denied', pg_temp.ck_call('anon', gen_random_uuid(), chip, '[]'));

  -- 5. 수량이 없는 재고(null). 양을 정해서는 못 빼고, 다 썼다고 할 때만 끝낸다
  update public.inventory set quantity = null, unit = 'g' where user_id = b and ingredient_id = tofu;
  insert into ck_result (test, expected, actual) values
    ('수량이 없는 두부에서 150g을 빼 달라고 하면 거절', 'error 22023', pg_temp.ck_call(b::text, gen_random_uuid(), mixed, jsonb_build_array(
      jsonb_build_object('ingredient_id', cabbage, 'mode', 'all'),
      jsonb_build_object('ingredient_id', tofu, 'mode', 'quantity', 'quantity', 150, 'unit', 'g'))));
  insert into ck_result (test, expected, actual) values
    ('거절되면 앞에서 뺀 양배추도 그대로', '달걀 6개, 당근 30g, 대파 30g, 두부 수량없음g, 양배추 1개', pg_temp.ck_stock(b));

  -- 200g과 수량이 없는 줄이 같이 있을 때. 200g을 먼저 빼고 모자란 만큼 없는 줄에서 빼야 하면 모두 되돌린다
  insert into public.inventory (user_id, ingredient_id, source, quantity, unit, storage_type, expires_at, expires_source)
  values (b, tofu, 'manual', 200, 'g', 'fridge', (now() at time zone 'Asia/Seoul')::date + 1, 'user');
  insert into ck_result (test, expected, actual) values
    ('두부 200g과 수량 없는 줄에서 250g을 빼 달라고 하면 거절', 'error 22023', pg_temp.ck_call(b::text, gen_random_uuid(), chip,
      jsonb_build_array(jsonb_build_object('ingredient_id', tofu, 'mode', 'quantity', 'quantity', 250, 'unit', 'g'))));
  insert into ck_result (test, expected, actual) values
    ('두 줄 모두 그대로', '달걀 6개, 당근 30g, 대파 30g, 두부 200g, 두부 수량없음g, 양배추 1개', pg_temp.ck_stock(b)),
    ('두부를 다 씀', 'completed', pg_temp.ck_call(b::text, all_request, chip,
      jsonb_build_array(jsonb_build_object('ingredient_id', tofu, 'mode', 'all'))));
  insert into ck_result (test, expected, actual) values
    ('두 줄 모두 끝남', '달걀 6개, 당근 30g, 대파 30g, 두부 0g(consumed), 두부 0g(consumed), 양배추 1개', pg_temp.ck_stock(b)),
    ('기록에 수량 없는 줄은 null로 남음', '[200, null]',
      (select jsonb_path_query_array(properties, '$.ingredients[*].quantity')::text from public.event_logs
       where user_id = b and event_name = 'cooking_completed' and properties ->> 'request_id' = all_request::text));

  -- 정리: 만든 것을 모두 지운다
  delete from public.event_logs where user_id in (a, b) and event_name = 'cooking_completed'
    and properties ->> 'recipe_id' in (chip::text, roll::text, mixed::text);
  delete from public.inventory where ingredient_id in (tofu, egg, carrot, leek, cabbage);
  delete from public.recipes where id in (chip, roll, mixed);
  delete from public.ingredients where id in (tofu, egg, carrot, leek, cabbage);
  if made_a then delete from public.profiles where id = a; end if;
  if made_b then delete from public.profiles where id = b; end if;
  -- profiles를 지우면 탈퇴 기록이 남는다. 이 트랜잭션에서 생긴 것만 지운다
  if made_a or made_b then delete from public.withdrawn_users where withdrawn_at = now(); end if;
end;
$$;

select no, test, expected, actual, pass from ck_result order by no;
