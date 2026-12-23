-- MY-3: 재료 설정 다시 고르기
-- 마이페이지의 [재료 설정]에서 [저장]을 누르면, 본인의 재료 설정을 보낸 목록과 똑같이 맞춘다.
-- - 집에 있는 기본 양념: user_ingredient_prefs, kind = 'staple'
-- - 못 먹는 재료: user_ingredient_prefs, kind = 'excluded'
-- 목록에 없는 기존 설정은 지우고, 새로 고른 것은 넣는다. 그대로인 행은 건드리지 않는다.
--
-- 온보딩 저장(complete_onboarding)은 이미 온보딩을 마친 사람의 요청을 저장하지 않아서 따로 만든다.
--
-- 함수 하나가 트랜잭션 하나라서, 중간에 하나라도 실패하면 아무것도 바뀌지 않는다.
-- 지우기와 넣기를 따로 부르면, 지운 뒤 넣기에 실패했을 때 못 먹는 재료가 사라져 추천에 그 재료가 나온다.
--
-- security invoker: 부른 사용자의 권한으로 실행한다. profiles와 user_ingredient_prefs의 RLS(DB-2)가 그대로 걸린다.
-- search_path = '': 다른 스키마에 같은 이름의 표를 만들어 끼어드는 것을 막는다. 그래서 표 이름에 스키마를 꼭 붙인다.
--
-- 받는 값 (Next.js 서버 my/ingredients/actions.ts가 보낸다). 둘 다 빈 배열이어도 된다 (모두 뺌).
-- - p_staple_ids: 집에 있는 기본 양념의 사전 번호. 사전에서 기본 양념(is_basic_seasoning)인 재료만 받는다.
-- - p_excluded_ids: 못 먹는 재료의 사전 번호. 사전에 있는 재료면 무엇이든 된다.
-- 같은 재료가 두 목록에 다 있어도 된다 (온보딩과 같다).
--
-- 돌려주는 값: { "status": "saved" }
--
-- 오류 (raise exception의 errcode로 나눈다. complete_onboarding과 같다):
-- - 28000 not_logged_in: 로그인하지 않음
-- - P0002 profile_not_found: profiles 행이 없음 (가입할 때 자동으로 만든다. DB-5)
-- - 22023 invalid_input: 목록이 null이거나, 기본 양념이 아닌 재료를 양념으로 보냈거나, 사전에 없는 번호를 보냄

create function public.update_ingredient_prefs(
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

  return jsonb_build_object('status', 'saved');
end;
$$;

-- 로그인한 사용자만 부를 수 있게 한다. Supabase는 public 스키마의 새 함수를 anon에게도 열어 두기 때문이다.
revoke execute on function public.update_ingredient_prefs(bigint[], bigint[]) from public, anon;
grant execute on function public.update_ingredient_prefs(bigint[], bigint[]) to authenticated;
