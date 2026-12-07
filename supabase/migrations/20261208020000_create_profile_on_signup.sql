-- DB-5: 가입하면 profiles 행을 자동으로 만든다
-- 냉장고, 인식 기록, 재료 설정이 모두 profiles.id를 가리켜서, 이 행이 없으면 저장이 실패한다.
--
-- 이 함수가 오류를 내면 가입 자체가 실패한다. 그래서 없을 수 있는 값(닉네임)은 비워 둘 수 있게 하고,
-- 이메일에는 기대지 않는다. 카카오는 이메일을 받지 않는다 (설계 문서 7장).


-- 새 사용자의 profiles 행을 만든다.
-- security definer: 가입을 처리하는 Supabase 내부 역할에는 profiles에 쓸 권한이 없어서,
-- 이 함수를 만든 역할(postgres)의 권한으로 실행한다.
-- search_path = '': 다른 스키마에 같은 이름의 표를 만들어 끼어드는 것을 막는다. 그래서 표 이름에 스키마를 꼭 붙인다.
create function public.create_profile_for_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, nickname)
  values (
    new.id,
    -- 로그인 서비스가 준 이름이 있으면 닉네임으로 쓴다. 없거나 빈 글자면 비워 둔다.
    -- 카카오와 구글이 이름을 주는 키가 달라서 흔한 키를 차례로 본다.
    left(nullif(btrim(coalesce(
      new.raw_user_meta_data ->> 'nickname',
      new.raw_user_meta_data ->> 'name',
      new.raw_user_meta_data ->> 'full_name',
      new.raw_user_meta_data ->> 'preferred_username'
    )), ''), 50)
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

-- 트리거로만 쓰는 함수다. 누가 직접 부르지 못하게 실행 권한을 모두 거둔다.
-- 트리거는 이 권한 없이도 실행된다.
revoke all on function public.create_profile_for_new_user() from public, anon, authenticated;

create trigger create_profile_on_signup
  after insert on auth.users
  for each row execute function public.create_profile_for_new_user();


-- 이 파일을 적용하기 전에 이미 가입한 사용자(테스트 계정 등)도 profiles 행을 채운다.
insert into public.profiles (id, nickname)
select
  u.id,
  left(nullif(btrim(coalesce(
    u.raw_user_meta_data ->> 'nickname',
    u.raw_user_meta_data ->> 'name',
    u.raw_user_meta_data ->> 'full_name',
    u.raw_user_meta_data ->> 'preferred_username'
  )), ''), 50)
from auth.users u
on conflict (id) do nothing;
