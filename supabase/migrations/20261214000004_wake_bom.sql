-- Vault に貼った値の先頭に BOM（U+FEFF）が付いていると、/wake 側は BOM を落として渡し、DB 側は落とさずに比べるので、
-- 送り直しが全部 forbidden になる（本番で起きた）。比べる側と送る側の両方で、前後の空白・改行・BOM を落とす。

create or replace function wake_trim(v text) returns text language sql immutable set search_path = '' as $$
  select btrim(v, E' \t\r\n' || U&'\FEFF')
$$;

create or replace function wake_secret_ok(p_secret text) returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(length(public.wake_trim(p_secret)) >= 32, false)
    and exists (select 1 from vault.decrypted_secrets
      where name = 'feeed_wake_secret' and public.wake_trim(decrypted_secret) = public.wake_trim(p_secret))
$$;

select cron.schedule('feeed-wake', '* * * * *', $$
  select net.http_post(
    url := public.wake_trim(u.decrypted_secret),
    headers := jsonb_build_object('authorization', 'Bearer ' || public.wake_trim(s.decrypted_secret), 'content-type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  )
  from vault.decrypted_secrets u, vault.decrypted_secrets s
  where u.name = 'feeed_wake_url' and s.name = 'feeed_wake_secret'
    and exists (select 1 from public.wake w
      where w.status = 'pending' and w.next_at <= now() and (w.locked_until is null or w.locked_until < now()))
$$);
