-- 온보딩에서 고른 식재료를 냉장고에 같이 넣는다
--
-- complete_onboarding이 식재료 번호 목록(p_ingredient_ids)도 받는다. 양념, 못 먹는 재료, 온보딩 완료 시각과
-- 한 트랜잭션으로 저장해서, 하나라도 실패하면 아무것도 저장되지 않는다.
--
-- 먼저 필요한 것: inventory.quantity에 null을 넣을 수 있게 바꾸는 마이그레이션(20261228100000).
-- 없으면 식재료를 고른 온보딩이 저장되지 않는다 (23502). 고르지 않은 온보딩은 저장된다.
--
-- 받는 값을 더하면 이름이 같은 함수가 하나 더 생기므로 예전 함수를 지우고 다시 만든다.
-- 새 값의 기본값이 빈 배열이라, 이 파일을 먼저 올려도 새 값을 보내지 않는 지금 화면이 그대로 저장된다.
--
-- security invoker, search_path = '': 앞 버전과 같다 (20261213120101_complete_onboarding.sql).
-- inventory에도 부른 사용자의 RLS가 그대로 걸린다.
--
-- 받는 값 (Next.js 서버 onboarding/actions.ts가 보낸다). 모두 빈 배열이어도 된다.
-- - p_staple_ids: 체크한 기본 양념의 사전 번호. 사전에서 기본 양념(is_basic_seasoning)인 재료만 받는다.
-- - p_excluded_ids: 고른 못 먹는 재료의 사전 번호. 사전에 있는 재료면 무엇이든 된다.
-- - p_ingredient_ids: 집에 있는 식재료의 사전 번호. 공식 재료만 받고, 기본 양념과 항상 있는 재료(물)는 받지 않는다.
-- 같은 재료가 여러 목록에 있어도 된다.
--
-- 식재료는 번호만 받는다. 단위와 보관 위치는 사전에서 읽고, 모르는 값(수량, 산 날, 소비기한)은 null로 둔다.
-- 언제 샀는지 모르는데 소비기한을 추정하면 오래된 재료도 기한이 넉넉한 것처럼 보인다.
--
-- 돌려주는 값과 오류는 앞 버전과 같다. 받을 수 없는 식재료 번호도 22023 invalid_input이다.

drop function public.complete_onboarding(bigint[], bigint[]);

create function public.complete_onboarding(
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

  -- 설정이 이미 있어도 오류 없이 넘어간다
  insert into public.user_ingredient_prefs (user_id, ingredient_id, kind)
  select v_user, x, 'staple' from unnest(v_staples) as x
  on conflict (user_id, ingredient_id, kind) do nothing;

  insert into public.user_ingredient_prefs (user_id, ingredient_id, kind)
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
revoke execute on function public.complete_onboarding(bigint[], bigint[], bigint[]) from public, anon;
grant execute on function public.complete_onboarding(bigint[], bigint[], bigint[]) to authenticated;
