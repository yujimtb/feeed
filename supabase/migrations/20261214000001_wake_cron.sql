-- 起床の送り直し。pg_cron が1分おきに /wake を叩く（Vercel Hobby の Cron は1日1回までのため）。
-- Vault に feeed_wake_url（例: https://<デプロイ先>/wake）と feeed_wake_secret を入れるまでは何も送らない。
-- pg_cron / pg_net は PGlite のテストに無いので、テーブル定義とは別ファイルにしている
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;

select cron.schedule('feeed-wake', '* * * * *', $$
  select net.http_post(
    url := u.decrypted_secret,
    headers := jsonb_build_object('authorization', 'Bearer ' || s.decrypted_secret, 'content-type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  )
  from vault.decrypted_secrets u, vault.decrypted_secrets s
  where u.name = 'feeed_wake_url' and s.name = 'feeed_wake_secret'
$$);
