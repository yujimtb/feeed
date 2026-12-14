// GitHub の Issue / PR コメントによる起床通知の部品。next や Supabase に依存しないのでテストから直接読める

const TIMEOUT_MS = 10_000

// 環境変数の前後の空白と BOM（U+FEFF）を取り除く
export const clean = (v: string | undefined) => (v ?? '').replace(/\uFEFF/g, '').trim()

export type WakeTarget = { account: string; owner: string; repo: string; number: number }

export function parseTargets(spec: string): WakeTarget[] {
  return spec.split(';').flatMap((entry) => {
    const m = entry.trim().match(/^(.+?)\s*=\s*([\w.-]+)\/([\w.-]+)#(\d+)$/)
    if (!m) {
      if (entry.trim()) console.error('wake: ignoring malformed GITHUB_WAKE_TARGETS entry', entry.trim())
      return []
    }
    return [{ account: m[1], owner: m[2], repo: m[3], number: Number(m[4]) }]
  })
}

export const wakeBody = (postId: string) => `feeed-wake: ${postId}`

export async function comment(t: WakeTarget, body: string, token: string, f: typeof fetch = fetch) {
  const res = await f(`https://api.github.com/repos/${t.owner}/${t.repo}/issues/${t.number}/comments`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ body }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!res.ok) throw new Error(`GitHub ${res.status}: ${(await res.text()).slice(0, 200)}`)
}
