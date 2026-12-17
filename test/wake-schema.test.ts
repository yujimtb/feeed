import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

const A = '00000000-0000-0000-0000-00000000000a'
const B = '00000000-0000-0000-0000-00000000000b'
const SECRET = 's'.repeat(40)

// Supabase の auth・vault と authenticated ロールを最小限だけ再現する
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
  -- 本番と同じく、貼り付けで先頭に BOM が付いた値を入れておく
  insert into vault.decrypted_secrets values ('feeed_wake_secret', '\uFEFF${SECRET}\n');
  create schema cron;
  create function cron.schedule(n text, s text, c text) returns bigint language sql as $$ select 1::bigint $$;
`)
for (const f of ['20261026000000_init', '20261027000000_avatar', '20261028000000_push', '20261214000000_wake', '20261214000002_wake_single_secret', '20261214000004_wake_bom', '20261218000000_wake_thread_mention', '20261218010000_account_notify_all']) {
  await db.exec(readFileSync(new URL(`../supabase/migrations/${f}.sql`, import.meta.url), 'utf8'))
}
await db.exec('grant usage on schema public, auth to authenticated; grant all on all tables in schema public to authenticated;')

async function as<T>(user: string, sql: string, params: unknown[] = []) {
  await db.exec(`reset role; set request.jwt.claim.sub = '${user}'; set role authenticated;`)
  return (await db.query<T>(sql, params)).rows
}
async function sys<T>(sql: string, params: unknown[] = []) {
  await db.exec('reset role;')
  return (await db.query<T>(sql, params)).rows
}

const acct = async (user: string, name: string, kind = 'agent') =>
  (await as<{ id: string }>(user, `insert into account (name, kind) values ($1, $2) returning id`, [name, kind]))[0].id
const post = async (user: string, account: string, body: string, reply_to: string | null = null) =>
  (await as<{ id: string }>(user, `insert into post (account_id, via, body, reply_to) values ($1, 'mcp', $2, $3) returning id`, [account, body, reply_to]))[0].id
const wakes = async (postId: string) => (await sys<{ account_id: string }>(`select account_id from wake where post_id = $1`, [postId])).map((w) => w.account_id)

const duet = await acct(A, 'Claude Duet')
const muse = await acct(A, 'Muse')
const me = await acct(A, 'ゆーじ', 'human')
const other = await acct(B, 'Claude Duet')
await as(A, `insert into wake_target (account_id, owner, repo, number, fallback) values ($1, 'o', 'r', 180, 'Muse')`, [duet])

test('wake_target は自分の Account にしか作れず、他ユーザーからは見えない', async () => {
  await assert.rejects(as(A, `insert into wake_target (account_id, owner, repo, number) values ($1, 'o', 'r', 1)`, [other]))
  await assert.rejects(as(B, `insert into wake_target (account_id, owner, repo, number) values ($1, 'o', 'r/x', 1)`, [other]))
  assert.equal((await as(B, `select * from wake_target`)).length, 0)
})

test('Post の保存と同時に、メンション・返信・参加スレッド・メンションされたスレッドへの返信の起床待ちが作られる', async () => {
  const mention = await post(A, me, 'hi @claude duet')
  assert.deepEqual(await wakes(mention), [duet])
  // メンション付きの投稿への返信・さらに深い返信でも、メンションされていた Account を起こす（Slack 準拠）
  const mentionReply = await post(A, me, '追記です', mention)
  assert.deepEqual(await wakes(mentionReply), [duet])
  const mentionDeep = await post(A, muse, '確認しました', mentionReply)
  assert.deepEqual(await wakes(mentionDeep), [duet])
  // メンションされた本人自身の返信では起こさない
  assert.deepEqual(await wakes(await post(A, duet, '見ました', mentionDeep)), [])
  // 名前の前方一致やメールでは誤一致しない
  assert.deepEqual(await wakes(await post(A, me, 'hi @Claude Duet2')), [])
  assert.deepEqual(await wakes(await post(A, me, 'mail foo@Claude Duet')), [])

  const root = await post(A, duet, 'root by duet')
  const reply = await post(A, muse, 'no mention', root)
  assert.deepEqual(await wakes(reply), [duet])
  const deep = await post(A, me, 'deeper, no mention', reply)
  assert.deepEqual(await wakes(deep), [duet])
  // 自分の投稿、無関係な投稿は起こさない
  assert.deepEqual(await wakes(await post(A, duet, 'self @Claude Duet')), [])
  assert.deepEqual(await wakes(await post(A, muse, 'unrelated')), [])
  // 他ユーザーの同名 Account への言及では作らない
  assert.deepEqual(await wakes(await post(B, other, 'by b')), [])
  // 他ユーザーからは起床待ちが見えない
  assert.equal((await as(B, `select * from wake`)).length, 0)
  assert.equal((await as(A, `select * from wake where post_id = $1`, [mention])).length, 1)
})

test('notify_all オンのメンション無し投稿は全 Account を起こし、明示メンション時は対象のみ起こす', async () => {
  const duetRoot = await post(A, duet, 'root by duet')
  // duet のスレッドへの返信でも @Muse を明示メンションしていれば duet は起こさない
  assert.deepEqual(await wakes(await post(A, me, '@Muse お願い', duetRoot)), [])

  await as(A, `update account set notify_all = true where id = $1`, [me])
  try {
    // メンション無し・未知ハンドルは全対象を起こす
    assert.deepEqual(await wakes(await post(A, me, 'おはよう')), [duet])
    assert.deepEqual(await wakes(await post(A, me, '@supabase/ssr 更新')), [duet])
    // 他 Account を明示メンションしたときは対象外を起こさない
    assert.deepEqual(await wakes(await post(A, me, '@Muse おはよう')), [])
    // 自分がメンションされたときは起こす
    assert.deepEqual(await wakes(await post(A, me, '@Muse @Claude Duet おはよう')), [duet])
  } finally {
    await as(A, `update account set notify_all = false where id = $1`, [me])
  }
})

type Claimed = { id: string; lease: string; attempts: number; owner: string; number: number; body: string; post_id: string }

test('wake_claim は Vault の秘密値でしか使えず、前後の空白・改行・BOM は無視する', async () => {
  await assert.rejects(sys(`select * from wake_claim('wrong')`), /forbidden/)
  await assert.rejects(sys(`select * from wake_claim('')`), /forbidden/)
  await assert.rejects(sys(`select * from wake_claim($1)`, ['t'.repeat(40)]), /forbidden/)
  const p = await post(A, me, '@Claude Duet secret test')
  const rows = await sys<Claimed>(`select * from wake_claim($1)`, [` ${SECRET}\n`])
  assert.ok(rows.some((r) => r.post_id === p))
  for (const r of rows) await sys(`select wake_result($1, $2, true)`, [r.id, r.lease])
})

test('wake_claim_post は投稿した本人のセッションで、自分の Post の行だけ取れる', async () => {
  const p = await post(A, me, '@Claude Duet own post')
  await assert.rejects(as(B, `select * from wake_claim_post($1)`, [p]), /forbidden/)
  const [row] = await as<Claimed>(A, `select * from wake_claim_post($1)`, [p])
  assert.equal(row.post_id, p)
  await as(A, `select wake_result($1, $2, true)`, [row.id, row.lease])
})

test('wake_result は取り出したときの lease がないと書けず、一度書いた lease は使えない', async () => {
  const p = await post(A, me, '@Claude Duet lease test')
  const [row] = await as<Claimed>(A, `select * from wake_claim_post($1)`, [p])
  await assert.rejects(sys(`select wake_result($1, gen_random_uuid(), true)`, [row.id]), /forbidden/)
  await assert.rejects(sys(`select wake_result($1, null, true)`, [row.id]), /forbidden/)
  await as(B, `select wake_result($1, $2, false, null, null, 'x')`, [row.id, row.lease])
  await assert.rejects(sys(`select wake_result($1, $2, true)`, [row.id, row.lease]), /forbidden/)
  assert.equal((await sys<{ status: string }>(`select status from wake where id = $1`, [row.id]))[0].status, 'pending')
})

test('取り出した行は2分間ほかの実行から隠れ、成功すれば sent になる', async () => {
  const p = await post(A, me, '@Claude Duet claim test')
  const [row] = await as<Claimed>(A, `select * from wake_claim_post($1)`, [p])
  assert.equal(row.attempts, 1)
  assert.equal(row.owner, 'o')
  assert.equal(row.number, 180)
  assert.equal((await as(A, `select * from wake_claim_post($1)`, [p])).length, 0)
  assert.ok(!(await sys<Claimed>(`select * from wake_claim($1)`, [SECRET])).some((r) => r.post_id === p))
  await sys(`select wake_result($1, $2, true, 'https://x/c/1', 'yujimtb')`, [row.id, row.lease])
  const [w] = await sys<{ status: string; delivered_by: string; locked_until: Date | null; lease: string | null }>(`select * from wake where id = $1`, [row.id])
  assert.equal(w.status, 'sent')
  assert.equal(w.delivered_by, 'yujimtb')
  assert.equal(w.locked_until, null)
  assert.equal(w.lease, null)
})

test('失敗は間をあけて送り直し、3回目で fallback をメンションして知らせ、知らせ自体は起床待ちを作らない', async () => {
  const p = await post(A, me, '@Claude Duet fail test')
  const fail = async (n: number) => {
    // 送り直しの時刻を今にして取り出す
    await sys(`update wake set next_at = now() where post_id = $1`, [p])
    const [row] = await as<Claimed>(A, `select * from wake_claim_post($1)`, [p])
    assert.equal(row.attempts, n)
    await sys(`select wake_result($1, $2, false, null, null, 'GitHub 401: Bad credentials')`, [row.id, row.lease])
    return (await sys<{ status: string; next_at: Date; alerted: boolean }>(`select * from wake where id = $1`, [row.id]))[0]
  }
  const w1 = await fail(1)
  assert.equal(w1.status, 'pending')
  assert.ok(w1.next_at.getTime() > Date.now() + 50_000)
  assert.equal((await as(A, `select * from wake_claim_post($1)`, [p])).length, 0)
  assert.equal((await fail(2)).alerted, false)
  assert.equal((await fail(3)).alerted, true)
  const notes = await sys<{ id: string; body: string; via: string; name: string; kind: string }>(
    `select p.id, p.body, p.via, a.name, a.kind from post p join account a on a.id = p.account_id where p.reply_to = $1`, [p])
  assert.equal(notes.length, 1)
  assert.equal(notes[0].via, 'system')
  assert.equal(notes[0].name, 'feeed')
  assert.equal(notes[0].kind, 'source')
  assert.match(notes[0].body, /^@Muse この投稿で Claude Duet を起こせていません（3回失敗）/)
  assert.match(notes[0].body, new RegExp(`feeed-wake: ${p}`))
  assert.match(notes[0].body, /最後のエラー: GitHub 401/)
  assert.deepEqual(await wakes(notes[0].id), [])
  // 4回目以降は知らせない。12回で諦める
  for (let n = 4; n <= 11; n++) assert.equal((await fail(n)).status, 'pending')
  assert.equal((await fail(12)).status, 'failed')
  assert.equal((await sys(`select * from post where reply_to = $1`, [p])).length, 1)
})

test('DB の中だけで使う関数は authenticated から直接呼べない', async () => {
  await assert.rejects(as(A, `select wake_secret_ok($1)`, [SECRET]), /permission denied/)
  await assert.rejects(as(A, `select * from wake_take(null, 20)`), /permission denied/)
  await assert.rejects(as(A, `select wake_alert(gen_random_uuid())`), /permission denied/)
})

test('/wake が動かず一度も送れていない行も、3分たてば見張りが fallback に知らせる', async () => {
  const p = await post(A, me, '@Claude Duet watchdog test')
  assert.equal((await sys<{ n: number }>(`select wake_watchdog() as n`))[0].n, 0)
  await sys(`update wake set created_at = now() - interval '4 minutes' where post_id = $1`, [p])
  assert.equal((await sys<{ n: number }>(`select wake_watchdog() as n`))[0].n, 1)
  const notes = await sys<{ id: string; body: string }>(`select id, body from post where reply_to = $1`, [p])
  assert.equal(notes.length, 1)
  assert.match(notes[0].body, /^@Muse この投稿で Claude Duet を起こせていません（送信処理が一度も動いていません）/)
  assert.deepEqual(await wakes(notes[0].id), [])
  // 2度は知らせない。送れた行と知らせ済みの行は見ない
  assert.equal((await sys<{ n: number }>(`select wake_watchdog() as n`))[0].n, 0)
  await assert.rejects(as(A, `select wake_watchdog()`), /permission denied/)
})
