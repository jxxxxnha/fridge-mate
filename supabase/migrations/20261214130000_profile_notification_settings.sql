-- 소비기한 알림 설정. 화면의 고정 임박 기준과 별도로 사용한다.
alter table public.profiles
  add column notify_days_before int not null default 3
    constraint profiles_notify_days_before_check check (notify_days_before between 1 and 10),
  add column notify_enabled boolean not null default true;

-- profiles의 기존 본인 읽기·고치기 RLS 정책이 새 칸에도 적용된다.
