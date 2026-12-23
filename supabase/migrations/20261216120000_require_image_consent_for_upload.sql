-- PRIV-2: 사진 보관에 동의한 사람만 사진 보관함(recognition-images)에 올린다
--
-- 동의 여부의 기준은 profiles.image_consent_at 하나다. 값이 있으면 동의한 것이다.
-- 화면(동의 화면, 사진 화면의 확인)만으로는 막을 수 없다. 사진은 화면에서 보관함으로 바로 올리기 때문에(설계 문서 4장),
-- 화면을 거치지 않고 Storage API를 부르면 올라간다. 그래서 보관함 규칙에서 막는다.
--
-- DB-3(20261208030000_recognition_images_storage.sql)의 올리기 규칙을 지우고 동의 조건을 더해 다시 만든다.
-- 기존 마이그레이션 파일은 고치지 않는다 (AGENTS.md).
-- 읽기 규칙("본인 폴더 읽기")은 그대로 둔다. 동의하지 않아도 이미 올린 본인 사진은 읽을 수 있어야
-- 확인 화면과 분석(임시 주소 만들기)이 이어진다. 분석 API는 따로 동의를 확인한다.
--
-- profiles는 RLS "본인 읽기"가 걸려 있어서, 이 규칙 안의 조회도 로그인한 본인 행만 본다.

drop policy "recognition-images: 본인 폴더에 올리기" on storage.objects;

create policy "recognition-images: 동의한 사람이 본인 폴더에 올리기" on storage.objects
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
