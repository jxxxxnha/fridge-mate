-- 한국 시각 03:00에 이틀 전까지의 선점 기록을 정리한다.
select cron.schedule(
  'cleanup-notification-delivery-claims',
  '0 18 * * *',
  $$delete from public.notification_delivery_claims
    where notification_date < (now() at time zone 'Asia/Seoul')::date - 1$$
);
