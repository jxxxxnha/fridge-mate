-- Keep the recipes and their ingredients intact so direct detail links still work.
alter table public.recipes
  add column is_recommendable boolean not null default true;

-- Source IDs and reasons are recorded in seed-data/recipe-recommendation-exclusions.csv.
update public.recipes
set is_recommendable = false
where source = '식품안전나라'
  and source_id in (
    '217', '587', '588', '693', '832', '3568', '566', '834',
    '779', '613', '916', '3196', '396', '315', '1076', '219',
    '364', '804', '1026', '2967', '3066', '3067', '3068'
  );
