-- PRIV-2: 사진 보관 동의 시각을 서버 함수로만 저장
-- 동의 여부의 기준은 profiles.image_consent_at 하나다. 값이 있으면 동의한 것이다.
-- 지금까지는 로그인한 사용자가 profiles의 모든 칸을 고칠 수 있어서(DB-2의 "본인 고치기" 규칙 + 표 전체 update 권한),
-- 화면을 거치지 않고 PostgREST로 동의 시각을 아무 값으로 바꾸거나 null로 지울 수 있었다.
-- 막는 쪽(보관함 올리기 규칙, 분석 API)에는 영향이 없지만(본인이 동의를 누른 것과 같다), 동의 기록을 증거로 쓰기 어렵다.
--
-- 1. 로그인한 사용자의 profiles 고치기 권한을 칸 단위로 바꾼다.
--    고칠 수 있는 칸: nickname, notify_hour, notify_days_before, notify_enabled, onboarded_at
--    고칠 수 없는 칸: id, image_consent_at, created_at
--    onboarded_at은 남긴다. complete_onboarding(security invoker)이 부른 사용자의 권한으로 이 칸을 고치기 때문이다.
--    이 칸은 온보딩을 보여 줄지만 정하는 표시라서, 본인이 직접 바꿔도 본인 화면만 달라진다.
--    함수를 security definer로 바꾸면 user_ingredient_prefs의 RLS까지 건너뛰게 되어 오히려 권한이 넓어진다.
--    profiles에 칸을 새로 만들면 로그인한 사용자는 그 칸을 고칠 수 없다. 고치게 하려면 아래 grant에 칸을 더한다.
--
-- 2. 동의 저장 함수 give_image_consent()를 만든다. 동의 화면의 [동의](Next.js 서버 consent/actions.ts)가 부른다.
--    처음 동의한 시각을 남기려고, 이미 값이 있으면 고치지 않는다 (두 번 누름, 다른 탭에서 이미 동의).
--    시각은 화면이나 서버가 보낸 값이 아니라 DB의 now()로 채운다.
--
-- security definer: 로그인한 사용자에게는 image_consent_at 고치기 권한이 없으므로, 함수 주인의 권한으로 고친다.
-- 그래서 RLS가 걸리지 않는다. 고치는 행을 auth.uid() 본인 행으로 직접 제한한다.
-- search_path = '': 다른 스키마에 같은 이름의 표를 만들어 끼어드는 것을 막는다. 그래서 표 이름에 스키마를 꼭 붙인다.
--
-- 받는 값: 없음
--
-- 돌려주는 값: { "status": "saved" } 또는 { "status": "already_consented" }
--
-- 오류 (raise exception의 errcode로 나눈다. 서버가 이 값으로 응답을 정한다):
-- - 28000 not_logged_in: 로그인하지 않음
-- - P0002 profile_not_found: profiles 행이 없음 (가입할 때 자동으로 만든다. DB-5)

revoke update on public.profiles from authenticated;
grant update (nickname, notify_hour, notify_days_before, notify_enabled, onboarded_at)
  on public.profiles to authenticated;

create function public.give_image_consent()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
begin
  if v_user is null then
    raise exception 'not_logged_in' using errcode = '28000';
  end if;

  -- 값이 비어 있을 때만 채운다. 두 탭에서 동시에 눌러도 두 번째 update는 첫 번째가 끝난 뒤 다시 조건을 보고 0행이 된다
  update public.profiles
  set image_consent_at = now()
  where id = v_user
    and image_consent_at is null;
  if found then
    return jsonb_build_object('status', 'saved');
  end if;

  perform 1 from public.profiles p where p.id = v_user;
  if not found then
    raise exception 'profile_not_found' using errcode = 'P0002';
  end if;

  -- 이미 동의했으면 처음 시각을 그대로 둔다. 오류가 아니라 "이미 동의"로 돌려준다
  return jsonb_build_object('status', 'already_consented');
end;
$$;

-- 로그인한 사용자만 부를 수 있게 한다. Supabase는 public 스키마의 새 함수를 anon에게도 열어 두기 때문이다.
revoke execute on function public.give_image_consent() from public, anon;
grant execute on function public.give_image_consent() to authenticated;
