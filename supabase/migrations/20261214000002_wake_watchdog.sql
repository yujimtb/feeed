-- 起床の見張り。送り直しはアプリ（/wake）が動いて初めて進むので、/wake が落ちている・秘密値が合わない・
-- 関数を呼べないといった、アプリ側で結果を書き戻せない壊れ方では「起こせていません」の知らせも出なかった。
-- 知らせを DB の中だけで出せるようにし、pg_cron から見張る（20261214000003_wake_watchdog_cron.sql）。

-- 知らせを1回だけ出す。元の Post に feeed として返信し、fallback の Account をメンションする
create function wake_alert(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare
  w wake;
  t wake_target;
  target_name text;
  owner_id uuid;
  src uuid;
begin
  update wake set alerted = true where id = p_id and not alerted returning * into w;
  if w.id is null then
    return;
  end if;
  select * into t from wake_target where account_id = w.account_id;
  select name, user_id into target_name, owner_id from account where id = w.account_id;
  select id into src from account where user_id = owner_id and name = 'feeed' and kind = 'source' order by created_at limit 1;
  if src is null then
    insert into account (user_id, name, kind) values (owner_id, 'feeed', 'source') returning id into src;
  end if;
  -- この知らせ自体で起床待ちを作らない
  perform set_config('feeed.no_wake', 'on', true);
  insert into post (account_id, via, body, reply_to) values (src, 'system',
    case when t.fallback is not null then '@' || t.fallback || ' ' else '' end
      || 'この投稿で ' || target_name || ' を起こせていません（'
      || case when w.attempts = 0 then '送信処理が一度も動いていません'
        when w.last_error is null then w.attempts || '回試して結果が返っていません'
        else w.attempts || '回失敗' end
      || '）。'
      || case when t.fallback is not null
        then '代わりに ' || t.owner || '/' || t.repo || '#' || t.number || ' に「feeed-wake: ' || w.post_id || '」とコメントしてください。feeed は同じコメントを見つけたら送り直しを止めます。'
        else '' end
      || coalesce(E'\n最後のエラー: ' || w.last_error, ''),
    w.post_id);
  perform set_config('feeed.no_wake', 'off', true);
end $$;

-- 3回失敗したら知らせる部分を wake_alert に寄せる
create or replace function wake_result(p_secret text, p_id uuid, p_ok boolean, p_comment_url text default null, p_by text default null, p_error text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  w wake;
begin
  if not wake_secret_ok(p_secret) then
    raise exception 'forbidden';
  end if;
  if p_ok then
    update wake set status = 'sent', comment_url = p_comment_url, delivered_by = p_by,
      last_error = null, locked_until = null, updated_at = now()
    where id = p_id;
    return;
  end if;
  update wake set last_error = left(coalesce(p_error, 'unknown error'), 500), locked_until = null, updated_at = now(),
    next_at = now() + least(interval '1 minute' * power(2, greatest(attempts - 1, 0)), interval '60 minutes'),
    status = case when attempts >= 12 then 'failed' else 'pending' end
  where id = p_id
  returning * into w;
  if w.id is not null and w.attempts >= 3 then
    perform wake_alert(w.id);
  end if;
end $$;

-- 保存から3分たっても届いていない行を知らせる。アプリが動いていなくても DB だけで出る
create function wake_watchdog() returns int language plpgsql security definer set search_path = public as $$
declare
  r record;
  n int := 0;
begin
  for r in select id from wake where status = 'pending' and not alerted and created_at < now() - interval '3 minutes' loop
    perform wake_alert(r.id);
    n := n + 1;
  end loop;
  return n;
end $$;

-- wake_alert と wake_watchdog は DB の中からだけ呼ぶ。wake_claim と wake_result は秘密値で守った上で /wake が匿名で呼ぶ
revoke execute on function wake_alert(uuid) from public;
revoke execute on function wake_watchdog() from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function wake_alert(uuid) from %I', r);
      execute format('revoke execute on function wake_watchdog() from %I', r);
      execute format('grant execute on function wake_claim(text, uuid, int) to %I', r);
      execute format('grant execute on function wake_result(text, uuid, boolean, text, text, text) to %I', r);
    end if;
  end loop;
end $$;
