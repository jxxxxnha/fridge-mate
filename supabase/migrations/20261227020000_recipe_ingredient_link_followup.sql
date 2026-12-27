-- 20261226160000이 옛 연결로 되돌린 재료를 다시 끊고, 잘못 끊은 재료를 잇는다 (#304, #312 리뷰).
-- 이름은 supabase/seed-data의 결정과 같다. seed.sql을 다시 넣어도 결과가 같고, 두 번 돌려도 바뀌지 않는다.

-- 다른 품목이라 연결하지 않기로 한 이름 24개 (recipe-ingredient-embedding-decisions.csv의 unmatched)
update public.recipe_ingredients ri
set ingredient_id = null, is_unmatched_seasoning = null
from public.recipes r
where r.id = ri.recipe_id and r.source = '식품안전나라' and ri.ingredient_id is not null
  and ri.recipe_name in (
    '땅콩기름', '라면스프', '해선장', '게살', '닭뼈', '닭뼈육수 재료 닭뼈',
    '골뱅이 국물', '다시팩', '동치미', '동치미국물', '물김치국물', '메주가루',
    '새우젓국', '새우젓국물', '생선육수', '크래커', '호떡반죽', '미더덕',
    '다슬기살', '과메기', '갈비', '등심얇게썬것', '미니버섯', '안심'
  );

-- 견과류는 못 먹는 재료로 걸러져야 하고, 캔참치는 다른 레시피에서 이미 참치로 연결돼 있다.
-- ghen은 '호두'를 영문 자판으로 친 글자다 (레시피 1056의 조리 순서에 호두가 나온다).
update public.recipe_ingredients ri
set ingredient_id = i.id, is_unmatched_seasoning = null
from public.recipes r, public.ingredients i, (values
    ('피스타치오', '견과류'),
    ('마카다미아', '견과류'),
    ('피칸', '견과류'),
    ('헤이즐넛', '견과류'),
    ('캔참치', '참치'),
    ('통조림 참치', '참치'),
    ('물필요량', '물'),
    ('물미지근한것', '물'),
    ('따뜻한물', '물'),
    ('건표고버섯 불릴 물', '물'),
    ('ghen', '호두')
) as link(recipe_name, ingredient_name)
where r.id = ri.recipe_id and r.source = '식품안전나라' and ri.ingredient_id is null
  and ri.recipe_name = link.recipe_name and i.name = link.ingredient_name;

-- 재료가 아닌 제목, 조리 도구, 깨진 글자는 부족한 재료로 세지 않는다 (recipe-ingredient-non-ingredients.csv).
update public.recipe_ingredients ri
set is_unmatched_seasoning = true
from public.recipes r
where r.id = ri.recipe_id and r.source = '식품안전나라' and ri.ingredient_id is null
  and ri.recipe_name in (
    '확인 필요', '청', '반죽 재료', '콩나물밥 양념',
    '대구살 양념', '나무막대기', '꼬치', '꼬치용 꼬치'
  );

comment on column public.recipe_ingredients.is_unmatched_seasoning is
  '추천 계산에서 빼는 미연결 행 (양념, 재료가 아닌 제목·조리 도구). null은 미검토이며 부족한 필수 재료로 센다';
