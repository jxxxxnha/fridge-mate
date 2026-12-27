-- SNS 레시피의 원본 영상 정보 (#289)
-- 영상이 비공개가 되거나 유행이 끝나도 검수한 조리법은 남아야 해서, 영상 정보를 recipes와 따로 둔다.
--
-- - 레시피 한 건에 대표 영상 하나다. recipe_id가 기본 키라서 같은 레시피에 두 번 넣을 수 없다.
-- - 플랫폼과 영상 ID는 recipes.source, source_id에 있다. 여기에 또 적지 않는다.
--   같은 영상을 두 번 넣는 것은 recipes의 unique (source, source_id)가 이미 막는다.
-- - 식약처 레시피에는 행을 만들지 않는다. 그래서 recipes와 같이 읽을 때는 행이 없는 레시피가 빠지지 않게 한다 (left join).
-- - 조회수 같은 수집 지표, 검수 메모, 보류한 후보는 넣지 않는다. 누구나 읽는 표다.

create table public.recipe_social_metadata (
  recipe_id bigint primary key references public.recipes (id) on delete cascade,
  video_url text not null check (video_url like 'https://%'),
  video_title text not null,
  channel_name text not null,
  -- 영상을 올린 한국 날짜. 모르면 비워 둔다.
  published_at date,
  -- 영상과 레시피를 검수한 한국 날짜.
  reviewed_at date not null,

  -- 아래 세 값은 서로 상관없이 바꾼다.
  -- 인기 표시를 붙일지. 근거를 확인한 것만 켠다 (#291).
  is_trending boolean not null default false,
  -- 원본 영상 링크를 보여 줄지. 추천에는 영향이 없다.
  -- 검수 파일의 is_active(적재 승인 조건)와 다른 값이라 옮겨 적지 않는다. 잘못 옮기지 않게 기본값 없이 직접 넣게 한다.
  is_video_active boolean not null,
  -- 검수한 SNS 레시피에서 나중에 조리법이나 재료 오류를 찾으면 끈다.
  -- recipes.is_recommendable은 재료 목록이 잘못된 식약처 레시피를 초기 데이터 파일로 빼는 값이다.
  -- 둘 중 하나라도 false면 추천하지 않는다. 서로 맞춰 적지 않는다.
  is_recommendable boolean not null default true
);

alter table public.recipe_social_metadata enable row level security;

-- recipes와 똑같이 누구나 읽기만 한다. 쓰기는 비밀 열쇠를 쓰는 쪽(service_role)만 한다.
create policy "누구나 읽기" on public.recipe_social_metadata
  for select to anon, authenticated using (true);

revoke all on public.recipe_social_metadata from anon, authenticated;
grant select on public.recipe_social_metadata to anon, authenticated;
grant select, insert, update, delete on public.recipe_social_metadata to service_role;
