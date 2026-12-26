-- 사용자가 추가한 재료를 레시피와 잇는다 (#303, 두 번째 PR)
--
-- 레시피 재료 가운데 사전에 없는 것은 재료 번호가 비어 있고 원문만 있다. 이름 칸을 더해서,
-- 띄어쓰기와 영문 대소문자만 무시하고 똑같은 이름의 내 재료와 잇는다. 공식 재료와 이어진 행은 건드리지 않는다.
-- 잇는 규칙은 my_recipe_ingredient_links 하나에만 둔다. 추천, 검색, 레시피 상세, 요리 완료가 모두 이것을 읽는다.
--
-- 이름 칸은 새 seed.sql이 채운다. 그 전까지는 이어지는 재료가 없을 뿐 다른 동작은 그대로다.


-- ============================================================
-- recipe_ingredients: 재료 이름
-- ============================================================
-- 원문("인삼(50g)")에서 양을 뺀 이름("인삼"). seed-data/all-recipe-ingredients.json의 ingredient_name이다.
-- if not exists: #312가 같은 뜻의 같은 칸을 먼저 만들었을 수 있다
alter table public.recipe_ingredients add column if not exists recipe_name text;
alter table public.recipe_ingredients
  add column recipe_name_key text generated always as (public.ingredient_name_key(recipe_name)) stored;
create index recipe_ingredients_unlinked_name_key_idx
  on public.recipe_ingredients (recipe_name_key) where ingredient_id is null;


-- ============================================================
-- 레시피 재료와 내 재료를 잇는 곳
-- ============================================================
-- 한 사람 안에서 비교용 이름이 겹치지 않아서 레시피 재료 한 줄에 내 재료는 많아야 하나다.
-- security_invoker: 부른 사용자의 권한과 RLS로 읽는다. RLS를 건너뛰는 함수에서 읽어도 내 것만 나오게 주인을 한 번 더 본다.
create view public.my_recipe_ingredient_links
with (security_invoker = true) as
select
  ri.id as recipe_ingredient_id,
  ri.recipe_id,
  i.id as ingredient_id,
  i.name,
  i.category
from public.recipe_ingredients ri
join public.ingredients i on i.name_key = ri.recipe_name_key
where ri.ingredient_id is null
  and i.owner_id = (select auth.uid());

revoke all on public.my_recipe_ingredient_links from public, anon, authenticated;
grant select on public.my_recipe_ingredient_links to authenticated;


-- ============================================================
-- 요리 완료: 이름으로 이은 내 재료도 받기
-- ============================================================
-- "레시피에 있는 재료인가" 검사에 이름으로 이은 내 재료를 더했다. 나머지는 앞 마이그레이션과 같다
-- (20261214120000_complete_cooking_rounding_remainder.sql).
create or replace function public.complete_cooking(
  p_request_id uuid,
  p_recipe_id bigint,
  p_ingredients jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_item jsonb;
  v_ingredient_id bigint;
  v_mode text;
  v_unit text;
  v_remaining numeric;
  v_taken numeric;
  v_input_base text;
  v_input_factor numeric;
  v_stock_base text;
  v_stock_factor numeric;
  v_found_stock boolean;
  v_item_taken boolean;
  v_stock record;
  v_seen bigint[] := '{}';
  v_log_items jsonb := '[]'::jsonb;
begin
  if v_user is null then
    raise exception 'not_logged_in' using errcode = '28000';
  end if;
  if p_request_id is null or p_recipe_id is null
    or jsonb_typeof(p_ingredients) is distinct from 'array' then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  -- 같은 제출의 동시 요청을 직렬화한다. 첫 요청이 끝난 뒤에만 두 번째가 중복 여부를 확인한다.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_user::text || ':' || p_request_id::text, 0));
  if exists (
    select 1 from public.event_logs e
    where e.user_id = v_user and e.event_name = 'cooking_completed'
      and e.properties ->> 'request_id' = p_request_id::text
  ) then
    return jsonb_build_object('status', 'already_completed');
  end if;
  if not exists (select 1 from public.recipes r where r.id = p_recipe_id) then
    raise exception 'recipe_not_found' using errcode = 'P0002';
  end if;

  for v_item in select value from jsonb_array_elements(p_ingredients) loop
    if jsonb_typeof(v_item) is distinct from 'object'
      or jsonb_typeof(v_item -> 'ingredient_id') is distinct from 'number'
      or jsonb_typeof(v_item -> 'mode') is distinct from 'string' then
      raise exception 'invalid_item' using errcode = '22023';
    end if;
    v_ingredient_id := (v_item ->> 'ingredient_id')::bigint;
    v_mode := v_item ->> 'mode';
    if v_ingredient_id = any(v_seen) or v_mode not in ('quantity', 'all') then
      raise exception 'invalid_item' using errcode = '22023';
    end if;
    v_seen := pg_catalog.array_append(v_seen, v_ingredient_id);

    -- 화면 값은 신뢰하지 않는다. 실제 레시피의 선택이 아닌 주재료만 처리한다.
    if not exists (
      select 1 from public.recipe_ingredients ri
      join public.ingredients i on i.id = ri.ingredient_id
      where ri.recipe_id = p_recipe_id and ri.ingredient_id = v_ingredient_id
        and not ri.is_optional and i.category <> 'sauce'
    ) and not exists (
      -- 사전에 없어 번호가 빈 재료는 이름이 같은 내 재료로 처리한다
      select 1 from public.my_recipe_ingredient_links link
      join public.recipe_ingredients ri on ri.id = link.recipe_ingredient_id
      join public.ingredients i on i.id = link.ingredient_id
      where link.recipe_id = p_recipe_id and link.ingredient_id = v_ingredient_id
        and i.owner_id = v_user
        and not ri.is_optional and i.category <> 'sauce'
    ) then
      raise exception 'ingredient_not_in_recipe' using errcode = '22023';
    end if;

    if v_mode = 'quantity' then
      if jsonb_typeof(v_item -> 'quantity') is distinct from 'number'
        or jsonb_typeof(v_item -> 'unit') is distinct from 'string' then
        raise exception 'invalid_quantity' using errcode = '22023';
      end if;
      v_remaining := (v_item ->> 'quantity')::numeric;
      v_unit := v_item ->> 'unit';
      if v_remaining < 0 or v_unit = '' then
        raise exception 'invalid_quantity' using errcode = '22023';
      end if;
      if v_remaining = 0 then
        continue;
      end if;
      select base_unit, factor into v_input_base, v_input_factor
      from public.cooking_unit_factor(v_ingredient_id, v_unit);
      if v_input_factor is null then
        raise exception 'unit_mismatch' using errcode = '22023';
      end if;
    else
      if v_item ? 'quantity' or v_item ? 'unit' then
        raise exception 'invalid_item' using errcode = '22023';
      end if;
      v_remaining := null;
      v_unit := null;
    end if;

    v_found_stock := false;
    v_item_taken := false;
    -- 같은 재료의 활성 재고를 소비기한이 빠른 순서로 잠근다. 날짜가 없으면 마지막이다.
    for v_stock in
      select inv.id, inv.quantity, inv.unit
      from public.inventory inv
      where inv.user_id = v_user and inv.ingredient_id = v_ingredient_id and inv.status = 'active'
        and (inv.expires_at is null or inv.expires_at >= (now() at time zone 'Asia/Seoul')::date)
      order by inv.expires_at asc nulls last, inv.id
      for update
    loop
      v_found_stock := true;
      if v_mode = 'quantity' then
        select base_unit, factor into v_stock_base, v_stock_factor
        from public.cooking_unit_factor(v_ingredient_id, v_stock.unit);
        if v_stock_factor is null or v_stock_base <> v_input_base then
          raise exception 'unit_mismatch' using errcode = '22023';
        end if;
        -- 재고 단위에서 소수 여섯 자리로 맞춰 계산한다.
        v_taken := least(v_stock.quantity, round(v_remaining * v_input_factor / v_stock_factor, 6));
      else
        v_taken := v_stock.quantity;
        v_unit := v_stock.unit;
      end if;

      if v_mode = 'quantity' and v_taken <= 0 then
        -- 이미 앞 줄에서 뺐다면 남은 것은 반올림 오차다
        exit when v_item_taken;
        raise exception 'quantity_too_small' using errcode = '22023';
      end if;

      if v_mode = 'all' or round(v_stock.quantity - v_taken, 6) <= 0 then
        update public.inventory set quantity = 0, status = 'consumed', finished_at = now()
        where id = v_stock.id and user_id = v_user;
      else
        update public.inventory set quantity = greatest(0, round(quantity - v_taken, 6))
        where id = v_stock.id and user_id = v_user;
      end if;
      v_item_taken := true;
      v_log_items := v_log_items || jsonb_build_array(jsonb_build_object(
        'ingredient_id', v_ingredient_id, 'quantity', v_taken,
        'unit', v_stock.unit, 'mode', v_mode
      ));
      if v_mode = 'quantity' then
        v_remaining := greatest(0, round(v_remaining - v_taken * v_stock_factor / v_input_factor, 6));
        exit when v_remaining <= 0;
      end if;
    end loop;

    if not v_found_stock then
      raise exception 'stock_not_found' using errcode = 'P0002';
    end if;
  end loop;

  insert into public.event_logs (user_id, event_name, properties)
  values (v_user, 'cooking_completed', jsonb_build_object(
    'request_id', p_request_id, 'recipe_id', p_recipe_id, 'ingredients', v_log_items
  ));
  return jsonb_build_object('status', 'completed');
end;
$$;

revoke execute on function public.complete_cooking(uuid, bigint, jsonb) from public, anon;
grant execute on function public.complete_cooking(uuid, bigint, jsonb) to authenticated;


-- ============================================================
-- 공식 사전에 들어온 재료로 옮기기
-- ============================================================
-- 공식 사전이나 별명에 새 이름을 넣으면 레시피는 공식 번호를 갖는데, 냉장고에는 사용자가 추가한 번호가 남아 연결이 끊긴다.
-- 새 seed.sql을 넣은 뒤 이 함수를 돌리면 이름이 같은 개인 재료의 번호를 공식 번호로 옮기고 개인 재료를 지운다.
--   select public.merge_custom_ingredients();
-- 공식 이름과 별명만 본다. 레시피 연결표(recipe-ingredient-map.csv 등)로만 이어진 이름은 옮기지 않는다.
-- 연결표는 비슷한 재료로도 이어서(실파 → 대파), 옮기면 사용자가 적은 이름이 다른 재료로 바뀐다.
-- 돌려주는 값은 옮긴 재료 수다. 여러 번 돌려도 된다. 관리자(postgres)만 부를 수 있다.
create function public.merge_custom_ingredients()
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_item record;
  v_count integer := 0;
begin
  -- 탈퇴와 재료 설정 저장은 본인 profiles 행부터 잠근다. 같은 순서로 잠가야 서로 기다리다 한쪽이 실패하지 않는다.
  -- for update로 잠그면 요리 완료가 행동 기록을 넣을 때 막히므로 no key를 쓴다
  perform 1 from public.profiles p
  where p.id in (select i.owner_id from public.ingredients i where i.owner_id is not null)
  order by p.id
  for no key update;
  -- 재고를 잠그고 고치는 중인 요리 완료가 끝나기를 먼저 기다린다. 중간에 만나면 서로 기다리다 한쪽이 실패한다
  lock table public.inventory in exclusive mode;

  -- 냉장고의 updated_at은 그대로 둔다. 냉털 티켓이 "그 요리에서 쓴 재료"를 updated_at으로 찾아서, 바뀌면 소비기한이 빠진다.
  -- 트리거를 끄는 동안 다른 저장은 기다린다
  alter table public.inventory disable trigger inventory_set_updated_at;

  for v_item in
    select mine.id, mine.owner_id, official.id as official_id
    from public.ingredients mine
    cross join lateral (
      select found.id from (
        select i.id, 1 as ord from public.ingredients i where i.owner_id is null and i.name_key = mine.name_key
        union all
        select a.ingredient_id, 2 from public.ingredient_aliases a where public.ingredient_name_key(a.alias) = mine.name_key
      ) found
      order by found.ord, found.id
      limit 1
    ) official
    where mine.owner_id is not null
    order by mine.id
    for update of mine
  loop
    update public.inventory set ingredient_id = v_item.official_id where ingredient_id = v_item.id;
    update public.recognition_items set ingredient_id = v_item.official_id where ingredient_id = v_item.id;

    -- 공식 재료에 이미 같은 설정이 있으면 옮기지 않는다. 남은 줄은 개인 재료를 지울 때 같이 지워진다
    update public.user_ingredient_prefs mine set ingredient_id = v_item.official_id
    where mine.ingredient_id = v_item.id
      and not exists (
        select 1 from public.user_ingredient_prefs kept
        where kept.user_id = mine.user_id and kept.kind = mine.kind and kept.ingredient_id = v_item.official_id
      );

    -- 소비 기록과 냉털 티켓은 요리 완료 기록에 적힌 번호로 재료 이름을 찾는다
    update public.event_logs e
    set properties = jsonb_set(e.properties, '{ingredients}', (
      select jsonb_agg(
        case when item.value -> 'ingredient_id' = to_jsonb(v_item.id)
          then item.value || jsonb_build_object('ingredient_id', v_item.official_id) else item.value end
        order by item.ord)
      from jsonb_array_elements(e.properties -> 'ingredients') with ordinality as item(value, ord)
    ))
    where e.user_id = v_item.owner_id
      and e.event_name = 'cooking_completed'
      and jsonb_typeof(e.properties -> 'ingredients') = 'array'
      and e.properties -> 'ingredients' @> jsonb_build_array(jsonb_build_object('ingredient_id', v_item.id));

    delete from public.ingredients where id = v_item.id;
    v_count := v_count + 1;
  end loop;

  alter table public.inventory enable trigger inventory_set_updated_at;
  return v_count;
end;
$$;

revoke execute on function public.merge_custom_ingredients() from public, anon, authenticated, service_role;
