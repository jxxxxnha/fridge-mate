-- 요리 완료 뒤에 보여 주는 냉털 티켓 (시안 09-1).
-- 요리 완료 한 번(request_id)의 티켓 내용을 돌려준다. 읽기만 하고 아무것도 바꾸지 않는다.
--
-- 요리 기록은 행동 기록(event_logs)의 cooking_completed에만 있고, 화면 쪽 연결은 그 표를 읽지 못한다.
-- 그래서 이 함수가 본인 기록만 골라 준다. security definer라 RLS를 건너뛰므로,
-- 사용자 기록이 든 표(inventory, event_logs)에는 auth.uid() 조건을 직접 건다.
--
-- 사용자는 자기 행동 기록을 직접 남길 수 있다 (event_logs insert 권한). 그래서 properties를 믿지 않고
-- 모양이 맞는 값만 읽는다. 모양이 틀리면 함수가 멈추지 않고 그 값만 빠진다.
--
-- 돌려주는 값. 본인의 그 요리 기록이 없으면 null
-- { "completed_at": 시각, "title": 이름 | null, "image_url": 주소 | null, "servings": 인분 | null,
--   "month_count": 이번 달 몇 번째 요리인지, "used_up": 개수,
--   "ingredients": [{ "ingredient_id", "name", "expires_at": "YYYY-MM-DD" | null }] }
-- - month_count: 그달(한국 시간) 요리 완료 기록 중 이 기록까지의 수.
-- - used_up: 이 요리로 다 쓴 재고 줄 수. complete_cooking은 재고의 finished_at과 기록의 created_at을
--   같은 트랜잭션의 now()로 남겨서 두 시각이 똑같다.
-- - ingredients: 실제로 뺀 재료를 처음 나온 순서대로 한 번씩.
--   expires_at은 이 요리가 바꾼 재고 줄 중 가장 빠른 소비기한이다. 재고의 updated_at도 같은 now()라서
--   그 시각으로 찾는다. 요리 뒤에 재고를 고치면 null이 될 수 있다 (티켓은 요리 직후에만 읽는다).
create function public.cooking_ticket(p_request_id uuid)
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
      ), '[]'::jsonb)
    )
    from (select 1) one
    left join public.recipes r
      on r.id = case when (v_log.properties ->> 'recipe_id') ~ '^[0-9]{1,18}$'
        then (v_log.properties ->> 'recipe_id')::bigint end
  );
end;
$$;

revoke execute on function public.cooking_ticket(uuid) from public, anon;
grant execute on function public.cooking_ticket(uuid) to authenticated;
