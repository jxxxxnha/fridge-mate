-- NOTI-5: 매시 정각에 Next.js 발송 주소를 호출한다. 주소와 비밀 값은 DB별 Vault에 따로 넣는다.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

select cron.schedule(
  'send-expiry-notifications',
  '0 * * * *',
  $job$
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'notification_send_url'),
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'X-Cron-Secret', (select decrypted_secret from vault.decrypted_secrets where name = 'notification_cron_secret')
      ),
      body := '{}'::jsonb
    );
  $job$
);
