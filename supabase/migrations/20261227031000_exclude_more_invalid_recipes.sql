-- 원본의 제목·조리법·재료 목록이 서로 맞지 않는 레시피는 직접 조회만 허용한다.
-- 사유는 seed-data/recipe-recommendation-exclusions.csv에 기록한다.
update public.recipes
set is_recommendable = false
where source = '식품안전나라'
  and source_id in (
    '373', '559', '583', '599', '619', '630', '670',
    '1062', '3260', '3275'
  );
