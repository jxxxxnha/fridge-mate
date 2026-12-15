-- 추천·상세·온보딩은 항상 있는 재료가 기본 양념인 물 한 종류라고 가정한다.
-- ingredients.name의 기존 UNIQUE 제약으로 물 행은 최대 하나다.
alter table public.ingredients
  add constraint ingredients_always_available_water_only
  check (not is_always_available or (name = '물' and is_basic_seasoning));
