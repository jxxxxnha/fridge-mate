-- 온보딩을 마칠 때 양념과 못 먹는 재료를 보낸 목록과 똑같이 맞춘다
--
-- 온보딩을 하지 않은 사람도 재료 설정(/my/ingredients)에서 못 먹는 재료를 먼저 고를 수 있게 됐다.
-- 온보딩 화면은 그것을 골라진 채로 보여 준다. 지금 함수는 설정을 더하기만 해서, 온보딩에서 빼고 마쳐도 설정에 남는다.
-- 그래서 목록에 없는 기존 설정은 지운다 (update_ingredient_prefs와 같은 방법, 20261217120000).
--
-- 바뀐 것은 설정을 맞추는 부분과, 두 목록이 null이면 거절하는 것(22023)뿐이다.
-- 받는 값, 돌려주는 값, 나머지 오류, 식재료를 냉장고에 넣는 방법은 앞 버전과 같다 (20261228110000_onboarding_ingredients.sql).
-- 받는 값이 같아서 함수를 지우지 않고 바꾼다. 실행 권한도 그대로 남는다.
--
-- 화면보다 먼저 올린다. 지금 화면에서는 온보딩 전에 고른 설정이 없어서 먼저 올려도 달라지는 것이 없다.

create or replace function public.complete_onboarding(
  p_staple_ids bigint[],
  p_excluded_ids bigint[],
  p_ingredient_ids bigint[] default '{}'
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

  -- 목록을 빠뜨린 요청을 "모두 뺌"으로 보고 미리 고른 설정을 지우지 않는다. 모두 뺄 때는 빈 배열을 보낸다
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

  -- 설정을 보낸 목록과 똑같이 맞춘다. 재료 설정에서 미리 골랐다가 온보딩에서 뺀 것은 지운다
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
