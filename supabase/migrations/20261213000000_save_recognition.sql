-- ADD-6: 인식 결과 저장
-- 확인 화면(ADD-5)에서 저장을 누르면 인식된 품목(recognition_items)과 냉장고 재료(inventory)를 한 번에 저장한다.
-- 인식 기록(recognitions, AI 원본 포함)은 분석 요청(ADD-4) 때 이미 저장되어 있다 (설계 문서 4장 영수증 등록 흐름 7~9번).
--
-- Supabase JS에는 여러 표를 묶어 저장하는 기능(트랜잭션)이 없어서 DB 함수 안에서 묶는다.
-- 함수 하나가 트랜잭션 하나라서, 중간에 하나라도 실패하면 아무것도 저장되지 않는다.
--
-- security invoker: 부른 사용자의 권한으로 실행한다. 그래서 recognitions, recognition_items, inventory의 RLS가 그대로 걸린다.
--   남의 인식 기록은 보이지 않고, 남의 인식 품목을 냉장고에 연결할 수도 없다 (DB-2 규칙).
-- search_path = '': 다른 스키마에 같은 이름의 표를 만들어 끼어드는 것을 막는다. 그래서 표 이름에 스키마를 꼭 붙인다.
--
-- 받는 값 (Next.js 서버 api/recognitions/save가 만든다):
-- - p_items: AI가 준 음식 품목 전부. AI가 준 값 그대로이고, 사전 번호만 서버가 이름으로 찾아 넣는다.
--     [{ ai_index, raw_name, ingredient_id, quantity, unit, package_amount, amount_unit, price, expires_at, needs_review, confidence }]
--     ai_index는 AI 원본 items 안의 순서(0부터)다.
-- - p_inventory: 사용자가 확인 화면에서 확정한 재료. 1개 이상.
--     [{ ai_index, ingredient_id, quantity, unit, storage_type, purchased_at, expires_at, expires_source }]
--     ai_index가 있으면 그 AI 품목에서 온 재료이고, null이면 사용자가 새로 추가한 재료다.
--     사용자가 지운 AI 품목은 p_items에만 있고 p_inventory에는 없다.
--
-- 돌려주는 값: { "status": "saved", "inventory_count": n } 또는 { "status": "already_saved" }
--
-- 오류 (raise exception의 errcode로 나눈다. 서버가 이 값으로 응답을 정한다):
-- - 28000 not_logged_in: 로그인하지 않음
-- - P0002 recognition_not_found: 인식 기록이 없거나 남의 것
-- - 22023 invalid_input / invalid_ai_index / duplicate_ai_index: 받은 값이 틀림
-- - 그 밖에 표의 check 조건 위반(23514 등)

create function public.save_recognition(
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
  v_source text;
  v_item jsonb;
  v_inv jsonb;
  v_item_id bigint;
  v_ai_index text;
  -- AI 품목 순서(ai_index) → 방금 저장한 recognition_items.id
  v_item_ids jsonb := '{}'::jsonb;
  -- 이미 냉장고에 연결한 ai_index. AI 품목 하나는 냉장고 재료 하나에만 연결한다
  v_used jsonb := '{}'::jsonb;
  v_count int := 0;
begin
  if v_user is null then
    raise exception 'not_logged_in' using errcode = '28000';
  end if;

  -- 본인 인식 기록을 잠근다. 같은 기록을 동시에 두 번 저장하려 하면 두 번째는 첫 번째가 끝날 때까지 기다린다.
  -- 그래서 아래의 "이미 저장됨" 확인이 동시에 통과하지 않는다. (잠그려면 RLS의 "본인 고치기" 규칙이 필요하고, 이미 있다)
  select r.source_type into v_source
  from public.recognitions r
  where r.id = p_recognition_id and r.user_id = v_user
  for update;
  if not found then
    raise exception 'recognition_not_found' using errcode = 'P0002';
  end if;

  -- 같은 인식 기록에 품목이 이미 있으면 다시 저장하지 않는다.
  -- 저장 버튼을 두 번 누르거나, 네트워크가 끊겨 다시 보낸 경우다. 오류가 아니라 "이미 저장됨"으로 돌려준다.
  if exists (select 1 from public.recognition_items ri where ri.recognition_id = p_recognition_id) then
    return jsonb_build_object('status', 'already_saved');
  end if;

  -- 품목이 하나도 없으면 위의 중복 확인이 소용없어진다. 확인 화면은 음식 품목이 있을 때만 열린다 (ADD-4 no_food)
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

    insert into public.inventory (
      user_id, ingredient_id, recognition_item_id, source,
      quantity, unit, purchased_at, expires_at, expires_source, storage_type
    )
    values (
      v_user,
      (v_inv ->> 'ingredient_id')::bigint,
      (v_item_ids ->> v_ai_index)::bigint,
      -- 등록 경로는 인식 기록의 종류(receipt, photo)를 그대로 쓴다
      v_source,
      (v_inv ->> 'quantity')::numeric,
      v_inv ->> 'unit',
      (v_inv ->> 'purchased_at')::date,
      (v_inv ->> 'expires_at')::date,
      v_inv ->> 'expires_source',
      v_inv ->> 'storage_type'
    );
    v_count := v_count + 1;
  end loop;

  return jsonb_build_object('status', 'saved', 'inventory_count', v_count);
end;
$$;

-- 로그인한 사용자만 부를 수 있게 한다. Supabase는 public 스키마의 새 함수를 anon에게도 열어 두기 때문이다.
revoke execute on function public.save_recognition(bigint, jsonb, jsonb) from public, anon;
grant execute on function public.save_recognition(bigint, jsonb, jsonb) to authenticated;
