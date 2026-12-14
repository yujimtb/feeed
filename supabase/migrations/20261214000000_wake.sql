-- GitHub の Issue / PR コメントで起きる Account（Claude Duet など）を、確実に起こすための記録。
-- 宛先の Post が保存されたら、同じトランザクションでトリガーが起床待ちの行を作る。
-- 送るのはアプリ（/wake）で、投稿直後に1回、その後は pg_cron が1分おきに /wake を叩いて送り直す。

-- 起こす Account と、起床コメントを付ける Issue / PR。fallback は送れないときにメンションする Account 名
create table wake_target (
  account_id uuid primary key references account on delete cascade,
  owner text not null check (owner ~ '^[A-Za-z0-9_.-]+$'),
  repo text not null check (repo ~ '^[A-Za-z0-9_.-]+$'),
  number int not null check (number > 0),
  fallback text check (fallback is null or length(fallback) between 1 and 50)
);

create table wake (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references post on delete cascade,
  account_id uuid not null references account on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  attempts int not null default 0,
  next_at timestamptz not null default now(),
  locked_until timestamptz,
  comment_url text,
  delivered_by text,
  last_error text,
  alerted boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (post_id, account_id)
);
create index on wake (next_at) where status = 'pending';

alter table wake_target enable row level security;
alter table wake enable row level security;

create policy wake_target_all on wake_target for all to authenticated
  using (exists (select 1 from account a where a.id = account_id and a.user_id = (select auth.uid())))
  with check (exists (select 1 from account a where a.id = account_id and a.user_id = (select auth.uid())));
create policy wake_select on wake for select to authenticated
  using (exists (select 1 from account a where a.id = account_id and a.user_id = (select auth.uid())));

-- feeed 自身の投稿（起床失敗の知らせ）
alter table post drop constraint post_via_check;
alter table post add constraint post_via_check check (via in ('web', 'mcp', 'system'));

-- 宛先の判定は lib/feed.ts の addressedTo(threads: true) と同じ。
-- @名前 のメンション、その Account の Post への返信、その Account が起点を書いたか返信したスレッドへの投稿。自分の投稿は除く
create function post_after_insert_wake() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if current_setting('feeed.no_wake', true) = 'on' then
    return null;
  end if;
  insert into wake (post_id, account_id)
  select new.id, t.account_id
  from wake_target t
  join account a on a.id = t.account_id
  join account me on me.id = new.account_id
  where a.user_id = me.user_id and a.name <> me.name
    and (position(lower('@' || a.name) in lower(new.body)) > 0
      or exists (select 1 from post p where p.id = new.reply_to and p.account_id = t.account_id)
      or (new.root_id is not null and exists (
        select 1 from post p where (p.id = new.root_id or p.root_id = new.root_id) and p.account_id = t.account_id)))
  on conflict do nothing;
  return null;
end $$;

create trigger post_after_insert_wake after insert on post
  for each row execute function post_after_insert_wake();

-- /wake だけが知る秘密値。Vault の feeed_wake_secret と Vercel の WAKE_SECRET に同じ値を置く
create function wake_secret_ok(p_secret text) returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(length(p_secret) >= 32, false)
    and exists (select 1 from vault.decrypted_secrets where name = 'feeed_wake_secret' and decrypted_secret = p_secret)
$$;
-- Supabase は public スキーマの関数を anon / authenticated にも直接許可するので、そちらからも外す
revoke execute on function wake_secret_ok(text) from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function wake_secret_ok(text) from %I', r);
    end if;
  end loop;
end $$;

-- 送る時刻が来た行を取り、2分間ほかの実行から隠す。p_post を渡すとその Post の行だけ（投稿直後の1回目）
create function wake_claim(p_secret text, p_post uuid default null, p_limit int default 20)
returns table (id uuid, post_id uuid, post_created_at timestamptz, attempts int, owner text, repo text, number int, body text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not wake_secret_ok(p_secret) then
    raise exception 'forbidden';
  end if;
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
  update wake w set attempts = w.attempts + 1, locked_until = now() + interval '2 minutes', updated_at = now()
  from due, wake_target t, post p
  where w.id = due.id and t.account_id = w.account_id and p.id = w.post_id
  returning w.id, w.post_id, p.created_at, w.attempts, t.owner, t.repo, t.number, p.body;
end $$;

-- 送った結果を書く。失敗は 1, 2, 4, … 分（最大60分）あけて送り直し、12回で諦める。
-- 3回失敗したら、元の Post に feeed として返信し、fallback の Account をメンションして代わりに起こしてもらう
create function wake_result(p_secret text, p_id uuid, p_ok boolean, p_comment_url text default null, p_by text default null, p_error text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  w wake;
  t wake_target;
  target_name text;
  owner_id uuid;
  src uuid;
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
  if w.id is null or w.alerted or w.attempts < 3 then
    return;
  end if;
  update wake set alerted = true where id = w.id;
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
      || 'この投稿で ' || target_name || ' を起こせていません（' || w.attempts || '回失敗）。'
      || case when t.fallback is not null
        then '代わりに ' || t.owner || '/' || t.repo || '#' || t.number || ' に「feeed-wake: ' || w.post_id || '」とコメントしてください。feeed は同じコメントを見つけたら送り直しを止めます。'
        else '' end
      || E'\n最後のエラー: ' || w.last_error,
    w.post_id);
  perform set_config('feeed.no_wake', 'off', true);
end $$;
