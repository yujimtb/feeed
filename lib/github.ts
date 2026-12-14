// GitHub の Issue / PR コメントによる起床通知の部品。next や Supabase に依存しないのでテストから直接読める

const TIMEOUT_MS = 10_000
const API = 'https://api.github.com'

// 環境変数の前後の空白と BOM（U+FEFF）を取り除く
export const clean = (v: string | undefined) => (v ?? '').replace(/﻿/g, '').trim()

export type Issue = { owner: string; repo: string; number: number }
export type Delivered = { url: string; by: string }

export const wakeBody = (postId: string) => `feeed-wake: ${postId}`

// 本番で「1回目が失敗して送り直される」ことを確かめるための目印。本文に含む Post は1回目をわざと失敗させる
export const FAIL_FIRST = '[wake-test:fail-first]'

const headers = (token: string) => ({
  authorization: `Bearer ${token}`,
  accept: 'application/vnd.github+json',
  'x-github-api-version': '2022-11-28',
})

async function ok(res: Response) {
  if (!res.ok) throw new Error(`GitHub ${res.status}: ${(await res.text()).slice(0, 200)}`)
  return res.json()
}

export async function comment(t: Issue, body: string, token: string, f: typeof fetch = fetch): Promise<Delivered> {
  const res = await f(`${API}/repos/${t.owner}/${t.repo}/issues/${t.number}/comments`, {
    method: 'POST',
    headers: { ...headers(token), 'content-type': 'application/json' },
    body: JSON.stringify({ body }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  const c = await ok(res)
  return { url: c.html_url, by: c.user?.login ?? '' }
}

// since 以降に更新されたコメントから、この Post の起床コメントを探す（誰が付けたものでもよい）
export async function findWake(t: Issue, postId: string, since: string, token: string, f: typeof fetch = fetch): Promise<Delivered | null> {
  const mark = new RegExp(`feeed-wake:\\s*${postId}\\b`, 'i')
  for (let page = 1; page <= 5; page++) {
    const q = new URLSearchParams({ since, per_page: '100', page: String(page) })
    const res = await f(`${API}/repos/${t.owner}/${t.repo}/issues/${t.number}/comments?${q}`, {
      headers: headers(token),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    const list = (await ok(res)) as { body?: string; html_url: string; user?: { login: string } }[]
    const hit = list.find((c) => mark.test(c.body ?? ''))
    if (hit) return { url: hit.html_url, by: hit.user?.login ?? '' }
    if (list.length < 100) return null
  }
  return null
}

export type WakeRow = Issue & { id: string; post_id: string; post_created_at: string; attempts: number; body: string }
export type Outcome = ({ ok: true } & Delivered) | { ok: false; error: string }

// 起床待ちの1行を届ける。check なら先に同じ起床コメントを探し、あれば送らずに届いた扱いにする（二重に起こさない）
export async function deliver(row: WakeRow, token: string, opts: { check: boolean }, f: typeof fetch = fetch): Promise<Outcome> {
  try {
    if (opts.check) {
      const since = new Date(Date.parse(row.post_created_at) - 10 * 60_000).toISOString()
      const found = await findWake(row, row.post_id, since, token, f)
      if (found) return { ok: true, ...found }
    }
    if (row.attempts === 1 && row.body.includes(FAIL_FIRST)) throw new Error('test: forced first failure')
    return { ok: true, ...(await comment(row, wakeBody(row.post_id), token, f)) }
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
}
