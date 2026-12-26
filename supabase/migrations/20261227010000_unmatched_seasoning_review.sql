-- 미검토 재료의 양념 여부는 모르는 값으로 남긴다.
alter table public.recipe_ingredients
  alter column is_unmatched_seasoning drop default,
  alter column is_unmatched_seasoning drop not null;

update public.recipe_ingredients
set is_unmatched_seasoning = null
where ingredient_id is null and is_unmatched_seasoning = false;

-- 실제 레시피에서 핵심 재료로 쓰이는 이름은 양념 표시를 지운다.
update public.recipe_ingredients
set is_unmatched_seasoning = null
where ingredient_id is null and recipe_name in (
  '감태가루', '녹차가루', '딸기잼', '무가당 코코아 파우더', '무가당 코코아가루',
  '백년초가루', '뽕잎가루', '사과즙', '시금치가루', '치자', '치자가루',
  '그린커리', '커리 소스', '떡볶이양념파우더', '양념장', '매실장아찌',
  '막걸리', '대추고', '울금가루'
);

-- 조리용 기름·소금·식초인데 양념 표기가 빠진 이름을 보완한다.
update public.recipe_ingredients
set is_unmatched_seasoning = true
where ingredient_id is null and recipe_name in (
  '현미유', '저염소금', '저나트륨소금', '올리브유엑스트라버전', '홍초',
  '2배 양조식초', '3배 식초', '키엔페퍼', '마늘즙', '귤 즙',
  '건고추', '마른 고추', '홍고추마른것', '건청양고추', '건홍고추',
  '마른 홍고추', '마른고추', '말린 홍고추', '베트남 건고추'
);
