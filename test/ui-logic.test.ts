import assert from 'node:assert/strict'
import test from 'node:test'
import type { Post } from '../lib/feed.ts'
import {
  buildInlineTokenRe,
  findMention,
  groupTimelinePosts,
  hasMention,
  layoutThreadGroups,
  splitTrailingPunct,
} from '../lib/ui-logic.ts'

const mkPost = (id: string, created_at: string, reply_to: string | null = null, root_id: string | null = null): Post => ({
  id,
  body: id,
  via: 'web',
  reply_to,
  root_id,
  created_at,
  account: { name: `user-${id}`, kind: 'human', avatar_url: null },
})

test('splitTrailingPunct は句読点や不均衡な閉じ括弧だけを外し、均衡な括弧はURLに残す', () => {
  assert.deepEqual(splitTrailingPunct('https://example.com/a。'), ['https://example.com/a', '。'])
  assert.deepEqual(splitTrailingPunct('https://en.wikipedia.org/wiki/Foo_(bar))'), [
    'https://en.wikipedia.org/wiki/Foo_(bar)',
    ')',
  ])
  assert.deepEqual(splitTrailingPunct('https://example.com/?a[0]=1]'), ['https://example.com/?a[0]=1', ']'])
  assert.deepEqual(splitTrailingPunct('https://example.com/path),'), ['https://example.com/path', '),'])
})

test('findMention はカーソル直前の @ 入力だけ検出し、メールアドレス中は無視する', () => {
  assert.deepEqual(findMention('@Mu', 3), { start: 0, end: 3, query: 'Mu' })
  assert.deepEqual(findMention('こんにちは @', 7), { start: 6, end: 7, query: '' })
  assert.deepEqual(findMention('了解！@Muse', 8), { start: 3, end: 8, query: 'Muse' })
  const long50 = 'a'.repeat(50)
  assert.deepEqual(findMention(`@${long50}`, 51), { start: 0, end: 51, query: long50 })
  assert.equal(findMention('foo@example.com', 15), null)
  assert.equal(findMention('@Muse さん', 8), null)
  // スペースを含む既知アカウント名は入力途中も候補維持し、確定後のスペースでは閉じる
  const names = ['Muse', 'Claude Duet']
  assert.deepEqual(findMention('@Claude D', 9, names), { start: 0, end: 9, query: 'Claude D' })
  assert.deepEqual(findMention('@Muse @Claude ', 14, names), { start: 6, end: 14, query: 'Claude ' })
  assert.equal(findMention('@Claude Duet ', 13, names), null)
  assert.equal(findMention('@ ', 2, names), null)
  assert.equal(findMention('@Muse さん', 8, names), null)
})

test('hasMention と buildInlineTokenRe はスペース入りメンションを全文装飾し、別名やメールを誤一致しない', () => {
  const names = ['Muse', 'Claude', 'Claude Duet', 'ゆーじ サブ']
  const tokens = (text: string) => [...text.matchAll(buildInlineTokenRe(names))].map((m) => m[0])

  assert.deepEqual(tokens('@Muse @Claude Duet'), ['@Muse', '@Claude Duet'])
  assert.deepEqual(tokens('確認お願い @claude duetさん'), ['@claude duet'])
  assert.deepEqual(tokens('お願い@ゆーじ サブ！'), ['@ゆーじ サブ'])
  assert.deepEqual(tokens('@ClaudeCode と `@Claude Duet` と foo@Claude Duet'), ['@ClaudeCode', '`@Claude Duet`'])

  assert.equal(hasMention('hi @Claude Duet', 'Claude Duet'), true)
  assert.equal(hasMention('hi @claude duetさん', 'Claude Duet'), true)
  assert.equal(hasMention('hi @Museum', 'Muse'), false)
  assert.equal(hasMention('foo@muse.com', 'Muse'), false)
})

test('groupTimelinePosts は直接返信1件＋孫返信1件（計2件）でも孫返信を隠さず表示する', () => {
  const r = mkPost('r', '2026-01-01T00:00:00Z')
  const c1 = mkPost('c1', '2026-01-01T00:01:00Z', 'r', 'r')
  const c2 = mkPost('c2', '2026-01-01T00:02:00Z', 'c1', 'r')

  const [g] = groupTimelinePosts([r, c1, c2])
  assert.deepEqual(g.shown.map((p) => p.id), ['c1', 'c2'])
  assert.equal(g.total, 2)
  assert.equal(g.hiddenCount, 0)
})

test('groupTimelinePosts は返信が3件以上なら最新2件（孫含む）を表示し、残件数を返す', () => {
  const r = mkPost('r', '2026-01-01T00:00:00Z')
  const c1 = mkPost('c1', '2026-01-01T00:01:00Z', 'r', 'r')
  const c2 = mkPost('c2', '2026-01-01T00:02:00Z', 'c1', 'r')
  const c3 = mkPost('c3', '2026-01-01T00:03:00Z', 'c2', 'r')

  const [g] = groupTimelinePosts([r, c1, c2, c3])
  assert.deepEqual(g.shown.map((p) => p.id), ['c2', 'c3'])
  assert.deepEqual(g.allReplies.map((p) => p.id), ['c1', 'c2', 'c3'])
  assert.equal(g.total, 3)
  assert.equal(g.hiddenCount, 1)
})

test('layoutThreadGroups は1本道を縦線で繋ぎ、分岐した兄弟にはインデントと返信先表示を付ける', () => {
  const f = mkPost('f', '2026-01-01T00:00:00Z')
  const a = mkPost('a', '2026-01-01T00:01:00Z', 'f', 'f')
  const b1 = mkPost('b1', '2026-01-01T00:02:00Z', 'a', 'f')
  const b2 = mkPost('b2', '2026-01-01T00:03:00Z', 'a', 'f')

  const [group] = layoutThreadGroups([f, a, b1, b2], 'f')
  assert.deepEqual(
    group.map((n) => ({ id: n.post.id, indent: n.indent, line: n.line, hideReplyTo: n.hideReplyTo })),
    [
      { id: 'a', indent: 0, line: undefined, hideReplyTo: true },
      { id: 'b1', indent: 1, line: undefined, hideReplyTo: true },
      { id: 'b2', indent: 1, line: undefined, hideReplyTo: false },
    ],
  )
})
