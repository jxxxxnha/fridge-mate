alter table public.ingredients
  add column is_always_available boolean not null default false;

update public.ingredients
set is_always_available = true
where name = '물';
