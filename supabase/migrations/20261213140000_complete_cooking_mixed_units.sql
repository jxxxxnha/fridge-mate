-- 주재료의 단위를 6-2의 기준 단위로 환산한다. 알 수 없는 단위는 null을 돌려준다.
create function public.cooking_unit_factor(p_ingredient_id bigint, p_unit text)
returns table(base_unit text, factor numeric)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if p_unit = 'g' then return query select 'g'::text, 1::numeric; return; end if;
  if p_unit = 'ml' then return query select 'ml'::text, 1::numeric; return; end if;
  if p_unit = 'kg' then return query select 'g'::text, 1000::numeric; return; end if;
  if p_unit = 'L' then return query select 'ml'::text, 1000::numeric; return; end if;
  if p_unit = '큰술' then return query select 'ml'::text, 15::numeric; return; end if;
  if p_unit = '작은술' then return query select 'ml'::text, 5::numeric; return; end if;
  if p_unit = '컵' then return query select 'ml'::text, 200::numeric; return; end if;
  return query
    select c.base_unit, c.amount from public.ingredient_unit_conversions c
    where c.ingredient_id = p_ingredient_id and c.unit = p_unit;
  if found then return; end if;
  if p_unit = '개' then return query select '개'::text, 1::numeric; end if;
end;
$$;
revoke execute on function public.cooking_unit_factor(bigint, text) from public, anon, authenticated;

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
        v_taken := least(v_stock.quantity, v_remaining * v_input_factor / v_stock_factor);
      else
        v_taken := v_stock.quantity;
        v_unit := v_stock.unit;
      end if;

      if v_mode = 'all' or v_taken >= v_stock.quantity then
        update public.inventory set quantity = 0, status = 'consumed', finished_at = now()
        where id = v_stock.id and user_id = v_user;
      else
        update public.inventory set quantity = quantity - v_taken
        where id = v_stock.id and user_id = v_user;
      end if;
      v_log_items := v_log_items || jsonb_build_array(jsonb_build_object(
        'ingredient_id', v_ingredient_id, 'quantity', v_taken,
        'unit', v_stock.unit, 'mode', v_mode
      ));
      if v_mode = 'quantity' then
        v_remaining := v_remaining - v_taken * v_stock_factor / v_input_factor;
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
