-- 사전에 없는 재료를 사용자가 직접 추가한다 (#303, 첫 번째 PR)
--
-- ingredients에 주인 칸(owner_id)을 더한다. 비어 있으면 모두가 쓰는 공식 재료, 값이 있으면 그 사용자만 쓰는 재료다.
-- 냉장고, 알림, 상세 화면이 모두 재료 번호로 이름을 읽어서 표를 나누지 않았다.
--
-- 다른 사람의 재료는 보이지 않고, 그 번호로 저장할 수도 없다.
-- - 읽기: ingredients의 읽기 규칙을 "주인이 없거나 내 것"으로 좁힌다.
-- - 저장: 외래 키는 RLS를 보지 않아서 남의 재료 번호도 통과한다. 그래서 재료 번호를 담는 표마다 규칙을 더한다.
-- - RLS를 건너뛰는 함수(consumption_calendar, cooking_ticket): 행동 기록은 본인이 아무 번호나 적어 넣을 수 있다.
--   그 번호로 남의 재료 이름을 읽지 못하게 함수 안에서 주인을 본다.
--
-- 이 파일을 올린 뒤에는 새 seed.sql을 넣어야 한다. 예전 seed.sql은 on conflict (name)이 맞는 제약을 찾지 못해 멈춘다.


-- ============================================================
-- 비교용 이름
-- ============================================================
-- 띄어쓰기와 영문 대소문자만 무시한다. 나머지는 한 글자라도 다르면 다른 재료다 (인삼과 수삼).
-- collate "C": 영문 A~Z만 소문자로 바꾸고, DB의 언어 설정이 달라도 결과가 같다.
-- \s는 "C"에서 보통 빈칸만 잡으므로 웹에서 붙여 넣을 때 섞이는 빈칸 글자를 따로 적는다.
create function public.ingredient_name_key(p_name text)
returns text
language sql
immutable
strict
parallel safe
set search_path = ''
as $$
  select lower(regexp_replace(
    p_name collate "C", '[\s\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+', '', 'g'
  ) collate "C");
$$;
revoke execute on function public.ingredient_name_key(text) from public, anon, authenticated;
-- 비교용 이름 칸은 행을 넣는 역할의 권한으로 계산된다. 사전에 직접 쓰는 역할은 service_role뿐이다
grant execute on function public.ingredient_name_key(text) to service_role;


-- ============================================================
-- ingredients: 주인과 비교용 이름
-- ============================================================
alter table public.ingredients
  add column owner_id uuid references public.profiles (id) on delete cascade,
  add column name_key text not null generated always as (public.ingredient_name_key(name)) stored;

-- 이름은 공식 재료끼리, 그리고 한 사람의 재료끼리만 겹치지 않는다.
alter table public.ingredients drop constraint ingredients_name_key;
create unique index ingredients_official_name_key on public.ingredients (name) where owner_id is null;
create unique index ingredients_owner_name_key on public.ingredients (owner_id, name_key) where owner_id is not null;

-- 사용자가 추가한 재료는 기본 양념이나 항상 있는 재료가 될 수 없고, 기본 소비기한도 없다.
-- 이름은 30자까지다. 레시피 1,156개에 나오는 재료 이름 1,698가지 가운데 가장 긴 것이 13자다.
alter table public.ingredients add constraint ingredients_custom_check check (
  owner_id is null
  or (
    char_length(name) between 1 and 30
    and not is_basic_seasoning
    and not is_always_available
    and shelf_life_fridge_days is null
    and shelf_life_freezer_days is null
    and shelf_life_room_days is null
    and shelf_life_source is null
  )
);

-- 로그인하지 않으면 auth.uid()가 null이라 공식 재료만 보인다.
alter policy "누구나 읽기" on public.ingredients
  using (owner_id is null or owner_id = (select auth.uid()));
alter policy "누구나 읽기" on public.ingredients rename to "공식 재료와 내 재료 읽기";


-- ============================================================
-- 남의 재료 번호로 저장하지 못하게 막기
-- ============================================================
-- as restrictive: 이미 있는 "본인" 규칙을 통과해도 이 규칙까지 맞아야 한다.
-- 없는 번호와 남의 번호가 똑같이 규칙 위반으로 거절되어, 그 번호가 있는지도 알 수 없다.

create policy "쓸 수 있는 재료만 추가" on public.inventory
  as restrictive for insert to authenticated
  with check (exists (
    select 1 from public.ingredients i
    where i.id = inventory.ingredient_id and (i.owner_id is null or i.owner_id = (select auth.uid()))
  ));

create policy "쓸 수 있는 재료로만 고치기" on public.inventory
  as restrictive for update to authenticated
  using (true)
  with check (exists (
    select 1 from public.ingredients i
    where i.id = inventory.ingredient_id and (i.owner_id is null or i.owner_id = (select auth.uid()))
  ));

create policy "쓸 수 있는 재료만 추가" on public.user_ingredient_prefs
  as restrictive for insert to authenticated
  with check (exists (
    select 1 from public.ingredients i
    where i.id = user_ingredient_prefs.ingredient_id and (i.owner_id is null or i.owner_id = (select auth.uid()))
  ));

create policy "쓸 수 있는 재료로만 고치기" on public.user_ingredient_prefs
  as restrictive for update to authenticated
  using (true)
  with check (exists (
    select 1 from public.ingredients i
    where i.id = user_ingredient_prefs.ingredient_id and (i.owner_id is null or i.owner_id = (select auth.uid()))
  ));

-- 사전에서 찾지 못한 품목은 재료 번호가 비어 있다.
create policy "쓸 수 있는 재료만 추가" on public.recognition_items
  as restrictive for insert to authenticated
  with check (ingredient_id is null or exists (
    select 1 from public.ingredients i
    where i.id = recognition_items.ingredient_id and (i.owner_id is null or i.owner_id = (select auth.uid()))
  ));

create policy "쓸 수 있는 재료로만 고치기" on public.recognition_items
  as restrictive for update to authenticated
  using (true)
  with check (ingredient_id is null or exists (
    select 1 from public.ingredients i
    where i.id = recognition_items.ingredient_id and (i.owner_id is null or i.owner_id = (select auth.uid()))
  ));


-- ============================================================
-- 재료 추가
-- ============================================================
-- 로그인한 사용자에게 ingredients 쓰기 권한은 주지 않는다. 이름 겹침과 개수 제한을 건너뛰지 못하게 이 함수로만 넣는다.
-- security definer: 그래서 함수 주인의 권한으로 넣는다. 주인은 요청 값이 아니라 로그인한 사용자로 정한다.
--
-- 돌려주는 값: { "status": "added" | "exists", "ingredient_id": 번호 }
--   exists: 공식 이름이나 별명, 내가 전에 추가한 이름이 이미 있어 새로 만들지 않고 그 번호를 준다
-- 오류: 28000 not_logged_in, P0002 profile_not_found, 22023 invalid_input, 54000 too_many_ingredients
--   오류 글에 이름을 넣지 않는다. 표의 조건에 걸린 행은 DB 기록에 이름이 남으므로 안에서 잡아 바꾼다.
create function public.add_custom_ingredient(
  p_name text,
  p_category text,
  p_default_unit text,
  p_storage_type text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_name text;
  v_key text;
  v_id bigint;
begin
  if v_user is null then
    raise exception 'not_logged_in' using errcode = '28000';
  end if;

  -- 앞뒤 빈칸을 떼고 이어진 빈칸은 하나로 줄인다. NFC: 맥에서 자모로 나뉜 한글을 합친다
  v_name := btrim(regexp_replace(
    normalize(p_name, nfc), '[\s\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+', ' ', 'g'
  ));
  -- 글자가 하나도 없는 이름과, 눈에 보이지 않거나 글 방향을 바꾸는 문자가 든 이름은 받지 않는다. 알림 문구에도 들어간다.
  -- 한글 채움 문자(u3164)처럼 글자로 세지만 빈칸으로 보이는 것도 막는다. web/src/lib/custom-ingredient.ts와 같은 목록이다
  if v_name is null or char_length(v_name) > 30 or v_name !~ '[[:alpha:]]'
    or v_name ~ '[\u0001-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u2800\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\ufffb\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0000-\U000e0fff]' then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  v_key := public.ingredient_name_key(v_name);

  -- 본인 profiles 행을 잠근다. 동시에 두 번 추가해도 이름이 겹치거나 개수 제한을 넘지 않는다
  perform 1 from public.profiles p where p.id = v_user for update;
  if not found then
    raise exception 'profile_not_found' using errcode = 'P0002';
  end if;

  select found.id into v_id from (
    select i.id, 1 as ord from public.ingredients i where i.owner_id is null and i.name_key = v_key
    union all
    select a.ingredient_id, 2 from public.ingredient_aliases a where public.ingredient_name_key(a.alias) = v_key
    union all
    select i.id, 3 from public.ingredients i where i.owner_id = v_user and i.name_key = v_key
  ) found
  order by found.ord, found.id
  limit 1;
  if v_id is not null then
    return jsonb_build_object('status', 'exists', 'ingredient_id', v_id);
  end if;

  -- 한 사람이 100개까지. 화면이 사전을 한 번에 받는데 Supabase는 한 번에 1000행까지만 준다
  if (select count(*) from public.ingredients i where i.owner_id = v_user) >= 100 then
    raise exception 'too_many_ingredients' using errcode = '54000';
  end if;

  begin
    insert into public.ingredients (name, category, default_unit, storage_type, owner_id)
    values (v_name, p_category, p_default_unit, p_storage_type, v_user)
    returning id into v_id;
  exception when check_violation or not_null_violation then
    raise exception 'invalid_input' using errcode = '22023';
  end;
  return jsonb_build_object('status', 'added', 'ingredient_id', v_id);
end;
$$;

revoke execute on function public.add_custom_ingredient(text, text, text, text) from public, anon;
grant execute on function public.add_custom_ingredient(text, text, text, text) to authenticated;


-- ============================================================
-- RLS를 건너뛰는 함수에서 남의 재료 이름 막기
-- ============================================================
-- 두 함수는 재료 번호로 이름을 찾는 곳에 주인 조건만 더했다. 나머지는 앞 마이그레이션과 같다
-- (20261225120000_consumption_calendar.sql, 20261225130000_cooking_ticket.sql).

create or replace function public.consumption_calendar(p_month date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_from timestamptz;
  v_to timestamptz;
begin
  if v_user is null then
    raise exception 'not_logged_in' using errcode = '28000';
  end if;
  -- 그달 1일만 받는다. 다른 날이면 화면이 달을 잘못 만든 것이다
  if p_month is null or extract(day from p_month) <> 1 then
    raise exception 'invalid_month' using errcode = '22023';
  end if;

  -- 그달 1일 0시부터 다음 달 1일 0시 전까지 (한국 시간)
  v_from := p_month::timestamp at time zone 'Asia/Seoul';
  v_to := (p_month + interval '1 month') at time zone 'Asia/Seoul';

  return jsonb_build_object(
    'finished', coalesce((
      select jsonb_agg(jsonb_build_object(
          'ingredient_id', inv.ingredient_id,
          'name', i.name,
          'status', inv.status,
          'day', (inv.finished_at at time zone 'Asia/Seoul')::date,
          'expires_at', inv.expires_at,
          'by_cooking', inv.status = 'consumed' and exists (
            select 1 from public.event_logs e
            where e.user_id = v_user
              and e.event_name = 'cooking_completed'
              and e.created_at = inv.finished_at
          )
        ) order by inv.finished_at, inv.id)
      from public.inventory inv
      join public.ingredients i on i.id = inv.ingredient_id
        and (i.owner_id is null or i.owner_id = v_user)
      where inv.user_id = v_user
        and inv.status in ('consumed', 'discarded')
        and inv.finished_at >= v_from
        and inv.finished_at < v_to
    ), '[]'::jsonb),
    'cooked', coalesce((
      select jsonb_agg(jsonb_build_object(
          'recipe_id', r.id,
          'title', r.title,
          'image_url', r.image_url,
          'day', (e.created_at at time zone 'Asia/Seoul')::date,
          'ingredients', coalesce((
            select jsonb_agg(jsonb_build_object('ingredient_id', ing.id, 'name', ing.name) order by used.first_ord)
            from (
              select item.ingredient_id, min(item.ord) as first_ord
              from (
                -- 번호 모양이 맞을 때만 숫자로 바꾼다. case 밖에서 바꾸면 틀린 값 하나에 함수 전체가 멈춘다
                select
                  case when (element.value ->> 'ingredient_id') ~ '^[0-9]{1,18}$'
                    then (element.value ->> 'ingredient_id')::bigint end as ingredient_id,
                  element.ord
                from jsonb_array_elements(
                  case when jsonb_typeof(e.properties -> 'ingredients') = 'array'
                    then e.properties -> 'ingredients' else '[]'::jsonb end
                ) with ordinality as element(value, ord)
              ) item
              where item.ingredient_id is not null
              group by item.ingredient_id
            ) used
            join public.ingredients ing on ing.id = used.ingredient_id
              and (ing.owner_id is null or ing.owner_id = v_user)
          ), '[]'::jsonb),
          'used_up', (
            select count(*)
            from public.inventory spent
            where spent.user_id = v_user
              and spent.status = 'consumed'
              and spent.finished_at = e.created_at
          )
        ) order by e.created_at, e.id)
      from public.event_logs e
      left join public.recipes r
        on r.id = case when (e.properties ->> 'recipe_id') ~ '^[0-9]{1,18}$'
          then (e.properties ->> 'recipe_id')::bigint end
      where e.user_id = v_user
        and e.event_name = 'cooking_completed'
        and e.created_at >= v_from
        and e.created_at < v_to
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.cooking_ticket(p_request_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_log record;
  v_month_from timestamptz;
begin
  if v_user is null then
    raise exception 'not_logged_in' using errcode = '28000';
  end if;

  select e.id, e.created_at, e.properties into v_log
  from public.event_logs e
  where e.user_id = v_user
    and e.event_name = 'cooking_completed'
    and e.properties ->> 'request_id' = p_request_id::text;
  if not found then
    return null;
  end if;

  -- 그달 1일 0시 (한국 시간)
  v_month_from := date_trunc('month', v_log.created_at at time zone 'Asia/Seoul') at time zone 'Asia/Seoul';

  return (
    select jsonb_build_object(
      'completed_at', v_log.created_at,
      'title', r.title,
      'image_url', r.image_url,
      'servings', r.servings,
      'month_count', (
        select count(*)
        from public.event_logs e
        where e.user_id = v_user
          and e.event_name = 'cooking_completed'
          and e.created_at >= v_month_from
          and (e.created_at, e.id) <= (v_log.created_at, v_log.id)
      ),
      'used_up', (
        select count(*)
        from public.inventory spent
        where spent.user_id = v_user
          and spent.status = 'consumed'
          and spent.finished_at = v_log.created_at
      ),
      'ingredients', coalesce((
        select jsonb_agg(jsonb_build_object(
            'ingredient_id', ing.id,
            'name', ing.name,
            'expires_at', (
              select min(touched.expires_at)
              from public.inventory touched
              where touched.user_id = v_user
                and touched.ingredient_id = ing.id
                and touched.updated_at = v_log.created_at
            )
          ) order by used.first_ord)
        from (
          select item.ingredient_id, min(item.ord) as first_ord
          from (
            -- 번호 모양이 맞을 때만 숫자로 바꾼다. case 밖에서 바꾸면 틀린 값 하나에 함수 전체가 멈춘다
            select
              case when (element.value ->> 'ingredient_id') ~ '^[0-9]{1,18}$'
                then (element.value ->> 'ingredient_id')::bigint end as ingredient_id,
              element.ord
            from jsonb_array_elements(
              case when jsonb_typeof(v_log.properties -> 'ingredients') = 'array'
                then v_log.properties -> 'ingredients' else '[]'::jsonb end
            ) with ordinality as element(value, ord)
          ) item
          where item.ingredient_id is not null
          group by item.ingredient_id
        ) used
        join public.ingredients ing on ing.id = used.ingredient_id
          and (ing.owner_id is null or ing.owner_id = v_user)
      ), '[]'::jsonb)
    )
    from (select 1) one
    left join public.recipes r
      on r.id = case when (v_log.properties ->> 'recipe_id') ~ '^[0-9]{1,18}$'
        then (v_log.properties ->> 'recipe_id')::bigint end
  );
end;
$$;
