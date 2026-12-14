-- 送り直しのジョブを、Vault の値の前後の空白・改行を落として送る形に置き直し（同じ名前で上書きされる）、
-- 起床の見張りを1分おきに回す。見張りは DB の中だけで動き、Vercel は呼ばない
select cron.schedule('feeed-wake', '* * * * *', $$
  select net.http_post(
    url := btrim(u.decrypted_secret, E' \t\r\n'),
    headers := jsonb_build_object('authorization', 'Bearer ' || btrim(s.decrypted_secret, E' \t\r\n'), 'content-type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  )
  from vault.decrypted_secrets u, vault.decrypted_secrets s
  where u.name = 'feeed_wake_url' and s.name = 'feeed_wake_secret'
    and exists (select 1 from public.wake w
      where w.status = 'pending' and w.next_at <= now() and (w.locked_until is null or w.locked_until < now()))
$$);

select cron.schedule('feeed-wake-watchdog', '* * * * *', $$ select public.wake_watchdog() $$);
