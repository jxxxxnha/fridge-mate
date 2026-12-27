-- 온보딩을 마칠 때, 다른 곳에서 고른 못 먹는 재료가 말없이 지워지지 않게 한다
--
-- 앞 버전(20261228120000_onboarding_replaces_prefs.sql)은 보낸 목록에 없는 설정을 모두 지웠다.
-- 온보딩을 열어 둔 사이 다른 탭이나 기기의 재료 설정에서 새우를 고르면, 온보딩 화면은 그것을 모른 채 마치고 새우가 지워졌다.
-- 못 먹는 재료는 알레르기일 수 있어서, 이제 온보딩에서 직접 뺀 것만 받아서 지운다.
--
-- 새로 받는 값
-- - p_removed_staple_ids, p_removed_excluded_ids: 골라진 채로 보여 줬는데 사용자가 뺀 것의 사전 번호.
--   없으면 아무것도 지우지 않는다. 고른 목록에도 있는 번호는 남는다. 사전에 없는 번호는 지울 것이 없어서 그냥 넘어간다.
-- 반대로 다른 곳에서 뺀 것이 열려 있던 온보딩에는 골라져 있으면 다시 들어간다. 빠지는 것보다 남는 쪽이 안전하다.
--
-- 나머지는 앞 버전과 같다. 받는 값이 늘어서 함수를 지우고 새로 만든다. 새 값에 기본값이 있어서,
-- 이 파일을 먼저 올려도 새 값을 보내지 않는 화면이 그대로 저장된다. 화면보다 먼저 올린다.

drop function public.complete_onboarding(bigint[], bigint[], bigint[]);

create function public.complete_onboarding(
  p_staple_ids bigint[],
  p_excluded_ids bigint[],
  p_ingredient_ids bigint[] default '{}',
  p_removed_staple_ids bigint[] default '{}',
  p_removed_excluded_ids bigint[] default '{}'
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

-- 함수를 지우면 실행 권한도 사라진다. 로그인한 사용자만 부를 수 있게 다시 준다.
revoke execute on function public.complete_onboarding(bigint[], bigint[], bigint[], bigint[], bigint[]) from public, anon;
grant execute on function public.complete_onboarding(bigint[], bigint[], bigint[], bigint[], bigint[]) to authenticated;
