-- 장보기 목록: 사용자가 사려고 담아 둔 재료 (시안 v7 01, 02-5, 02-5-1, 02-6)
--
-- 장보기 추천(web/src/lib/shopping-recommendation.ts)은 냉장고가 바뀔 때마다 다시 계산하고 저장하지 않는다.
-- 이 표에는 사용자가 장보기 화면에서 직접 담은 재료만 넣는다. 그래서 추천이 바뀌어도 담은 재료는 남는다.
-- 표와 트리거를 더하기만 하므로, 화면보다 먼저 올려도 지금 화면은 그대로 동작한다. 화면보다 먼저 올린다.

create table public.shopping_list (
  user_id uuid not null references public.profiles (id) on delete cascade,
  ingredient_id bigint not null references public.ingredients (id) on delete cascade,
  -- 담은 시각. 이 순서대로 보여 준다. 뺀 것을 되돌릴 때는 원래 시각을 다시 넣어 제자리로 돌아온다
  added_at timestamptz not null default now(),
  -- 같은 재료는 한 번만 담는다
  primary key (user_id, ingredient_id)
);

alter table public.shopping_list enable row level security;

create policy "본인 읽기" on public.shopping_list
  for select to authenticated
  using (user_id = (select auth.uid()));

-- 다른 사용자가 직접 추가한 재료는 담을 수 없다 (inventory의 "쓸 수 있는 재료만 추가"와 같다)
create policy "본인 추가" on public.shopping_list
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.ingredients i
      where i.id = shopping_list.ingredient_id and (i.owner_id is null or i.owner_id = (select auth.uid()))
    )
  );

create policy "본인 지우기" on public.shopping_list
  for delete to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.shopping_list from public, anon, authenticated;
grant select, insert, delete on public.shopping_list to authenticated, service_role;

-- ============================================================
-- 장을 봐서 재료를 등록하면 목록에서 뺀다
-- ============================================================
-- 영수증, 사진, 주문내역, 직접 입력이 모두 inventory에 넣으므로 여기 한 곳에서 처리한다.
-- 이미 있는 묶음에 쌓는 등록(20261228200000_merge_inventory_batches.sql)은 새 행 없이 수량만 늘어서, 수량이 늘 때도 뺀다.
-- 요리 완료처럼 수량이 줄거나, 다 먹음을 되돌려 상태만 바뀔 때는 빼지 않는다.

create function public.remove_bought_from_shopping_list()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  delete from public.shopping_list s
  where s.user_id = new.user_id and s.ingredient_id = new.ingredient_id;
  return null;
end;
$$;

revoke execute on function public.remove_bought_from_shopping_list() from public, anon, authenticated;

create trigger remove_bought_on_insert
  after insert on public.inventory
  for each row
  when (new.status = 'active')
  execute function public.remove_bought_from_shopping_list();

create trigger remove_bought_on_merge
  after update of quantity on public.inventory
  for each row
  when (new.status = 'active' and new.quantity > old.quantity)
  execute function public.remove_bought_from_shopping_list();
