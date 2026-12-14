-- 起床の秘密値を Vault の1か所だけにし、/wake が書き戻せない壊れ方でも DB だけで起床失敗を知らせる。
--
-- 最初の版は同じ秘密値を Vault（pg_cron が送る）と Vercel の WAKE_SECRET（/wake が確かめ、DB に渡す）の2か所に置いた。
-- 本番で2つの値が食い違い、投稿直後の1回も pg_cron の送り直しも forbidden で止まった。
-- 失敗はアプリが書き戻すまで記録されないので、「起こせていません」の知らせも出なかった。そこで:
-- 1. /wake は受け取った値をそのまま wake_claim に渡し、DB が Vault と比べる。Vercel は秘密値を持たない
-- 2. 投稿直後の1回は、投稿した本人のセッションで wake_claim_post を呼ぶ。自分の Post の行しか取れない
-- 3. 取り出した行ごとに使い捨ての lease を渡し、wake_result はそれで確かめる（秘密値はいらない）
-- 4. 保存から3分たっても届いていない行は、pg_cron が DB の中だけで見つけて知らせる（wake_watchdog）

alter table wake add column lease uuid;

-- 前後の空白や改行は比べない（貼り付けで混ざるため）
create or replace function wake_secret_ok(p_secret text) returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(length(btrim(p_secret, E' \t\r\n')) >= 32, false)
    and exists (select 1 from vault.decrypted_secrets
      where name = 'feeed_wake_secret' and btrim(decrypted_secret, E' \t\r\n') = btrim(p_secret, E' \t\r\n'))
$$;

drop function wake_claim(text, uuid, int);
drop function wake_result(text, uuid, boolean, text, text, text);

-- 送る時刻が来た行を取り、2分間ほかの実行から隠す。呼び出し元の確認は wake_claim / wake_claim_post が行う
create function wake_take(p_post uuid, p_limit int)
returns table (id uuid, lease uuid, post_id uuid, post_created_at timestamptz, attempts int, owner text, repo text, number int, body text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
begin
  return query
  with due as (
    select w.id from wake w
    where w.status = 'pending' and w.next_at <= now()
      and (w.locked_until is null or w.locked_until < now())
      and (p_post is null or w.post_id = p_post)
    order by w.next_at
    limit p_limit
    for update skip locked
  )
  update wake w set attempts = w.attempts + 1, locked_until = now() + interval '2 minutes',
    lease = gen_random_uuid(), updated_at = now()
  from due, wake_target t, post p
  where w.id = due.id and t.account_id = w.account_id and p.id = w.post_id
  returning w.id, w.lease, w.post_id, p.created_at, w.attempts, t.owner, t.repo, t.number, p.body;
end $$;

-- pg_cron の送り直し（/wake 経由）。秘密値は Vault の feeed_wake_secret と比べる
create function wake_claim(p_secret text, p_limit int default 20)
returns table (id uuid, lease uuid, post_id uuid, post_created_at timestamptz, attempts int, owner text, repo text, number int, body text)
language plpgsql security definer set search_path = public as $$
begin
  if not wake_secret_ok(p_secret) then
    raise exception 'forbidden';
  end if;
  return query select * from wake_take(null, p_limit);
end $$;

-- 投稿直後の1回。投稿した本人のセッションで、自分の Post の行だけ取れる
create function wake_claim_post(p_post uuid)
returns table (id uuid, lease uuid, post_id uuid, post_created_at timestamptz, attempts int, owner text, repo text, number int, body text)
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from post p join account a on a.id = p.account_id where p.id = p_post and a.user_id = auth.uid()) then
    raise exception 'forbidden';
  end if;
  return query select * from wake_take(p_post, 20);
end $$;

-- 起床失敗の知らせを1回だけ出す。元の Post に feeed として返信し、fallback の Account をメンションする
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

-- 送った結果を書く。取り出したときの lease で確かめる。
-- 失敗は 1, 2, 4, … 分（最大60分）あけて送り直し、12回で諦める。3回失敗したら知らせる
create function wake_result(p_id uuid, p_lease uuid, p_ok boolean, p_comment_url text default null, p_by text default null, p_error text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  w wake;
begin
  if p_lease is null or not exists (select 1 from wake where id = p_id and lease = p_lease) then
    raise exception 'forbidden';
  end if;
  if p_ok then
    update wake set status = 'sent', comment_url = p_comment_url, delivered_by = p_by,
      last_error = null, locked_until = null, lease = null, updated_at = now()
    where id = p_id;
    return;
  end if;
  update wake set last_error = left(coalesce(p_error, 'unknown error'), 500), locked_until = null, lease = null, updated_at = now(),
    next_at = now() + least(interval '1 minute' * power(2, greatest(attempts - 1, 0)), interval '60 minutes'),
    status = case when attempts >= 12 then 'failed' else 'pending' end
  where id = p_id
  returning * into w;
  if w.attempts >= 3 then
    perform wake_alert(w.id);
  end if;
end $$;

-- 保存から3分たっても届いていない行を知らせる。/wake が動いていなくても DB だけで出る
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

-- DB の中だけで使う関数は外から呼べなくする。Supabase は public スキーマの関数を anon / authenticated にも直接許可する
revoke execute on function wake_take(uuid, int) from public;
revoke execute on function wake_alert(uuid) from public;
revoke execute on function wake_watchdog() from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function wake_take(uuid, int) from %I', r);
      execute format('revoke execute on function wake_alert(uuid) from %I', r);
      execute format('revoke execute on function wake_watchdog() from %I', r);
      execute format('grant execute on function wake_claim(text, int) to %I', r);
      execute format('grant execute on function wake_result(uuid, uuid, boolean, text, text, text) to %I', r);
    end if;
  end loop;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'grant execute on function wake_claim_post(uuid) to authenticated';
  end if;
end $$;
