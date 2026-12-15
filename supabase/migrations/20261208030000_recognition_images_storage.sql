-- DB-3: 사진 보관함과 접근 규칙
-- 영수증 사진에는 카드번호, 전화번호, 회원번호가 찍혀 있을 수 있다.
-- 화면이 사진을 Supabase에 바로 올리기 때문에(설계 문서 4장 영수증 등록 흐름 2번), 보관함 규칙이 남의 사진을 막는 유일한 벽이다.
--
-- 경로 규칙: {user_id}/{YYYY-MM-DD}/{임의 이름}.jpg
-- 첫 폴더가 사용자 id다. 아래 규칙은 이 첫 폴더만 본다.
--
-- AI 서버는 이 보관함을 직접 열지 않는다. Next.js 서버가 비밀 열쇠로 임시 주소(signed URL)를 만들어 넘긴다 (ADD-4).
-- 비밀 열쇠(service_role)는 아래 규칙을 건너뛴다.


-- 보관함(버킷)
-- public = false: 비공개라서 주소만 알아도 열리지 않는다.
-- 파일 크기와 형식 제한은 Supabase Storage가 올릴 때 검사한다.
-- 아이폰 사진(HEIC)은 화면에서 JPEG로 바꿔서 올린다 (ADD-3). 그래서 HEIC는 받지 않는다.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'recognition-images',
  'recognition-images',
  false,
  5 * 1024 * 1024,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do nothing;


-- storage.objects는 모든 보관함의 파일이 같이 들어 있는 표다. 그래서 규칙마다 bucket_id를 꼭 확인한다.
-- storage.foldername(name)은 경로를 폴더별로 나눈 배열이다. [1]이 첫 폴더다.

create policy "recognition-images: 본인 폴더에 올리기" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'recognition-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy "recognition-images: 본인 폴더 읽기" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'recognition-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- 고치기와 지우기 규칙은 만들지 않는다. 같은 이름으로 덮어쓰기(upsert)도 할 수 없다.
-- 사진은 베타가 끝난 뒤 관리자가 한꺼번에 지운다. 올릴 때는 매번 새 임의 이름을 쓴다.
