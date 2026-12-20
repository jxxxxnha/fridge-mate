-- 사용자별 마지막 발송 한국 날짜와 동시 예약 실행의 발송 선점 기록.
alter table public.profiles add column last_notified_on date;

create table public.notification_delivery_claims (
  user_id uuid not null references public.profiles (id) on delete cascade,
  notification_date date not null,
  claimed_at timestamptz not null default now(),
  primary key (user_id, notification_date)
);

-- 발송 작업(service_role)만 접근한다. 클라이언트가 발송 기록을 조작할 수 없다.
alter table public.notification_delivery_claims enable row level security;
revoke all on public.notification_delivery_claims from anon, authenticated;
grant select, insert, delete on public.notification_delivery_claims to service_role;
