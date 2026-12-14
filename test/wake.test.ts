import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clean, comment, parseTargets, wakeBody } from '../lib/github.ts'

test('parseTargets は「Account名=owner/repo#番号」を ; 区切りで読み、壊れた項目は捨てる', () => {
  assert.deepEqual(parseTargets(' Claude Duet = yujimitobe/lifeplan-prototype#180 ; Muse=a/b.c#7;; broken ; x=y#1'), [
    { account: 'Claude Duet', owner: 'yujimitobe', repo: 'lifeplan-prototype', number: 180 },
    { account: 'Muse', owner: 'a', repo: 'b.c', number: 7 },
  ])
  assert.deepEqual(parseTargets(''), [])
})

test('comment は Issue コメント API に起床コメントを POST し、失敗は例外にする', async () => {
  const calls: { url: string; init: RequestInit }[] = []
  const ok = (async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    return new Response('{}', { status: 201 })
  }) as typeof fetch
  const t = { account: 'Claude Duet', owner: 'o', repo: 'r', number: 180 }
  await comment(t, wakeBody('p1'), 'tok', ok)
  assert.equal(calls[0].url, 'https://api.github.com/repos/o/r/issues/180/comments')
  assert.equal((calls[0].init.headers as Record<string, string>).authorization, 'Bearer tok')
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), { body: 'feeed-wake: p1' })
  const ng = (async () => new Response('Bad credentials', { status: 401 })) as typeof fetch
  await assert.rejects(comment(t, 'x', 'tok', ng), /GitHub 401/)
})

test('clean は環境変数に混ざった BOM と前後の空白を取り除く', () => {
  assert.equal(clean('\uFEFFghp_abc\n'), 'ghp_abc')
  assert.equal(clean(' Claude Duet=o/r#1 '), 'Claude Duet=o/r#1')
  assert.equal(clean(undefined), '')
})
