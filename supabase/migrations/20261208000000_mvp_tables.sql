-- DB-1: MVP 표 12개
-- 설계 문서 5장(표와 칸)과 6-3(정해진 값 목록)을 따른다.
--
-- 이 파일에서 하는 것
-- - 표, 칸, 관계를 만든다.
-- - 정해진 값 목록에 없는 코드 값은 check 제약으로 막는다.
-- - 모든 표에 행 단위 보안(RLS)을 켠다. 규칙(policy)은 DB-2에서 만든다.
--   규칙이 생기기 전까지 브라우저(anon, authenticated)에서는 아무 행도 보이지 않는다.
-- - 권한(grant)을 직접 준다. Supabase 프로젝트에서 새 표 자동 권한 부여를 꺼 두었기 때문이다.
--
-- 표를 고칠 때는 이 파일을 고치지 말고 새 마이그레이션 파일을 만든다 (설계 문서 8-5).


-- ============================================================
-- 공통 함수
-- ============================================================

-- 행을 고칠 때 updated_at을 지금 시각으로 바꾼다.
create function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;


-- ============================================================
-- 사용자
-- ============================================================

-- profiles: 사용자 한 명당 한 행. Supabase 로그인 사용자(auth.users)와 같은 id를 쓴다.
-- 가입할 때 행을 자동으로 만드는 일은 DB-5에서 한다.
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  nickname text,
  notify_hour int not null default 17 check (notify_hour between 0 and 23),
  image_consent_at timestamptz,
  -- 온보딩을 마친 시각. 비어 있으면 온보딩을 보여 준다.
  -- 재료 설정이 있는지로 판단하면, 아무것도 고르지 않고 넘어간 사람에게 온보딩이 계속 다시 뜬다.
  onboarded_at timestamptz,
  created_at timestamptz not null default now()
);


-- ============================================================
-- 식재료 사전 (모두 같이 쓰는 표)
-- ============================================================

create table public.ingredients (
  id bigint generated always as identity primary key,
  name text not null unique,
  category text not null check (category in (
    'vegetable', 'fruit', 'meat', 'seafood', 'egg_dairy', 'tofu_bean',
    'grain_noodle', 'sauce', 'processed', 'beverage', 'etc'
  )),
  -- 기본 단위는 개, g, ml 세 가지다 (설계 문서 6-2).
  default_unit text not null check (default_unit in ('개', 'g', 'ml')),
  -- 권장 보관 위치. 등록할 때 이 값이 기본으로 들어간다.
  storage_type text not null check (storage_type in ('fridge', 'freezer', 'room')),
  -- 보관 위치별 기본 소비기한(일). 그 위치에 두지 않는 재료면 비운다.
  shelf_life_fridge_days int check (shelf_life_fridge_days >= 0),
  shelf_life_freezer_days int check (shelf_life_freezer_days >= 0),
  shelf_life_room_days int check (shelf_life_room_days >= 0),
  -- 기본 소비기한을 어디서 가져왔는지 (예: 식약처 자료, 팀 추정).
  shelf_life_source text,
  -- 소금, 간장처럼 집에 있다고 보는 양념인지. 온보딩에서 이 재료들을 보여 준다.
  is_basic_seasoning boolean not null default false
);

-- 별명 사전 (계란 → 달걀)
create table public.ingredient_aliases (
  id bigint generated always as identity primary key,
  alias text not null unique,
  ingredient_id bigint not null references public.ingredients (id) on delete cascade
);
create index on public.ingredient_aliases (ingredient_id);

-- 단위 환산표 (양파 1개 = 170g). 주재료만 만든다.
create table public.ingredient_unit_conversions (
  id bigint generated always as identity primary key,
  ingredient_id bigint not null references public.ingredients (id) on delete cascade,
  unit text not null,
  amount numeric not null check (amount > 0),
  base_unit text not null check (base_unit in ('g', 'ml')),
  unique (ingredient_id, unit)
);


-- ============================================================
-- 레시피 (모두 같이 쓰는 표)
-- ============================================================

create table public.recipes (
  id bigint generated always as identity primary key,
  title text not null,
  description text,
  -- 조리 순서. 문자열 배열로 넣는다.
  steps jsonb not null default '[]'::jsonb check (jsonb_typeof(steps) = 'array'),
  recipe_type text,
  cook_method text,
  servings int check (servings > 0),
  -- 식약처 레시피 DB에 조리 시간이 없어서 지금은 비워 둔다 (설계 문서 5장).
  cook_time_min int check (cook_time_min > 0),
  image_url text,
  -- 어디서 가져왔는지와 그곳의 번호. 초기 데이터를 다시 넣어도 중복이 생기지 않게 둘을 묶어 하나만 허용한다.
  source text,
  source_id text,
  unique (source, source_id)
);

create table public.recipe_ingredients (
  id bigint generated always as identity primary key,
  recipe_id bigint not null references public.recipes (id) on delete cascade,
  -- 사전에 연결하지 못한 재료는 비워 두고 원문으로 남긴다.
  ingredient_id bigint references public.ingredients (id) on delete set null,
  raw_text text not null,
  -- "약간", "적당량"이면 수량을 비운다 (설계 문서 6-2).
  quantity numeric check (quantity > 0),
  unit text,
  is_optional boolean not null default false
);
create index on public.recipe_ingredients (recipe_id);
create index on public.recipe_ingredients (ingredient_id);


-- ============================================================
-- 사용자 재료 설정
-- ============================================================

create table public.user_ingredient_prefs (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  ingredient_id bigint not null references public.ingredients (id) on delete cascade,
  -- staple: 집에 있는 기본 양념, excluded: 못 먹는 재료
  kind text not null check (kind in ('staple', 'excluded')),
  unique (user_id, ingredient_id, kind)
);


-- ============================================================
-- 인식 기록 (영수증과 사진)
-- ============================================================

create table public.recognitions (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  source_type text not null check (source_type in ('receipt', 'photo')),
  -- Storage 안의 사진 경로. 베타가 끝나고 사진을 지우면 비운다.
  image_path text,
  store_name text,
  purchased_at date,
  total_price int check (total_price >= 0),
  -- AI 서버가 준 결과를 손대지 않고 그대로 저장한다 (설계 문서 6-4).
  ai_result jsonb not null,
  created_at timestamptz not null default now()
);
create index on public.recognitions (user_id);

create table public.recognition_items (
  id bigint generated always as identity primary key,
  recognition_id bigint not null references public.recognitions (id) on delete cascade,
  -- 영수증이나 포장지에 적힌 글자 그대로
  raw_name text not null,
  -- 사전에 없는 품목("미등록")이면 비운다.
  ingredient_id bigint references public.ingredients (id) on delete set null,
  quantity numeric check (quantity > 0),
  unit text,
  package_amount numeric check (package_amount > 0),
  amount_unit text check (amount_unit in ('g', 'ml')),
  price int check (price >= 0),
  -- 포장지에서 읽은 소비기한
  expires_at date,
  needs_review boolean not null default false,
  confidence numeric check (confidence between 0 and 1)
);
create index on public.recognition_items (recognition_id);


-- ============================================================
-- 내 냉장고
-- ============================================================

create table public.inventory (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  ingredient_id bigint not null references public.ingredients (id),
  -- 인식 결과로 등록했으면 어느 품목에서 왔는지 남긴다. 직접 입력이면 비운다.
  recognition_item_id bigint references public.recognition_items (id) on delete set null,
  source text not null check (source in ('receipt', 'photo', 'manual')),
  quantity numeric not null check (quantity >= 0),
  unit text not null,
  purchased_at date,
  expires_at date,
  expires_source text check (expires_source in ('package', 'estimated', 'user')),
  storage_type text not null check (storage_type in ('fridge', 'freezer', 'room')),
  status text not null default 'active' check (status in ('active', 'consumed', 'discarded')),
  -- 다 먹거나 버린 시각. 상태가 있음이면 비어 있고, 아니면 꼭 있어야 한다.
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- 소비기한이 있으면 출처도 있어야 하고, 없으면 출처도 없어야 한다.
  check ((expires_at is null) = (expires_source is null)),
  check ((status = 'active') = (finished_at is null))
);
-- 냉장고 목록은 "내 재료 중 있음 상태를 소비기한 순으로" 읽는다.
create index on public.inventory (user_id, status, expires_at);
create index on public.inventory (ingredient_id);
create index on public.inventory (recognition_item_id);

create trigger inventory_set_updated_at
  before update on public.inventory
  for each row execute function public.set_updated_at();


-- ============================================================
-- 알림 기기, 행동 기록
-- ============================================================

create table public.push_subscriptions (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create index on public.push_subscriptions (user_id);

create table public.event_logs (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  event_name text not null,
  properties jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index on public.event_logs (user_id, created_at);


-- ============================================================
-- 행 단위 보안 켜기 (규칙은 DB-2)
-- ============================================================

alter table public.profiles enable row level security;
alter table public.ingredients enable row level security;
alter table public.ingredient_aliases enable row level security;
alter table public.ingredient_unit_conversions enable row level security;
alter table public.recipes enable row level security;
alter table public.recipe_ingredients enable row level security;
alter table public.user_ingredient_prefs enable row level security;
alter table public.recognitions enable row level security;
alter table public.recognition_items enable row level security;
alter table public.inventory enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.event_logs enable row level security;


-- ============================================================
-- 권한
-- ============================================================
-- 권한은 "이 표에 이런 종류의 일을 할 수 있다"까지만 정한다.
-- 어느 행을 볼 수 있는지는 RLS 규칙(DB-2)이 정한다. 둘 다 통과해야 한다.
--
-- anon: 로그인하지 않은 브라우저
-- authenticated: 로그인한 브라우저
-- service_role: 비밀 열쇠를 쓰는 서버 코드. RLS를 건너뛴다.

-- 사전과 레시피: 누구나 읽기만 한다. 고치는 일은 초기 데이터 파일(service_role)로만 한다.
grant select on
  public.ingredients,
  public.ingredient_aliases,
  public.ingredient_unit_conversions,
  public.recipes,
  public.recipe_ingredients
to anon, authenticated;

-- 사용자 데이터: 로그인한 사용자만 다룬다.
-- profiles 행은 가입할 때 자동으로 만들고 계정을 지우면 같이 지워지므로 읽기와 고치기만 준다.
grant select, update on public.profiles to authenticated;
grant select, insert, update, delete on
  public.user_ingredient_prefs,
  public.recognitions,
  public.recognition_items,
  public.inventory
to authenticated;
-- 알림 기기는 등록하고 지우기만 한다.
grant select, insert, delete on public.push_subscriptions to authenticated;
-- 행동 기록은 남기기만 한다. 읽는 일은 분석할 때 service_role로 한다.
grant insert on public.event_logs to authenticated;

-- 서버 코드는 모든 표를 다룬다.
grant select, insert, update, delete on
  public.profiles,
  public.ingredients,
  public.ingredient_aliases,
  public.ingredient_unit_conversions,
  public.recipes,
  public.recipe_ingredients,
  public.user_ingredient_prefs,
  public.recognitions,
  public.recognition_items,
  public.inventory,
  public.push_subscriptions,
  public.event_logs
to service_role;
