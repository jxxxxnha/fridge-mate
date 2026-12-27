-- 못 먹는 재료를 해산물, 유제품 같은 묶음으로 저장한다 (#285)
--
-- 묶음에 든 재료를 하나씩 user_ingredient_prefs에 넣지 않고, 고른 묶음의 코드와 그 묶음에서 끈 재료만 저장한다.
-- 재료를 하나씩 저장하면 나중에 사전에 생선이 새로 들어왔을 때, 해산물을 고른 사람에게 그 생선이 빠지지 않는다.
-- 묶음에 든 재료 목록은 web/src/lib/excluded-groups.ts에 있고, 추천을 계산할 때 재료로 풀어서 뺀다.
--
-- 저장 함수 두 개(complete_onboarding, update_ingredient_prefs)가 고른 묶음도 같이 받는다.
-- 받는 값이 늘어서 함수를 지우고 새로 만든다. 새 값에는 기본값이 있어서, 이 파일을 먼저 올려도
-- 묶음을 보내지 않는 화면이 그대로 저장되고 저장된 묶음도 지워지지 않는다. 화면보다 먼저 올린다.

-- ============================================================
-- 표
-- ============================================================

create table public.user_excluded_groups (
  user_id uuid not null references public.profiles (id) on delete cascade,
  -- 묶음 코드 (설계 문서 6-3). 코드를 늘리면 web/src/lib/excluded-groups.ts도 같이 고친다
  group_key text not null check (group_key in (
    'seafood', 'fish', 'crustacean', 'shellfish', 'cephalopod',
    'meat', 'egg', 'dairy', 'wheat', 'soy', 'nut', 'sesame', 'mushroom', 'tomato'
  )),
  -- 이 묶음에서 끈 재료의 사전 번호. 끈 재료는 이 묶음 때문에 빠지지는 않는다
  off_ingredient_ids bigint[] not null default '{}'
    check (cardinality(off_ingredient_ids) <= 1000 and array_position(off_ingredient_ids, null) is null),
  primary key (user_id, group_key)
);

alter table public.user_excluded_groups enable row level security;

create policy "본인 읽기" on public.user_excluded_groups
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy "본인 추가" on public.user_excluded_groups
  for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy "본인 고치기" on public.user_excluded_groups
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "본인 지우기" on public.user_excluded_groups
  for delete to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.user_excluded_groups from public, anon, authenticated;
grant select, insert, update, delete on public.user_excluded_groups to authenticated, service_role;

-- ============================================================
-- 온보딩 저장
-- ============================================================
-- 20261228130000_onboarding_keeps_unseen_prefs.sql과 같고, 묶음 두 값만 더 받는다.
-- - p_excluded_groups: 고른 묶음. [{"group_key": "seafood", "off_ingredient_ids": [12]}]
--   이미 저장된 묶음이면 끈 재료를 보낸 값으로 바꾼다.
-- - p_removed_group_keys: 골라진 채로 보여 줬는데 사용자가 푼 묶음. 고른 목록에도 있으면 남는다.
--   화면이 모르는 묶음(다른 기기에서 고른 것)은 재료와 똑같이 그대로 둔다.

drop function public.complete_onboarding(bigint[], bigint[], bigint[], bigint[], bigint[]);

create function public.complete_onboarding(
  p_staple_ids bigint[],
  p_excluded_ids bigint[],
  p_ingredient_ids bigint[] default '{}',
  p_removed_staple_ids bigint[] default '{}',
  p_removed_excluded_ids bigint[] default '{}',
  p_excluded_groups jsonb default '[]',
  p_removed_group_keys text[] default '{}'
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_onboarded_at timestamptz;
  -- 같은 번호를 두 번 보내도 한 번만 저장한다. null은 버린다
  v_staples bigint[] := array(select distinct x from unnest(coalesce(p_staple_ids, '{}')) as x where x is not null);
  v_excluded bigint[] := array(select distinct x from unnest(coalesce(p_excluded_ids, '{}')) as x where x is not null);
  v_ingredients bigint[] := array(select distinct x from unnest(coalesce(p_ingredient_ids, '{}')) as x where x is not null);
begin
  if v_user is null then
    raise exception 'not_logged_in' using errcode = '28000';
  end if;

  -- 목록을 빠뜨린 요청은 화면이 잘못 보낸 것이라 받지 않는다. 고른 것이 없으면 빈 배열을 보낸다
  if p_staple_ids is null or p_excluded_ids is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  -- 본인 profiles 행을 잠근다. [완료]를 두 번 누르거나 두 탭에서 동시에 저장하면 두 번째는 첫 번째가 끝날 때까지 기다린다.
  -- 그래서 아래의 "이미 마침" 확인이 동시에 통과하지 않고, 식재료도 두 번 들어가지 않는다.
  select p.onboarded_at into v_onboarded_at
  from public.profiles p
  where p.id = v_user
  for update;
  if not found then
    raise exception 'profile_not_found' using errcode = 'P0002';
  end if;

  -- 이미 마쳤으면 아무것도 바꾸지 않는다. 오류가 아니라 "이미 마침"으로 돌려준다.
  if v_onboarded_at is not null then
    return jsonb_build_object('status', 'already_onboarded');
  end if;

  -- 사전에서 기본 양념인 재료만 양념으로 받는다
  if (
    select count(*) from public.ingredients i
    where i.id = any (v_staples) and i.is_basic_seasoning
  ) <> cardinality(v_staples) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  if (
    select count(*) from public.ingredients i
    where i.id = any (v_excluded)
  ) <> cardinality(v_excluded) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  -- 사용자가 직접 추가한 재료(owner_id가 있는 것)는 본인 것이어도 받지 않는다. 온보딩은 사전의 재료만 보여 준다
  if (
    select count(*) from public.ingredients i
    where i.id = any (v_ingredients)
      and i.owner_id is null
      and not i.is_basic_seasoning
      and not i.is_always_available
  ) <> cardinality(v_ingredients) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  -- 온보딩에서 직접 뺀 것만 지운다. 화면이 모르는 설정(온보딩을 열어 둔 사이 다른 기기에서 고른 것)은 그대로 둔다
  delete from public.user_ingredient_prefs u
  where u.user_id = v_user
    and (
      (u.kind = 'staple' and u.ingredient_id = any (coalesce(p_removed_staple_ids, '{}')))
      or (u.kind = 'excluded' and u.ingredient_id = any (coalesce(p_removed_excluded_ids, '{}')))
    );
  delete from public.user_excluded_groups g
  where g.user_id = v_user and g.group_key = any (coalesce(p_removed_group_keys, '{}'));

  insert into public.user_ingredient_prefs (user_id, ingredient_id, kind)
  select v_user, x, 'staple' from unnest(v_staples) as x
  union all
  select v_user, x, 'excluded' from unnest(v_excluded) as x
  on conflict (user_id, ingredient_id, kind) do nothing;

  insert into public.user_excluded_groups (user_id, group_key, off_ingredient_ids)
  select v_user, g.group_key, g.off_ingredient_ids
  from public.read_excluded_groups(coalesce(p_excluded_groups, '[]')) as g
  on conflict (user_id, group_key) do update set off_ingredient_ids = excluded.off_ingredient_ids;

  insert into public.inventory
    (user_id, ingredient_id, source, quantity, unit, purchased_at, expires_at, expires_source, storage_type)
  select v_user, i.id, 'manual', null, i.default_unit, null, null, null, i.storage_type
  from public.ingredients i
  where i.id = any (v_ingredients);

  update public.profiles
  set onboarded_at = now()
  where id = v_user;

  return jsonb_build_object('status', 'saved');
end;
$$;

-- ============================================================
-- 재료 설정 저장
-- ============================================================
-- 20261217120000_update_ingredient_prefs.sql과 같고, 묶음만 더 받는다.
-- - p_excluded_groups: 고른 묶음 전체. 보낸 목록과 똑같이 맞춘다. 모두 풀 때는 빈 배열을 보낸다.
--   보내지 않으면(null) 묶음을 건드리지 않는다. 묶음을 모르는 화면이 저장해도 고른 묶음이 지워지지 않는다.

drop function public.update_ingredient_prefs(bigint[], bigint[]);

create function public.update_ingredient_prefs(
  p_staple_ids bigint[],
  p_excluded_ids bigint[],
  p_excluded_groups jsonb default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  -- 같은 번호를 두 번 보내도 한 번만 저장한다. null은 버린다
  v_staples bigint[] := array(select distinct x from unnest(p_staple_ids) as x where x is not null);
  v_excluded bigint[] := array(select distinct x from unnest(p_excluded_ids) as x where x is not null);
begin
  if v_user is null then
    raise exception 'not_logged_in' using errcode = '28000';
  end if;

  -- 목록을 빠뜨린 요청을 "모두 뺌"으로 보고 기존 설정을 지우지 않는다. 모두 뺄 때는 빈 배열을 보낸다
  if p_staple_ids is null or p_excluded_ids is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  -- 본인 profiles 행을 잠근다. 두 기기에서 동시에 저장하면 두 번째는 첫 번째가 끝날 때까지 기다린다.
  -- 그래서 두 목록이 섞이지 않고, 나중에 저장한 목록이 남는다
  perform 1 from public.profiles p where p.id = v_user for update;
  if not found then
    raise exception 'profile_not_found' using errcode = 'P0002';
  end if;

  -- 사전에서 기본 양념인 재료만 양념으로 받는다
  if (
    select count(*) from public.ingredients i
    where i.id = any (v_staples) and i.is_basic_seasoning
  ) <> cardinality(v_staples) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  if (
    select count(*) from public.ingredients i
    where i.id = any (v_excluded)
  ) <> cardinality(v_excluded) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  delete from public.user_ingredient_prefs u
  where u.user_id = v_user
    and (
      (u.kind = 'staple' and u.ingredient_id <> all (v_staples))
      or (u.kind = 'excluded' and u.ingredient_id <> all (v_excluded))
    );

  insert into public.user_ingredient_prefs (user_id, ingredient_id, kind)
  select v_user, x, 'staple' from unnest(v_staples) as x
  union all
  select v_user, x, 'excluded' from unnest(v_excluded) as x
  on conflict (user_id, ingredient_id, kind) do nothing;

  if p_excluded_groups is not null then
    delete from public.user_excluded_groups g
    where g.user_id = v_user
      and g.group_key not in (select r.group_key from public.read_excluded_groups(p_excluded_groups) as r);

    insert into public.user_excluded_groups (user_id, group_key, off_ingredient_ids)
    select v_user, r.group_key, r.off_ingredient_ids
    from public.read_excluded_groups(p_excluded_groups) as r
    on conflict (user_id, group_key) do update set off_ingredient_ids = excluded.off_ingredient_ids;
  end if;

  return jsonb_build_object('status', 'saved');
end;
$$;

-- ============================================================
-- 화면이 보낸 묶음 읽기
-- ============================================================
-- 두 저장 함수가 같이 쓴다. 양식이 틀리면 아무것도 저장하지 않고 22023으로 거절한다.
-- 모르는 묶음 코드는 표의 check(23514)가 막는다. 말없이 버리면 고른 사람은 빠졌다고 믿기 때문이다.
-- 끈 재료가 사전에 있는지, 그 묶음에 들었는지는 보지 않는다. 없는 번호가 있어도 아무것도 바뀌지 않는다.

create function public.read_excluded_groups(p_groups jsonb)
returns table (group_key text, off_ingredient_ids bigint[])
language plpgsql
immutable
security invoker
set search_path = ''
as $$
declare
  v_item jsonb;
  v_off jsonb;
  v_seen text[] := '{}';
begin
  if jsonb_typeof(p_groups) is distinct from 'array' then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  for v_item in select x from jsonb_array_elements(p_groups) as x loop
    v_off := coalesce(v_item -> 'off_ingredient_ids', '[]');
    if jsonb_typeof(v_item) <> 'object'
      or jsonb_typeof(v_item -> 'group_key') is distinct from 'string'
      or jsonb_typeof(v_off) <> 'array'
      -- 같은 묶음을 두 번 보내면 끈 재료가 어느 쪽인지 알 수 없다
      or v_item ->> 'group_key' = any (v_seen)
      or exists (select 1 from jsonb_array_elements(v_off) as e where e::text !~ '^[1-9][0-9]{0,17}$')
    then
      raise exception 'invalid_input' using errcode = '22023';
    end if;

    group_key := v_item ->> 'group_key';
    off_ingredient_ids := array(select distinct e::text::bigint from jsonb_array_elements(v_off) as e order by 1);
    v_seen := v_seen || group_key;
    return next;
  end loop;
end;
$$;

-- 함수를 지우면 실행 권한도 사라진다. 로그인한 사용자만 부를 수 있게 다시 준다.
revoke execute on function public.complete_onboarding(bigint[], bigint[], bigint[], bigint[], bigint[], jsonb, text[]) from public, anon;
grant execute on function public.complete_onboarding(bigint[], bigint[], bigint[], bigint[], bigint[], jsonb, text[]) to authenticated;
revoke execute on function public.update_ingredient_prefs(bigint[], bigint[], jsonb) from public, anon;
grant execute on function public.update_ingredient_prefs(bigint[], bigint[], jsonb) to authenticated;
revoke execute on function public.read_excluded_groups(jsonb) from public, anon;
grant execute on function public.read_excluded_groups(jsonb) to authenticated;
