-- BETA-6: 베타 가입 범위 (초대 코드, 결정 로그 L2-4)
-- 카카오·구글 로그인은 누구나 계정을 만들 수 있어서, 로그인 뒤에 초대 코드를 넣은 사람만 쓰게 한다.
--
-- 1. 초대 코드 표 invite_codes. 관리자만 SQL로 넣고 고친다. 로그인한 사용자는 읽을 수도 없다 (RLS를 켜고 규칙을 두지 않음).
--    코드마다 쓸 수 있는 횟수(max_uses)를 둔다. 코드가 퍼져도 베타 인원(10~20명, L2-8)을 넘지 않게 한다.
--    코드는 대문자로만 넣는다. 사용자가 소문자로 넣어도 함수가 대문자로 바꿔 비교한다.
--    코드를 막으려면 active를 false로 바꾼다. 이미 그 코드로 들어온 사람은 그대로 쓴다.
--
--    넣는 예 (SQL Editor, 개발용·베타용 DB 각각):
--      insert into public.invite_codes (code, max_uses, note) values ('ABCD2345', 20, '1차 모집');
--
-- 2. profiles에 초대 코드를 넣은 시각(invited_at)과 넣은 코드(invite_code_id)를 남긴다. 값이 있으면 초대된 사람이다.
--    로그인한 사용자는 이 두 칸을 고칠 수 없다. profiles 고치기 권한은 칸 단위로만 주고 있어서
--    (20261216140000_image_consent_server_only.sql) 새 칸에는 권한이 없다.
--
-- 3. 같은 표시를 로그인 토큰에도 남긴다: auth.users.raw_app_meta_data의 beta_invited = true.
--    토큰의 app_metadata로 들어가서, 요청마다 도는 proxy(web/src/proxy.ts)가 DB를 읽지 않고 확인할 수 있다.
--    app_metadata는 사용자가 고칠 수 없다 (user_metadata와 다르다). 토큰에는 다음에 토큰을 받을 때 들어가므로,
--    코드를 넣은 뒤 서버가 토큰을 새로 받는다 (invite/actions.ts). 기준은 profiles.invited_at이고 토큰은 따라간다.
--
-- 4. 지금 profiles가 있는 사람(팀원, 시험 계정)은 모두 초대된 것으로 채운다. 코드 없이 그대로 쓴다.
--
-- 탈퇴하면 profiles 행이 지워져 invited_at도 없어진다. 같은 계정으로 다시 가입하면 코드를 다시 넣어야 한다.
-- 탈퇴해도 쓴 횟수(used_count)는 돌려주지 않는다.

create table public.invite_codes (
  id bigint generated always as identity primary key,
  code text not null unique check (code = upper(code) and char_length(code) between 6 and 32),
  max_uses int not null check (max_uses > 0),
  used_count int not null default 0 check (used_count >= 0 and used_count <= max_uses),
  active boolean not null default true,
  -- 어디에 나눠 준 코드인지 관리자가 적는 메모 (예: 1차 모집)
  note text,
  created_at timestamptz not null default now()
);

alter table public.invite_codes enable row level security;
-- 규칙이 없어도 아무도 못 읽지만, "규칙 없는 표 없음" 점검(rls_check.sql)에 걸리지 않게 막는 규칙을 적어 둔다 (withdrawn_users와 같다)
create policy "아무도 못 읽음" on public.invite_codes
  for select to authenticated
  using (false);
revoke all on public.invite_codes from anon, authenticated;

alter table public.profiles
  add column invited_at timestamptz,
  add column invite_code_id bigint references public.invite_codes (id) on delete set null;

-- 4. 지금 있는 사람은 초대된 것으로 본다
update public.profiles set invited_at = now() where invited_at is null;
update auth.users u
set raw_app_meta_data = coalesce(u.raw_app_meta_data, '{}'::jsonb) || '{"beta_invited": true}'::jsonb
where exists (select 1 from public.profiles p where p.id = u.id);


-- redeem_invite_code: 초대 코드 넣기. 코드 입력 화면의 [확인](Next.js 서버 invite/actions.ts)이 부른다.
--
-- 순서 (한 트랜잭션)
-- 1. 코드 행을 잠그고(for update) 쓸 수 있는지 본다. 두 사람이 마지막 한 자리를 동시에 넣어도 한 명만 통과한다.
-- 2. 본인 profiles.invited_at이 비어 있을 때만 채운다. 이미 초대됐으면 횟수를 쓰지 않는다 (두 번 누름, 다른 탭).
-- 3. 코드의 used_count를 1 늘리고, 토큰용 표시(beta_invited)를 남긴다.
--
-- 이미 초대된 사람은 코드가 틀려도 "이미 초대됨"으로 돌려준다. 다른 탭에서 먼저 넣은 경우다.
-- 이때 토큰용 표시가 빠져 있으면 다시 채운다.
--
-- security definer: 로그인한 사용자는 invite_codes를 읽을 수 없고 invited_at, auth.users도 고칠 수 없으므로
-- 함수 주인의 권한으로 한다. 고치는 행은 auth.uid() 본인 행으로 직접 제한한다.
-- search_path = '': 다른 스키마에 같은 이름의 표를 만들어 끼어드는 것을 막는다. 그래서 표 이름에 스키마를 꼭 붙인다.
--
-- 받는 값: p_code 사용자가 넣은 코드. 앞뒤 빈칸을 지우고 대문자로 바꿔 비교한다
--
-- 돌려주는 값: { "status": 아래 중 하나 }
-- - joined: 이번에 초대됨
-- - already_invited: 이미 초대돼 있음
-- - invalid: 없는 코드이거나 막은 코드
-- - used_up: 다 쓴 코드
--
-- 오류 (raise exception의 errcode로 나눈다):
-- - 28000 not_logged_in: 로그인하지 않음
-- - P0002 profile_not_found: profiles 행이 없음 (가입할 때 자동으로 만든다. DB-5)

create function public.redeem_invite_code(p_code text)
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

  select p.invited_at into v_invited_at from public.profiles p where p.id = v_user;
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

  -- 비어 있을 때만 채운다. 다른 탭이 먼저 채웠으면 0행이 되고 횟수를 쓰지 않는다
  update public.profiles
  set invited_at = now(), invite_code_id = v_code.id
  where id = v_user
    and invited_at is null;
  if not found then
    perform public.mark_beta_invited(v_user);
    return jsonb_build_object('status', 'already_invited');
  end if;

  update public.invite_codes set used_count = used_count + 1 where id = v_code.id;
  perform public.mark_beta_invited(v_user);
  return jsonb_build_object('status', 'joined');
end;
$$;

-- 토큰용 표시. redeem_invite_code 안에서만 쓴다. 이미 있으면 auth.users를 고치지 않는다
create function public.mark_beta_invited(p_user_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update auth.users u
  set raw_app_meta_data = coalesce(u.raw_app_meta_data, '{}'::jsonb) || '{"beta_invited": true}'::jsonb
  where u.id = p_user_id
    and coalesce(u.raw_app_meta_data ->> 'beta_invited', '') <> 'true';
$$;

-- 로그인한 사용자만 코드를 넣을 수 있다. Supabase는 public 스키마의 새 함수를 anon에게도 열어 두기 때문이다.
revoke execute on function public.redeem_invite_code(text) from public, anon;
grant execute on function public.redeem_invite_code(text) to authenticated;
-- 표시 함수는 아무도 직접 부르지 못한다. 남의 번호를 넣어 초대된 것으로 만들 수 있기 때문이다
revoke execute on function public.mark_beta_invited(uuid) from public, anon, authenticated;
