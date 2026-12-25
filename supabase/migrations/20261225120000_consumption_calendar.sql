-- 마이페이지 소비 기록 캘린더 (설계 문서 2장 P1 "소비·폐기 기록 보기").
-- 한 달(한국 시간) 동안 내가 다 먹거나 버린 재료와 요리 완료 기록을 한 번에 돌려준다.
--
-- 요리 기록은 행동 기록(event_logs)의 cooking_completed에만 있다 (설계 문서 5장: 요리 기록 표는 나중에 만든다).
-- 화면 쪽 연결은 행동 기록을 남기기만 하고 읽지 못한다. 그래서 이 함수가 본인 기록만 골라 준다.
-- security definer라 RLS를 건너뛰므로, 사용자 기록이 든 표(inventory, event_logs)에는 auth.uid() 조건을 직접 건다.
-- 재료 사전(ingredients)과 레시피(recipes)는 원래 누구나 읽는 표다.
--
-- 사용자는 자기 행동 기록을 직접 남길 수 있다 (event_logs insert 권한). 그래서 properties를 믿지 않고
-- 모양이 맞는 값만 읽는다. 모양이 틀린 기록이 섞여도 함수가 멈추지 않고 그 값만 빠진다.
--
-- 돌려주는 값 (두 배열 모두 일어난 순서대로)
-- {
--   "finished": [{ "ingredient_id", "name", "status": "consumed" | "discarded", "day": "YYYY-MM-DD",
--                  "expires_at": "YYYY-MM-DD" | null, "by_cooking": boolean }],
--   "cooked":   [{ "recipe_id": 번호 | null, "title": 이름 | null, "image_url": 주소 | null, "day": "YYYY-MM-DD",
--                  "ingredients": [{ "ingredient_id", "name" }], "used_up": 개수 }]
-- }
-- - finished: 다 먹음·버림으로 바꾼 재고. 되돌리기로 다시 있음이 된 재고는 finished_at이 비어 빠진다.
-- - by_cooking: 요리 완료로 다 쓴 재고인지. complete_cooking은 재고의 finished_at과 행동 기록의 created_at을
--   같은 트랜잭션의 now()로 남겨서 두 시각이 똑같다. 이 재고는 캘린더에서 "직접 소비"가 아니라 그 요리로 센다.
-- - cooked: 요리 완료 한 번이 한 줄이다. ingredients는 실제로 뺀 재료를 처음 나온 순서대로 한 번씩 담는다
--   (같은 재료를 여러 재고 줄에서 빼면 기록에는 여러 번 있다). 사전에서 없어진 재료는 빠지고,
--   없어진 레시피는 recipe_id, title, image_url이 null이다.
-- - used_up: 그 요리로 다 쓴 재고 줄 수 (날짜 카드의 "냉털 +N"). by_cooking과 같은 기준으로,
--   finished_at이 그 기록 시각과 같은 다 먹음 재고를 센다. 되돌린 재고는 빠진다.
create function public.consumption_calendar(p_month date)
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

revoke execute on function public.consumption_calendar(date) from public, anon;
grant execute on function public.consumption_calendar(date) to authenticated;

-- 위 함수는 재고를 처리 시각(finished_at)으로 찾는다: 그달 범위(finished)와 요리 기록 시각과 같은 재고(by_cooking, used_up).
-- 지금 있는 색인 (user_id, status, expires_at)은 처리 시각 순서가 아니라서, 기록이 쌓여도 그 사람의 그 시각만 바로 찾게 둔다.
-- 있음(active) 재고는 처리 시각이 비어 있어서 색인에 넣지 않는다
create index on public.inventory (user_id, finished_at) where finished_at is not null;
