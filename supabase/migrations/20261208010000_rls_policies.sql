-- DB-2: 행 단위 보안(RLS) 규칙
-- DB-1에서 모든 표에 RLS를 켜고 권한(grant)을 줬다. 이 파일은 "어느 행"을 다룰 수 있는지 정한다.
-- 권한과 규칙을 둘 다 통과해야 한다. 그래서 규칙은 DB-1에서 준 권한의 종류와 똑같이 맞춘다.
--
-- auth.uid()는 지금 로그인한 사용자의 id다. 로그인하지 않았으면 null이라 어떤 행과도 같지 않다.
-- 규칙 안에서는 (select auth.uid())로 감싼다. 행마다 다시 계산하지 않고 한 번만 계산해서 빠르다 (Supabase 문서 권장).
--
-- using: 읽거나 고치거나 지울 수 있는 기존 행
-- with check: 새로 넣거나 고친 뒤의 행. 이걸 빼면 남의 user_id로 행을 만들 수 있다.
--
-- service_role(비밀 열쇠를 쓰는 서버 코드)은 이 규칙을 건너뛴다.
-- 비밀 열쇠로 사용자 데이터를 다룰 때는 코드에서 user_id 조건을 직접 걸어야 한다.


-- ============================================================
-- 사전과 레시피: 누구나 읽기만
-- ============================================================
-- 쓰기 규칙은 만들지 않는다. 쓰기는 초기 데이터 파일(service_role)로만 한다.

create policy "누구나 읽기" on public.ingredients
  for select to anon, authenticated using (true);

create policy "누구나 읽기" on public.ingredient_aliases
  for select to anon, authenticated using (true);

create policy "누구나 읽기" on public.ingredient_unit_conversions
  for select to anon, authenticated using (true);

create policy "누구나 읽기" on public.recipes
  for select to anon, authenticated using (true);

create policy "누구나 읽기" on public.recipe_ingredients
  for select to anon, authenticated using (true);


-- ============================================================
-- profiles: 본인 행만 읽고 고친다
-- ============================================================
-- 행은 가입할 때 자동으로 만들고(DB-5) 계정을 지우면 같이 지워지므로 추가·삭제 규칙은 없다.

create policy "본인 읽기" on public.profiles
  for select to authenticated
  using (id = (select auth.uid()));

create policy "본인 고치기" on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));


-- ============================================================
-- 본인 행만 읽기, 추가, 고치기, 지우기
-- ============================================================

-- user_ingredient_prefs
create policy "본인 읽기" on public.user_ingredient_prefs
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy "본인 추가" on public.user_ingredient_prefs
  for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy "본인 고치기" on public.user_ingredient_prefs
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "본인 지우기" on public.user_ingredient_prefs
  for delete to authenticated
  using (user_id = (select auth.uid()));

-- recognitions
create policy "본인 읽기" on public.recognitions
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy "본인 추가" on public.recognitions
  for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy "본인 고치기" on public.recognitions
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "본인 지우기" on public.recognitions
  for delete to authenticated
  using (user_id = (select auth.uid()));


-- ============================================================
-- recognition_items: 부모 인식 기록의 주인만
-- ============================================================
-- 이 표에는 user_id 칸이 없다. 부모 recognitions 행을 찾아서 주인을 본다.
-- recognitions에도 RLS가 걸려 있어서, 아래 exists 안에서는 본인 인식 기록만 보인다.
-- 그래도 뜻이 분명하게 user_id 조건을 직접 적는다.

create policy "본인 읽기" on public.recognition_items
  for select to authenticated
  using (exists (
    select 1 from public.recognitions r
    where r.id = recognition_id and r.user_id = (select auth.uid())
  ));

create policy "본인 추가" on public.recognition_items
  for insert to authenticated
  with check (exists (
    select 1 from public.recognitions r
    where r.id = recognition_id and r.user_id = (select auth.uid())
  ));

create policy "본인 고치기" on public.recognition_items
  for update to authenticated
  using (exists (
    select 1 from public.recognitions r
    where r.id = recognition_id and r.user_id = (select auth.uid())
  ))
  with check (exists (
    select 1 from public.recognitions r
    where r.id = recognition_id and r.user_id = (select auth.uid())
  ));

create policy "본인 지우기" on public.recognition_items
  for delete to authenticated
  using (exists (
    select 1 from public.recognitions r
    where r.id = recognition_id and r.user_id = (select auth.uid())
  ));


-- ============================================================
-- inventory: 본인 행만. 연결한 인식 품목도 본인 것이어야 한다
-- ============================================================
-- recognition_item_id에 남의 인식 품목 번호를 넣지 못하게 막는다.

create policy "본인 읽기" on public.inventory
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy "본인 추가" on public.inventory
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and (
      recognition_item_id is null
      or exists (
        select 1 from public.recognition_items ri
        join public.recognitions r on r.id = ri.recognition_id
        where ri.id = recognition_item_id and r.user_id = (select auth.uid())
      )
    )
  );

create policy "본인 고치기" on public.inventory
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and (
      recognition_item_id is null
      or exists (
        select 1 from public.recognition_items ri
        join public.recognitions r on r.id = ri.recognition_id
        where ri.id = recognition_item_id and r.user_id = (select auth.uid())
      )
    )
  );

create policy "본인 지우기" on public.inventory
  for delete to authenticated
  using (user_id = (select auth.uid()));


-- ============================================================
-- push_subscriptions: 본인 행만 읽기, 추가, 지우기
-- ============================================================

create policy "본인 읽기" on public.push_subscriptions
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy "본인 추가" on public.push_subscriptions
  for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy "본인 지우기" on public.push_subscriptions
  for delete to authenticated
  using (user_id = (select auth.uid()));


-- ============================================================
-- event_logs: 본인 user_id로 남기기만
-- ============================================================
-- 읽기 규칙은 만들지 않는다. 분석은 service_role이나 대시보드에서 한다.

create policy "본인으로 남기기" on public.event_logs
  for insert to authenticated
  with check (user_id = (select auth.uid()));
