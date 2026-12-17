import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { addressedTo, type Post } from '../lib/feed.ts'

const A = '00000000-0000-0000-0000-00000000000a'
const B = '00000000-0000-0000-0000-00000000000b'

// Supabase の auth スキーマと authenticated ロールを最小限だけ再現する
const db = new PGlite()
await db.exec(`
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable
    as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create role authenticated;
  insert into auth.users values ('${A}'), ('${B}');
  create schema vault;
  create table vault.decrypted_secrets (name text, decrypted_secret text);
`)
await db.exec(readFileSync(new URL('../supabase/migrations/20261026000000_init.sql', import.meta.url), 'utf8'))
await db.exec(readFileSync(new URL('../supabase/migrations/20261027000000_avatar.sql', import.meta.url), 'utf8'))
await db.exec(readFileSync(new URL('../supabase/migrations/20261028000000_push.sql', import.meta.url), 'utf8'))
await db.exec(readFileSync(new URL('../supabase/migrations/20261214000000_wake.sql', import.meta.url), 'utf8'))
await db.exec(readFileSync(new URL('../supabase/migrations/20261218000000_wake_thread_mention.sql', import.meta.url), 'utf8'))
await db.exec(readFileSync(new URL('../supabase/migrations/20261218010000_account_notify_all.sql', import.meta.url), 'utf8'))
await db.exec('grant usage on schema public, auth to authenticated; grant all on all tables in schema public to authenticated;')

async function as<T>(user: string, sql: string, params: unknown[] = []) {
  await db.exec(`reset role; set request.jwt.claim.sub = '${user}'; set role authenticated;`)
  return (await db.query<T>(sql, params)).rows
}

const [a] = await as<{ id: string }>(A, `insert into account (name, kind) values ('me', 'human') returning id`)
const [b] = await as<{ id: string }>(B, `insert into account (name, kind) values ('other', 'human') returning id`)

test('reply は root_id を継承し、created_at はサーバーが決める', async () => {
  const [root] = await as<{ id: string; root_id: string | null }>(A,
    `insert into post (account_id, via, body) values ($1, 'web', 'hi') returning id, root_id`, [a.id])
  assert.equal(root.root_id, null)
  const [r1] = await as<{ id: string; root_id: string }>(A,
    `insert into post (account_id, via, body, reply_to) values ($1, 'mcp', 're', $2) returning id, root_id`, [a.id, root.id])
  const [r2] = await as<{ root_id: string; created_at: Date }>(A,
    `insert into post (account_id, via, body, reply_to, created_at) values ($1, 'mcp', 're2', $2, '2000-01-01') returning root_id, created_at`, [a.id, r1.id])
  assert.equal(r1.root_id, root.id)
  assert.equal(r2.root_id, root.id)
  assert.ok(r2.created_at.getFullYear() > 2000)
})

test('他ユーザーの Account では投稿できず、Post も見えず、返信もできない', async () => {
  await assert.rejects(as(A, `insert into post (account_id, via, body) values ($1, 'web', 'x')`, [b.id]))
  const [p] = await as<{ id: string }>(B, `insert into post (account_id, via, body) values ($1, 'web', 'secret') returning id`, [b.id])
  assert.equal((await as(A, `select * from post where id = $1`, [p.id])).length, 0)
  await assert.rejects(as(A, `insert into post (account_id, via, body, reply_to) values ($1, 'web', 'x', $2)`, [a.id, p.id]), /reply_to not found/)
})

test('avatar_url と notify_all は自分の Account だけ更新できる', async () => {
  await as(A, `update account set avatar_url = 'https://example.com/a.png', notify_all = true where id = $1`, [a.id])
  assert.deepEqual(
    (await as<{ avatar_url: string; notify_all: boolean }>(A, `select avatar_url, notify_all from account where id = $1`, [a.id]))[0],
    { avatar_url: 'https://example.com/a.png', notify_all: true },
  )
  await as(A, `update account set avatar_url = 'https://example.com/x.png', notify_all = true where id = $1`, [b.id])
  assert.deepEqual(
    (await as<{ avatar_url: string | null; notify_all: boolean }>(B, `select avatar_url, notify_all from account where id = $1`, [b.id]))[0],
    { avatar_url: null, notify_all: false },
  )
})

test('oauth_grant は自分の Account にしか紐付けられない', async () => {
  const client = '00000000-0000-0000-0000-0000000000cc'
  await assert.rejects(as(A, `insert into oauth_grant (client_id, account_id) values ($1, $2)`, [client, b.id]))
  await as(A, `insert into oauth_grant (client_id, account_id) values ($1, $2)`, [client, a.id])
  assert.equal((await as(B, `select * from oauth_grant`)).length, 0)
})

test('push_subscription は自分の Account にしか紐付けられず、他ユーザーからは見えない', async () => {
  const keys = '{"p256dh":"x","auth":"y"}'
  await assert.rejects(as(A, `insert into push_subscription (endpoint, account_id, keys) values ('https://push.example/1', $1, $2)`, [b.id, keys]))
  await assert.rejects(as(A, `insert into push_subscription (endpoint, account_id, keys) values ('http://push.example/1', $1, $2)`, [a.id, keys]))
  await as(A, `insert into push_subscription (endpoint, account_id, keys) values ('https://push.example/1', $1, $2)`, [a.id, keys])
  assert.equal((await as(B, `select * from push_subscription`)).length, 0)
})

test('addressedTo はメンションと自分の Post への返信を拾い、自分の投稿は除く', async () => {
  const p = (id: string, name: string, body: string, reply_to: string | null = null, root_id: string | null = null) =>
    ({ id, body, reply_to, root_id, created_at: '2026-01-01T00:00:00Z', account: { name } }) as Post
  // 自分（me）の Post は m1 だけという想定の最小スタブ
  const sb = {
    from: () => ({
      select: () => ({
        or: async () => ({ data: [{ id: 'm1', root_id: null, account_id: a.id, body: 'hi', created_at: '2026-01-01T00:00:00Z' }], error: null }),
      }),
    }),
  }
  const hits = await addressedTo(sb as never, { id: a.id, name: 'Me' }, [
    p('1', 'Muse', 'hi @me'),
    p('2', 'Muse', 're', 'm1'),
    p('3', 'Muse', 're', 'x1'),
    p('4', 'Me', 'note to @me'),
    p('5', 'Dots', 'plain'),
    p('6', 'Muse', 'hi @MeToo'),
    p('7', 'Muse', 'mail foo@me.com'),
  ])
  assert.deepEqual(hits.map((h) => h.id), ['1', '2'])
})

test('addressedTo は Slack 仕様と同様に、メンションされた投稿を含むスレッドへの後続返信も拾う', async () => {
  const p = (id: string, name: string, body: string, reply_to: string | null, root_id: string | null, created_at: string) =>
    ({ id, body, reply_to, root_id, created_at, account: { name } }) as Post
  const threadRows = [
    { id: 'r1', root_id: null, account_id: 'other', body: '@Muse @Claude Duet 確認お願い', created_at: '2026-01-01T00:00:00Z' },
    { id: 'r2', root_id: null, account_id: 'other', body: '全体共有', created_at: '2026-01-01T00:00:00Z' },
    { id: 'c2m', root_id: 'r2', account_id: 'other', body: '@Claude Duet ここ見て', created_at: '2026-01-01T00:02:00Z' },
  ]
  const sb = {
    from: () => ({
      select: () => ({
        or: async () => ({ data: threadRows, error: null }),
      }),
    }),
  }
  const hits = await addressedTo(sb as never, { id: a.id, name: 'Claude Duet' }, [
    // r1 でメンション済み -> メンション無しの直接返信・孫返信どちらも通知対象
    p('c1', 'ゆーじ', '追記です', 'r1', 'r1', '2026-01-01T00:01:00Z'),
    p('c2', 'Muse', '見ました', 'c1', 'r1', '2026-01-01T00:02:00Z'),
    // 自分の返信は除く
    p('c3', 'Claude Duet', '対応します', 'c2', 'r1', '2026-01-01T00:03:00Z'),
    // r2 でメンションされる前の投稿は遡って通知しない、メンション後の返信は通知する
    p('c2before', 'Muse', 'メンション前の返信', 'r2', 'r2', '2026-01-01T00:01:00Z'),
    p('c2after', 'Muse', 'メンション後の返信', 'c2m', 'r2', '2026-01-01T00:03:00Z'),
  ])
  assert.deepEqual(hits.map((h) => h.id), ['c1', 'c2', 'c2after'])
})

test('addressedTo は notify_all オンのメンション無し投稿を全 Account に通知し、メンション時は対象のみ通知する', async () => {
  const p = (
    id: string,
    name: string,
    body: string,
    opts: { notify_all?: boolean; reply_to?: string | null; root_id?: string | null } = {},
  ) =>
    ({
      id,
      body,
      reply_to: opts.reply_to ?? null,
      root_id: opts.root_id ?? null,
      created_at: '2026-01-01T00:05:00Z',
      account: { name, notify_all: opts.notify_all ?? false },
    }) as Post

  const accountRows = [{ name: 'ゆーじ' }, { name: 'Muse' }, { name: 'Claude Duet' }]
  const threadRows = [
    { id: 'r1', root_id: null, account_id: a.id, body: 'duet root', created_at: '2026-01-01T00:00:00Z' },
  ]
  const sb = {
    from: (table: string) => ({
      select: () =>
        table === 'account'
          ? Promise.resolve({ data: accountRows, error: null })
          : { or: async () => ({ data: threadRows, error: null }) },
    }),
  }

  const posts = [
    // notify_all オン・メンション無し -> 全他 Account へ通知
    p('all1', 'ゆーじ', 'おはよう', { notify_all: true }),
    // notify_all オン・未知ハンドル(@supabase) -> 既知 Account 宛てではないので全通知
    p('all2', 'ゆーじ', '@supabase/ssr を更新して', { notify_all: true }),
    // notify_all オン・@Muse のみメンション -> Claude Duet には通知しない
    p('onlyMuse', 'ゆーじ', '@Muse これ見て', { notify_all: true }),
    // notify_all オン・@Muse と @Claude Duet 両方メンション -> 両方に通知
    p('both', 'ゆーじ', '@Muse @Claude Duet 確認して', { notify_all: true }),
    // Claude Duet の投稿への返信でも @Muse を明示メンションしていれば Claude Duet には通知しない
    p('replyOnlyMuse', 'ゆーじ', '@Muse 引き継いで', { reply_to: 'r1', root_id: 'r1' }),
    // 自分の投稿（notify_all オンでも除外）
    p('self', 'Claude Duet', '自己投稿', { notify_all: true }),
  ]

  const duetHits = await addressedTo(sb as never, { id: a.id, name: 'Claude Duet' }, posts)
  assert.deepEqual(duetHits.map((h) => h.id), ['all1', 'all2', 'both'])

  const museHits = await addressedTo(sb as never, { id: 'muse-id', name: 'Muse' }, posts)
  assert.deepEqual(museHits.map((h) => h.id), ['all1', 'all2', 'onlyMuse', 'both', 'replyOnlyMuse', 'self'])
})

test('addressedTo は threads: true のとき、自分が参加したスレッドへの投稿も拾う', async () => {
  const p = (id: string, name: string, body: string, reply_to: string | null, root_id: string | null) =>
    ({ id, body, reply_to, root_id, created_at: '2026-01-01T00:05:00Z', account: { name } }) as Post
  // 自分（me）の Post は、スレッド r1 の起点と、スレッド r2 への返信 m2 という想定の最小スタブ
  const filters: string[] = []
  const sb = {
    from: () => ({
      select: () => ({
        or: async (f: string) => {
          filters.push(f)
          return {
            data: [
              { id: 'r1', root_id: null, account_id: a.id, body: 'root1', created_at: '2026-01-01T00:00:00Z' },
              { id: 'm2', root_id: 'r2', account_id: a.id, body: 'reply2', created_at: '2026-01-01T00:01:00Z' },
            ],
            error: null,
          }
        },
      }),
    }),
  }
  const posts = [
    p('1', 'Muse', 'a', 'x1', 'r1'),
    p('2', 'Hark', 'b', 'x2', 'r2'),
    p('3', 'Muse', 'c', 'x3', 'r3'),
    p('4', 'Me', 'd', 'x4', 'r1'),
    p('5', 'Muse', 'root', null, null),
  ]
  const hits = await addressedTo(sb as never, { id: a.id, name: 'Me' }, posts, { threads: true })
  assert.deepEqual(hits.map((h) => h.id), ['1', '2'])
  assert.equal(filters.length, 1)
  // 既定ではスレッド参加（メンション無し）を見ない
  assert.deepEqual((await addressedTo(sb as never, { id: a.id, name: 'Me' }, posts)).map((h) => h.id), [])
})
