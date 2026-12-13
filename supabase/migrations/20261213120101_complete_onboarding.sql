-- AUTH-3: 온보딩 저장
-- 온보딩에서 [완료]나 [건너뛰기]를 누르면 고른 재료 설정과 온보딩 완료 시각을 한 번에 저장한다.
-- - 체크한 기본 양념: user_ingredient_prefs, kind = 'staple'
-- - 고른 못 먹는 재료: user_ingredient_prefs, kind = 'excluded'
-- - profiles.onboarded_at = 지금
--
-- 함수 하나가 트랜잭션 하나라서, 중간에 하나라도 실패하면 아무것도 저장되지 않는다.
-- 설정 일부만 저장되고 onboarded_at만 채워지면, 설정이 빈 채로 온보딩이 다시 뜨지 않기 때문이다.
--
-- security invoker: 부른 사용자의 권한으로 실행한다. profiles와 user_ingredient_prefs의 RLS(DB-2)가 그대로 걸린다.
-- search_path = '': 다른 스키마에 같은 이름의 표를 만들어 끼어드는 것을 막는다. 그래서 표 이름에 스키마를 꼭 붙인다.
--
-- 받는 값 (Next.js 서버 onboarding/actions.ts가 보낸다). 둘 다 빈 배열이어도 된다 (아무것도 고르지 않고 넘어감).
-- - p_staple_ids: 체크한 기본 양념의 사전 번호. 사전에서 기본 양념(is_basic_seasoning)인 재료만 받는다.
-- - p_excluded_ids: 고른 못 먹는 재료의 사전 번호. 사전에 있는 재료면 무엇이든 된다.
-- 같은 재료가 두 목록에 다 있어도 된다 (DB-1의 unique는 kind까지 포함한다).
--
-- 돌려주는 값: { "status": "saved" } 또는 { "status": "already_onboarded" }
--
-- 오류 (raise exception의 errcode로 나눈다. 서버가 이 값으로 응답을 정한다):
-- - 28000 not_logged_in: 로그인하지 않음
-- - P0002 profile_not_found: profiles 행이 없음 (가입할 때 자동으로 만든다. DB-5)
-- - 22023 invalid_input: 기본 양념이 아닌 재료를 양념으로 보냈거나, 사전에 없는 번호를 보냄

create function public.complete_onboarding(
  p_staple_ids bigint[],
  p_excluded_ids bigint[]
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
begin
  if v_user is null then
    raise exception 'not_logged_in' using errcode = '28000';
  end if;

  -- 본인 profiles 행을 잠근다. [완료]를 두 번 누르거나 두 탭에서 동시에 저장하면 두 번째는 첫 번째가 끝날 때까지 기다린다.
  -- 그래서 아래의 "이미 마침" 확인이 동시에 통과하지 않는다. (잠그려면 RLS의 "본인 고치기" 규칙이 필요하고, 이미 있다)
  select p.onboarded_at into v_onboarded_at
  from public.profiles p
  where p.id = v_user
  for update;
  if not found then
    raise exception 'profile_not_found' using errcode = 'P0002';
  end if;

  -- 이미 마쳤으면 아무것도 바꾸지 않는다. 오류가 아니라 "이미 마침"으로 돌려준다.
  -- 설정을 다시 고치는 일은 마이페이지(Layer 2)에서 한다.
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

  -- 온보딩을 마치기 전이라 설정이 있을 일은 없지만, 있어도 오류 없이 넘어간다
  insert into public.user_ingredient_prefs (user_id, ingredient_id, kind)
  select v_user, x, 'staple' from unnest(v_staples) as x
  on conflict (user_id, ingredient_id, kind) do nothing;

  insert into public.user_ingredient_prefs (user_id, ingredient_id, kind)
  select v_user, x, 'excluded' from unnest(v_excluded) as x
  on conflict (user_id, ingredient_id, kind) do nothing;

  update public.profiles
  set onboarded_at = now()
  where id = v_user;

  return jsonb_build_object('status', 'saved');
end;
$$;

-- 로그인한 사용자만 부를 수 있게 한다. Supabase는 public 스키마의 새 함수를 anon에게도 열어 두기 때문이다.
revoke execute on function public.complete_onboarding(bigint[], bigint[]) from public, anon;
grant execute on function public.complete_onboarding(bigint[], bigint[]) to authenticated;
