-- BETA-6: 초대 코드 고치기 (20261219120000_beta_invite_codes.sql 리뷰 반영)
--
-- 1. 같은 사람이 두 탭에서 코드를 넣을 때 엉뚱한 안내가 뜨던 것을 고친다.
--    지금까지는 본인 초대 여부를 잠그지 않고 읽은 뒤 코드 행을 잠갔다. 한 탭이 코드의 마지막 자리를 쓰는 동안
--    다른 탭은 "아직 초대 안 됨"으로 읽은 채 코드 행에서 기다리다가, 풀린 뒤 다 쓴 코드를 보고 used_up을 돌려줬다.
--    이미 초대됐는데 "다 쓴 코드"가 떴다.
--    이제 본인 profiles 행을 먼저 잠그고(for update) 초대 여부를 본다. 다른 탭은 앞 탭이 끝날 때까지 기다렸다가
--    채워진 invited_at을 읽고 already_invited를 돌려준다.
--    잠그는 순서는 늘 "본인 profiles 행 → 코드 행"이라 서로 기다리다 멈추는 일(교착)이 없다.
--    다른 사람끼리는 profiles 행이 달라서 코드 행에서만 차례를 기다린다 (마지막 한 자리는 한 명만 통과, 그대로).
--
-- 2. 코드 길이를 10~32자로 늘린다 (원래 6~32자).
--    코드 넣기는 로그인만 하면 누구나 부를 수 있고 횟수 제한이 없다. 짧은 코드는 계속 넣어 보면 맞힐 수 있다.
--    코드는 무작위 글자로 만든다. 헷갈리는 0·O·1·I는 빼는 것이 좋다.
--
--    넣는 예 (SQL Editor, 개발용·베타용 DB 각각):
--      insert into public.invite_codes (code, max_uses, note) values ('K7PX3MWQ9D', 20, '1차 모집');
--
-- 받는 값, 돌려주는 값, 오류는 20261219120000과 같다.

alter table public.invite_codes drop constraint invite_codes_code_check;
alter table public.invite_codes
  add constraint invite_codes_code_check check (code = upper(code) and char_length(code) between 10 and 32);

-- create or replace라 실행 권한(authenticated만)은 그대로 남는다
create or replace function public.redeem_invite_code(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_invited_at timestamptz;
  v_code public.invite_codes%rowtype;
begin
  if v_user is null then
    raise exception 'not_logged_in' using errcode = '28000';
  end if;

  -- 본인 행을 잠근다. 같은 사람의 다른 탭은 여기서 기다렸다가 앞 탭이 채운 값을 읽는다
  select p.invited_at into v_invited_at from public.profiles p where p.id = v_user for update;
  if not found then
    raise exception 'profile_not_found' using errcode = 'P0002';
  end if;
  if v_invited_at is not null then
    perform public.mark_beta_invited(v_user);
    return jsonb_build_object('status', 'already_invited');
  end if;

  select * into v_code
  from public.invite_codes c
  where c.code = upper(btrim(coalesce(p_code, '')))
    and c.active
  for update;
  if not found then
    return jsonb_build_object('status', 'invalid');
  end if;
  if v_code.used_count >= v_code.max_uses then
    return jsonb_build_object('status', 'used_up');
  end if;

  -- 위에서 본인 행을 잠갔으니 여기서는 늘 1행이다
  update public.profiles
  set invited_at = now(), invite_code_id = v_code.id
  where id = v_user;

  update public.invite_codes set used_count = used_count + 1 where id = v_code.id;
  perform public.mark_beta_invited(v_user);
  return jsonb_build_object('status', 'joined');
end;
$$;
