-- PRIV-2: 바로 앞 마이그레이션(20261216120000)이 만든 올리기 규칙의 이름을 줄인다
--
-- Postgres 이름은 63바이트까지만 저장된다. 한글은 글자당 3바이트라
-- "recognition-images: 동의한 사람이 본인 폴더에 올리기"(66바이트)가 끝이 잘려 저장됐다.
-- 대시보드나 grep에서 이름으로 찾을 때 어긋나지 않게 63바이트 안의 이름으로 바꾼다.
-- 앞 마이그레이션은 개발용 DB에 이미 올라가 있어서 그 파일은 고치지 않는다 (AGENTS.md).
--
-- storage.objects는 우리 계정이 주인이 아니라서 alter policy ... rename to가 막힌다 (must be owner).
-- 규칙을 지우고 만드는 것은 되므로, 같은 조건으로 이름만 바꿔 다시 만든다. 한 마이그레이션이 한 트랜잭션이라
-- 지운 뒤 만들기 전에 규칙이 비는 순간은 밖에서 보이지 않는다.
-- 아래 지우는 이름은 DB에 실제로 저장된, 잘린 이름이다.

drop policy "recognition-images: 동의한 사람이 본인 폴더에 올리" on storage.objects;

create policy "recognition-images: 동의 후 본인 폴더에 올리기" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'recognition-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and exists (
      select 1
      from public.profiles p
      where p.id = (select auth.uid())
        and p.image_consent_at is not null
    )
  );
