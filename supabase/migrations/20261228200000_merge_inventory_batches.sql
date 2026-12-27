-- 같은 재료 묶음에 쌓기 (같은 재료 묶음 규칙 2장, 5장)
-- 냉장고 재료(inventory) 한 줄이 묶음 하나다. 같은 곳(냉장·냉동·실온)의 같은 재료가 소비기한까지 같으면
-- 새 줄을 만들지 않고 그 줄에 양을 더한다. 소비기한이 다르면 새 줄이다.
-- 더할 수 있는 것은 단위가 같은 줄뿐이다. kg·L는 저장할 때 이미 g·ml로 바뀌어 있어서(설계 문서 6-2) 단위 글자만 비교한다.
-- 수량을 모르는 줄(quantity가 null)과 수량을 모르는 새 재료는 더하지 않고 따로 둔다. 더하면 아는 수량까지 모르게 된다.
-- 지금은 quantity가 비어 있을 수 없지만, 수량 없이 등록하는 기능(#344)이 들어와도 그대로 맞게 미리 막아 둔다.
-- 기한이 지난 줄에는 더하지 않는다. 새로 산 재료가 지난 재료와 섞이지 않게 한다. 소비기한 당일(오늘까지)은 지나지 않은 것이다.
-- 더한 줄의 산 날, 소비기한 출처, 인식 품목 연결은 원래 줄의 값을 그대로 둔다. 새로 저장한 인식 품목(recognition_items)은 그대로 남는다.
--
-- 1) save_recognition: 영수증·사진 확인 화면의 저장. 받는 값에 merge_into가 생겼다
--    - merge_into가 있으면 그 줄에 양을 더한다. 사용자가 "이미 있는 재료" 창에서 [기존 재료에 더하기]를 고른 것이다.
--      창은 소비기한이 같거나 새 재료의 소비기한을 모를 때만 뜬다. 그래서 새 재료의 소비기한이 있으면 그 줄과 같아야 한다.
--      merge_expires_at은 창에 보여 준 그 줄의 소비기한이다(모르면 null). 그 줄의 소비기한이 이 값과 같아야 한다.
--      새 재료의 소비기한을 모를 때 다른 기기에서 그 줄의 소비기한을 고쳤어도 그대로 더하지 않기 위해서다.
--      그 줄이 그사이 바뀌었으면(다 먹음, 소비기한을 고침) 아무것도 저장하지 않고 merge_target_changed를 낸다. 서버가 다시 묻는다
--    - merge_into가 없으면 새 줄이다. 단, 이번 저장에서 먼저 새로 넣은 줄과 재료·곳·단위·소비기한이 같으면 그 줄에 더한다
--      (같은 영수증에 같은 상품이 두 번 찍힌 경우)
-- 2) save_manual_entry: 직접 입력 저장. 창을 띄우지 않고 같은 소비기한의 줄이 있으면 더한다.
--    소비기한을 모르면 소비기한을 모르는 줄에만 더한다 (날짜가 있는 묶음에 묻지 않고 붙이지 않는다)

-- 오류 코드 (raise exception의 errcode):
-- - 28000 not_logged_in, P0002 recognition_not_found, 22023 invalid_input / invalid_ai_index / duplicate_ai_index: 전과 같다
-- - FM409 merge_target_changed: 더하려던 줄이 없거나 조건이 바뀜
-- - 22023 invalid_input: merge_into가 있는데 merge_expires_at 칸이 없음

create or replace function public.save_recognition(
  p_recognition_id bigint,
  p_items jsonb,
  p_inventory jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  -- 지났는지는 한국 날짜로 본다 (web/src/lib/expiry.ts의 getTodayKST와 같다)
  v_today date := (now() at time zone 'Asia/Seoul')::date;
  v_source text;
  v_item jsonb;
  v_inv jsonb;
  v_item_id bigint;
  v_ai_index text;
  v_item_ids jsonb := '{}'::jsonb;
  v_used jsonb := '{}'::jsonb;
  v_count int := 0;
  -- 이번 저장에서 새로 넣은 줄
  v_inserted bigint[] := '{}';
  v_merge bigint;
  v_merge_expires date;
  v_target bigint;
  v_ingredient bigint;
  v_quantity numeric;
  v_unit text;
  v_storage text;
  v_expires date;
begin
  if v_user is null then
    raise exception 'not_logged_in' using errcode = '28000';
  end if;

  select r.source_type into v_source
  from public.recognitions r
  where r.id = p_recognition_id and r.user_id = v_user
  for update;
  if not found then
    raise exception 'recognition_not_found' using errcode = 'P0002';
  end if;

  if exists (select 1 from public.recognition_items ri where ri.recognition_id = p_recognition_id) then
    return jsonb_build_object('status', 'already_saved');
  end if;

  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0
    or jsonb_typeof(p_inventory) is distinct from 'array' or jsonb_array_length(p_inventory) = 0 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  for v_item in select value from jsonb_array_elements(p_items) loop
    insert into public.recognition_items (
      recognition_id, raw_name, ingredient_id, quantity, unit,
      package_amount, amount_unit, price, expires_at, needs_review, confidence
    )
    values (
      p_recognition_id,
      v_item ->> 'raw_name',
      (v_item ->> 'ingredient_id')::bigint,
      (v_item ->> 'quantity')::numeric,
      v_item ->> 'unit',
      (v_item ->> 'package_amount')::numeric,
      v_item ->> 'amount_unit',
      (v_item ->> 'price')::int,
      (v_item ->> 'expires_at')::date,
      coalesce((v_item ->> 'needs_review')::boolean, false),
      (v_item ->> 'confidence')::numeric
    )
    returning id into v_item_id;

    v_item_ids := v_item_ids || jsonb_build_object(v_item ->> 'ai_index', v_item_id);
  end loop;

  for v_inv in select value from jsonb_array_elements(p_inventory) loop
    v_ai_index := v_inv ->> 'ai_index';
    if v_ai_index is not null then
      if not (v_item_ids ? v_ai_index) then
        raise exception 'invalid_ai_index' using errcode = '22023';
      end if;
      if v_used ? v_ai_index then
        raise exception 'duplicate_ai_index' using errcode = '22023';
      end if;
      v_used := v_used || jsonb_build_object(v_ai_index, true);
    end if;

    v_ingredient := (v_inv ->> 'ingredient_id')::bigint;
    v_quantity := (v_inv ->> 'quantity')::numeric;
    v_unit := v_inv ->> 'unit';
    v_storage := v_inv ->> 'storage_type';
    v_expires := (v_inv ->> 'expires_at')::date;
    v_merge := (v_inv ->> 'merge_into')::bigint;
    v_target := null;

    if v_merge is not null then
      if not (v_inv ? 'merge_expires_at') then
        raise exception 'invalid_input' using errcode = '22023';
      end if;
      v_merge_expires := (v_inv ->> 'merge_expires_at')::date;
      -- 사용자가 고른 묶음에 더한다. 고른 뒤에 그 줄이 바뀌었으면 저장 전체를 되돌린다
      update public.inventory i
      set quantity = i.quantity + v_quantity
      where i.id = v_merge
        and i.user_id = v_user
        and i.status = 'active'
        and i.ingredient_id = v_ingredient
        and i.storage_type = v_storage
        and i.unit = v_unit
        and i.quantity is not null
        and v_quantity is not null
        and (i.expires_at is null or i.expires_at >= v_today)
        and (v_expires is null or i.expires_at = v_expires)
        and i.expires_at is not distinct from v_merge_expires
      returning i.id into v_target;
      if v_target is null then
        raise exception 'merge_target_changed' using errcode = 'FM409';
      end if;
    else
      -- 같은 영수증에서 먼저 새로 넣은 같은 묶음이 있으면 거기에 더한다
      update public.inventory i
      set quantity = i.quantity + v_quantity
      where i.id = (
        select c.id from public.inventory c
        where c.id = any (v_inserted)
          and c.ingredient_id = v_ingredient
          and c.storage_type = v_storage
          and c.unit = v_unit
          and c.quantity is not null
          and v_quantity is not null
          and c.expires_at is not distinct from v_expires
        order by c.id
        limit 1
      )
      returning i.id into v_target;

      if v_target is null then
        insert into public.inventory (
          user_id, ingredient_id, recognition_item_id, source,
          quantity, unit, purchased_at, expires_at, expires_source, storage_type
        )
        values (
          v_user,
          v_ingredient,
          (v_item_ids ->> v_ai_index)::bigint,
          v_source,
          v_quantity,
          v_unit,
          (v_inv ->> 'purchased_at')::date,
          v_expires,
          v_inv ->> 'expires_source',
          v_storage
        )
        returning id into v_target;
        v_inserted := v_inserted || v_target;
      end if;
    end if;
    v_count := v_count + 1;
  end loop;

  return jsonb_build_object('status', 'saved', 'inventory_count', v_count);
end;
$$;

-- create or replace는 권한을 그대로 두지만, 처음 만든 마이그레이션과 같게 한 번 더 적어 둔다
revoke execute on function public.save_recognition(bigint, jsonb, jsonb) from public, anon;
grant execute on function public.save_recognition(bigint, jsonb, jsonb) to authenticated;


-- 직접 입력 저장. 돌려주는 값: { "status": "inserted" | "merged", "id": 줄 번호 }
-- 받는 값 p_entry: { ingredient_id, quantity, unit, storage_type, purchased_at, expires_at, expires_source }
--   (web/src/lib/manual-entry.ts의 buildInventoryDraft가 만든 값 + 사전 번호). 빈 날짜는 null이다.
--   하나의 jsonb로 받는 것은 비어 있을 수 있는 날짜를 null로 넘기기 위해서다 (따로 받으면 TypeScript 타입이 null을 받지 않는다)
-- 값 검사(수량, 단위, 날짜)는 Next.js 서버가 하고, 표의 check 조건이 한 번 더 막는다
create or replace function public.save_manual_entry(p_entry jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_today date := (now() at time zone 'Asia/Seoul')::date;
  v_ingredient bigint := (p_entry ->> 'ingredient_id')::bigint;
  v_quantity numeric := (p_entry ->> 'quantity')::numeric;
  v_unit text := p_entry ->> 'unit';
  v_storage text := p_entry ->> 'storage_type';
  v_expires date := (p_entry ->> 'expires_at')::date;
  v_id bigint;
begin
  if v_user is null then
    raise exception 'not_logged_in' using errcode = '28000';
  end if;

  -- [저장]을 빠르게 두 번 눌러도 둘 다 새 줄이 되지 않게, 같은 사용자의 같은 재료 저장은 차례로 한다
  perform pg_advisory_xact_lock(hashtextextended(v_user::text || ':' || v_ingredient::text, 0));

  update public.inventory i
  set quantity = i.quantity + v_quantity
  where i.id = (
    select c.id from public.inventory c
    where c.user_id = v_user
      and c.status = 'active'
      and c.ingredient_id = v_ingredient
      and c.storage_type = v_storage
      and c.unit = v_unit
      and c.quantity is not null
      and v_quantity is not null
      and c.expires_at is not distinct from v_expires
      and (c.expires_at is null or c.expires_at >= v_today)
    order by c.id
    limit 1
  )
  returning i.id into v_id;
  if v_id is not null then
    return jsonb_build_object('status', 'merged', 'id', v_id);
  end if;

  insert into public.inventory (
    user_id, ingredient_id, recognition_item_id, source, status,
    quantity, unit, purchased_at, expires_at, expires_source, storage_type
  )
  values (
    v_user, v_ingredient, null, 'manual', 'active',
    v_quantity, v_unit, (p_entry ->> 'purchased_at')::date, v_expires, p_entry ->> 'expires_source', v_storage
  )
  returning id into v_id;
  return jsonb_build_object('status', 'inserted', 'id', v_id);
end;
$$;

revoke execute on function public.save_manual_entry(jsonb) from public, anon;
grant execute on function public.save_manual_entry(jsonb) to authenticated;
