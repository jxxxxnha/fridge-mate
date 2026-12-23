-- 사진 보관함 규칙 확인 (DB-3, PRIV-2)
--
-- PRIV-2부터 올리기는 사진 보관에 동의한 사람(profiles.image_consent_at이 있음)만 된다.
-- 시험 안에서 A는 동의한 사람, B는 동의하지 않은 사람으로 잠깐 바꿨다가 끝에 되돌린다.
--
-- 쓰는 법
-- 1. Supabase 대시보드 Authentication > Users에 test-a@example.com, test-b@example.com이 있어야 한다.
-- 2. SQL Editor에 이 파일 전체를 붙여 넣고 Run을 누른다.
-- 3. 결과 표의 pass 칸이 모두 true면 통과다.
--
-- 사진 파일을 실제로 올리지는 않는다. Storage가 사진을 올릴 때 하는 것처럼 storage.objects 표에
-- 그 사용자 권한으로 행을 넣고 읽어 보면서 규칙만 확인한다. 끝나면 모두 되돌려서 아무것도 남지 않는다.
-- 파일 크기·형식 제한과 임시 주소는 Storage 화면에서 따로 확인한다.
-- 개발용 DB에서는 SQL Editor에 붙여 넣어 돌려도 된다. 베타용 DB에서는 이 파일을 직접 돌리지 않고
-- `python3 scripts/run_db_checks.py --remote <베타용 ref>`로 돌린다. 시험 사용자 만들기부터 끝까지를
-- 한 트랜잭션으로 묶고 되돌려서 시험 데이터가 남지 않는다 (supabase/README.md "베타용 DB").


-- 역할과 사용자를 바꿔서 SQL 한 줄을 실행하고, 한 일은 되돌린 뒤 결과를 글자로 돌려준다.
-- 'ok 숫자': 실행됐고 숫자만큼 행이 읽히거나 바뀌었다
-- 'denied': 권한이나 규칙에 막혔다
create or replace function pg_temp.rls_try(who text, q text)
returns text
language plpgsql
as $$
declare
  n int;
  result text;
begin
  begin
    if who = 'anon' then
      perform set_config('request.jwt.claim.sub', '', true);
      perform set_config('request.jwt.claims', '{"role":"anon"}', true);
      perform set_config('role', 'anon', true);
    else
      perform set_config('request.jwt.claim.sub', who, true);
      perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true);
      perform set_config('role', 'authenticated', true);
    end if;
    execute q;
    get diagnostics n = row_count;
    result := 'ok ' || n;
    raise exception using errcode = 'P0001', message = '__rls_try_done__';
  exception
    when others then
      if sqlerrm <> '__rls_try_done__' then
        result := 'denied';
      end if;
  end;
  return result;
end;
$$;

create temp table storage_result (
  no serial,
  test text,
  expected text,
  actual text,
  pass boolean generated always as (expected = actual) stored
);

do $$
declare
  a text;
  b text;
  t text[] := '{}';
  e text[] := '{}';
  r text[] := '{}';
  bucket_ok boolean;
begin
  select id::text into a from auth.users where email = 'test-a@example.com';
  select id::text into b from auth.users where email = 'test-b@example.com';
  if a is null or b is null then
    raise exception 'Authentication > Users에서 test-a@example.com, test-b@example.com을 먼저 만든다';
  end if;

  select (public = false and file_size_limit = 5242880
          and allowed_mime_types @> array['image/jpeg', 'image/png', 'image/webp']
          and cardinality(allowed_mime_types) = 3)
    into bucket_ok
    from storage.buckets where id = 'recognition-images';
  t := t || '보관함 설정 (비공개, 5MB, jpeg·png·webp)'::text; e := e || 'true'::text; r := r || coalesce(bucket_ok::text, '보관함 없음');

  -- 이 안에서 한 일은 끝에 모두 되돌린다. 결과는 배열에 모아 두었다가 밖에서 저장한다.
  begin
    -- 준비: A의 사진 한 장이 이미 있는 상태 (관리자 권한으로)
    insert into storage.objects (bucket_id, name) values ('recognition-images', a || '/2026-12-08/__storage_test__a.jpg');
    -- 준비: A는 사진 보관에 동의함, B는 동의하지 않음 (PRIV-2). 끝에 되돌린다
    -- profiles 행이 없으면 "동의 안 한 B" 시험이 동의 조건과 상관없이 막혀서 뜻이 없어진다. 그래서 행이 없으면 멈춘다
    update public.profiles set image_consent_at = now() where id = a::uuid;
    if not found then
      raise exception 'test-a@example.com의 profiles 행이 없다';
    end if;
    update public.profiles set image_consent_at = null where id = b::uuid;
    if not found then
      raise exception 'test-b@example.com의 profiles 행이 없다';
    end if;

    t := t || 'A가 본인 폴더에 올리기'::text; e := e || 'ok 1'::text;
    r := r || pg_temp.rls_try(a, format($q$insert into storage.objects (bucket_id, name) values ('recognition-images', %L)$q$, a || '/2026-12-08/__storage_test__new.jpg'));

    t := t || 'A가 본인 사진 읽기'::text; e := e || 'ok 1'::text;
    r := r || pg_temp.rls_try(a, $q$select * from storage.objects where bucket_id = 'recognition-images' and name like '%__storage_test__a.jpg'$q$);

    t := t || '동의 안 한 B가 본인 폴더에 올리기 (PRIV-2)'::text; e := e || 'denied'::text;
    r := r || pg_temp.rls_try(b, format($q$insert into storage.objects (bucket_id, name) values ('recognition-images', %L)$q$, b || '/2026-12-08/__storage_test__b.jpg'));

    t := t || 'A가 B 폴더에 올리기'::text; e := e || 'denied'::text;
    r := r || pg_temp.rls_try(a, format($q$insert into storage.objects (bucket_id, name) values ('recognition-images', %L)$q$, b || '/2026-12-08/__storage_test__x.jpg'));

    t := t || 'A가 폴더 없이 맨 위에 올리기'::text; e := e || 'denied'::text;
    r := r || pg_temp.rls_try(a, $q$insert into storage.objects (bucket_id, name) values ('recognition-images', '__storage_test__x.jpg')$q$);

    t := t || 'A가 다른 보관함에 올리기'::text; e := e || 'denied'::text;
    r := r || pg_temp.rls_try(a, format($q$insert into storage.objects (bucket_id, name) values ('__storage_test__other', %L)$q$, a || '/x.jpg'));

    t := t || 'B에게 A 사진 안 보임'::text; e := e || 'ok 0'::text;
    r := r || pg_temp.rls_try(b, $q$select * from storage.objects where bucket_id = 'recognition-images' and name like '%__storage_test__a.jpg'$q$);

    t := t || 'B가 A 사진 덮어쓰기 (0행)'::text; e := e || 'ok 0'::text;
    r := r || pg_temp.rls_try(b, $q$update storage.objects set name = name where bucket_id = 'recognition-images' and name like '%__storage_test__a.jpg'$q$);

    t := t || 'A도 자기 사진 고치기 (0행)'::text; e := e || 'ok 0'::text;
    r := r || pg_temp.rls_try(a, $q$update storage.objects set name = name where bucket_id = 'recognition-images' and name like '%__storage_test__a.jpg'$q$);

    t := t || '로그인 안 하면 사진 안 보임'::text; e := e || 'ok 0'::text;
    r := r || pg_temp.rls_try('anon', $q$select * from storage.objects where bucket_id = 'recognition-images'$q$);

    t := t || '로그인 안 하면 올리기 막힘'::text; e := e || 'denied'::text;
    r := r || pg_temp.rls_try('anon', format($q$insert into storage.objects (bucket_id, name) values ('recognition-images', %L)$q$, a || '/x.jpg'));

    raise exception using errcode = 'P0001', message = '__storage_check_undo__';
  exception
    when others then
      if sqlerrm <> '__storage_check_undo__' then
        raise;
      end if;
  end;

  insert into storage_result (test, expected, actual)
  select x.t, x.e, x.r from unnest(t, e, r) as x(t, e, r);
end;
$$;

select no, test, expected, actual, pass from storage_result order by no;
