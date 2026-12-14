import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clean, comment, deliver, FAIL_FIRST, findWake, wakeBody, type WakeRow } from '../lib/github.ts'

const t = { owner: 'o', repo: 'r', number: 180 }
type Call = { url: string; init: RequestInit }

// GitHub API のスタブ。GET はコメント一覧、POST は作成したコメントを返す
function github(existing: { body: string; html_url: string; user: { login: string } }[] = [], status = 201) {
  const calls: Call[] = []
  const f = (async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init })
    if (!init.method || init.method === 'GET') return Response.json(existing)
    if (status >= 400) return new Response('Bad credentials', { status })
    return Response.json({ html_url: 'https://github.com/o/r/pull/180#issuecomment-1', user: { login: 'yujimtb' } }, { status })
  }) as typeof fetch
  return { f, calls }
}

const row = (over: Partial<WakeRow> = {}): WakeRow =>
  ({ ...t, id: 'w1', post_id: 'p1', post_created_at: '2026-12-14T10:00:00Z', attempts: 1, body: 'hi', ...over })

test('comment は Issue コメント API に起床コメントを POST し、URL と作者を返す。失敗は例外にする', async () => {
  const { f, calls } = github()
  assert.deepEqual(await comment(t, wakeBody('p1'), 'tok', f), { url: 'https://github.com/o/r/pull/180#issuecomment-1', by: 'yujimtb' })
  assert.equal(calls[0].url, 'https://api.github.com/repos/o/r/issues/180/comments')
  assert.equal((calls[0].init.headers as Record<string, string>).authorization, 'Bearer tok')
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), { body: 'feeed-wake: p1' })
  await assert.rejects(comment(t, 'x', 'tok', github([], 401).f), /GitHub 401/)
})

test('findWake は since 以降のコメントから、誰が付けたものでもその Post の起床コメントを探す', async () => {
  const { f, calls } = github([
    { body: 'feeed-wake: p2', html_url: 'u2', user: { login: 'a' } },
    { body: 'feeed-wake:  p1\n', html_url: 'u1', user: { login: 'muse-bot' } },
  ])
  assert.deepEqual(await findWake(t, 'p1', '2026-12-14T09:50:00.000Z', 'tok', f), { url: 'u1', by: 'muse-bot' })
  assert.match(calls[0].url, /\?since=2026-12-14T09%3A50%3A00.000Z&per_page=100&page=1$/)
  assert.equal(await findWake(t, 'p3', 'x', 'tok', f), null)
})

test('deliver は check のとき既存の起床コメントがあれば送らずに届いた扱いにする', async () => {
  const { f, calls } = github([{ body: 'feeed-wake: p1', html_url: 'u1', user: { login: 'muse-bot' } }])
  assert.deepEqual(await deliver(row({ attempts: 2 }), 'tok', { check: true }, f), { ok: true, url: 'u1', by: 'muse-bot' })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].init.method, undefined)
})

test('deliver は check しないときは探さずに送り、失敗は例外でなく結果で返す', async () => {
  const sent = github()
  assert.equal((await deliver(row(), 'tok', { check: false }, sent.f)).ok, true)
  assert.deepEqual(sent.calls.map((c) => c.init.method), ['POST'])
  assert.deepEqual(await deliver(row(), 'tok', { check: false }, github([], 401).f), { ok: false, error: 'GitHub 401: Bad credentials' })
})

test('deliver は試験用の目印がある Post の1回目だけわざと失敗する', async () => {
  const { f, calls } = github()
  assert.deepEqual(await deliver(row({ body: `x ${FAIL_FIRST}` }), 'tok', { check: false }, f), { ok: false, error: 'test: forced first failure' })
  assert.equal(calls.length, 0)
  assert.equal((await deliver(row({ body: `x ${FAIL_FIRST}`, attempts: 2 }), 'tok', { check: true }, f)).ok, true)
})

test('clean は環境変数に混ざった BOM と前後の空白を取り除く', () => {
  assert.equal(clean('﻿ghp_abc\n'), 'ghp_abc')
  assert.equal(clean(undefined), '')
})
