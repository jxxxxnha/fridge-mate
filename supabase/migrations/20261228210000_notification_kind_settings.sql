-- 알림 종류별 설정: 소비기한 알림 켜기·끄기와 아침·점심·저녁 레시피 추천 알림.
-- 모두 계정에 하나라 모든 기기에 같이 적용된다. 기기에서 알림을 받는지는 지금처럼 push_subscriptions가 정한다.
--
-- 1. 쓰지 않던 notify_enabled(모두 기본값 true)를 소비기한 알림 켜기·끄기로 쓴다. 이름만 바꾸고 값은 그대로 둔다.
--    칸 단위 고치기 권한(20261216140000)은 칸 번호에 붙어 있어 이름을 바꿔도 남는다.
-- 2. 레시피 추천 알림 전체 스위치와 끼니별 켜기·끄기, 시각을 더한다.
--    기본값은 아침 꺼짐(8시), 점심 11시, 저녁 17시다. 시각은 한국 시간 정각이고 끼니마다 고를 수 있는 범위가 다르다.
--    범위를 바꿀 때는 web/src/lib/notification-settings.ts의 MEAL_HOURS도 같이 바꾼다.
-- 3. 새 칸은 고치기 권한을 따로 줘야 사용자가 고칠 수 있다.

alter table public.profiles rename column notify_enabled to expiry_notify_enabled;

alter table public.profiles
  add column recipe_notify_enabled boolean not null default true,
  add column breakfast_notify_enabled boolean not null default false,
  add column breakfast_notify_hour int not null default 8
    constraint profiles_breakfast_notify_hour_check check (breakfast_notify_hour between 5 and 10),
  add column lunch_notify_enabled boolean not null default true,
  add column lunch_notify_hour int not null default 11
    constraint profiles_lunch_notify_hour_check check (lunch_notify_hour between 11 and 14),
  add column dinner_notify_enabled boolean not null default true,
  add column dinner_notify_hour int not null default 17
    constraint profiles_dinner_notify_hour_check check (dinner_notify_hour between 15 and 21);

grant update (
  recipe_notify_enabled,
  breakfast_notify_enabled, breakfast_notify_hour,
  lunch_notify_enabled, lunch_notify_hour,
  dinner_notify_enabled, dinner_notify_hour
) on public.profiles to authenticated;
