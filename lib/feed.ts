import type { DB } from './supabase'
import { hasMention } from './ui-logic.ts'

export type Post = {
  id: string
  body: string
  via: 'web' | 'mcp' | 'system'
  reply_to: string | null
  root_id: string | null
  created_at: string
  account: { name: string; kind: 'human' | 'agent' | 'source'; avatar_url: string | null }
}

export const LIMIT = 100
const COLS = 'id, body, via, reply_to, root_id, created_at, account(name, kind, avatar_url)'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const isUuid = (s: unknown): s is string => typeof s === 'string' && UUID.test(s)

// since あり: 古い順に LIMIT 件（最後の created_at を次の since にすれば取りこぼさない）
// before あり: その時刻より古い投稿を新しい順に LIMIT 件（ページネーション用）
// since なし: 新しい順に LIMIT 件
// thread: そのスレッド（root とその返信すべて）に絞る
export async function readFeed(sb: DB, opts: { since?: string; before?: string; thread?: string } = {}) {
  let q = sb.from('post').select(COLS).order('created_at', { ascending: !!opts.since }).limit(LIMIT)
  if (opts.since) q = q.gt('created_at', opts.since)
  if (opts.before) q = q.lt('created_at', opts.before)
  if (opts.thread) {
    if (!isUuid(opts.thread)) throw new Error('thread must be a uuid')
    q = q.or(`id.eq.${opts.thread},root_id.eq.${opts.thread}`)
  }
  const { data, error } = await q
  if (error) throw new Error(error.message)
  return data as unknown as Post[]
}

export async function getPost(sb: DB, id: string) {
  if (!isUuid(id)) return null
  const { data } = await sb.from('post').select(COLS).eq('id', id).maybeSingle()
  return data as unknown as Post | null
}

// account_id と via は呼び出し側（サーバー）が決める。クライアント入力から受け取らないこと
export async function createPost(sb: DB, p: { account_id: string; via: 'web' | 'mcp'; body: string; reply_to?: string }) {
  const body = p.body.trim()
  if (!body) throw new Error('body is empty')
  const { data, error } = await sb.from('post')
    .insert({ account_id: p.account_id, via: p.via, body, reply_to: p.reply_to ?? null })
    .select('id').single()
  if (error) throw new Error(error.message)
  return data.id as string
}

// account 宛ての Post: 本文で @名前 とメンションされたもの、account の Post への返信、
// および同一スレッド内の先行投稿で @名前 とメンションされていたスレッドへの返信（Slack 準拠）。自分の投稿は除く
// threads: true なら、account が起点を書いたか返信したことのあるスレッドへの投稿も含める
export async function addressedTo(sb: DB, account: { id: string; name: string }, posts: Post[], opts: { threads?: boolean } = {}) {
  const others = posts.filter((p) => p.account.name !== account.name)
  if (!others.length) return []

  const needCheck = others.filter((p) => !hasMention(p.body, account.name) && (p.reply_to !== null || p.root_id !== null))
  const roots = [...new Set(needCheck.flatMap((p) => p.root_id ?? []))]
  const orphanParents = [...new Set(needCheck.filter((p) => !p.root_id && p.reply_to).map((p) => p.reply_to!))]
  const idList = [...new Set([...roots, ...orphanParents])]

  const mine = new Set<string>()
  const joined = new Set<string>()
  const mentionedParents = new Set<string>()
  const earliestMentionAt = new Map<string, string>()

  if (idList.length) {
    const filter = roots.length
      ? `id.in.(${idList.join(',')}),root_id.in.(${roots.join(',')})`
      : `id.in.(${idList.join(',')})`
    const { data, error } = await sb
      .from('post')
      .select('id, root_id, account_id, body, created_at')
      .or(filter)
    if (error) throw new Error(error.message)
    for (const r of (data ?? []) as { id: string; root_id?: string | null; account_id?: string; body?: string; created_at?: string }[]) {
      const root = r.root_id ?? r.id
      if (r.account_id === account.id) {
        mine.add(r.id)
        joined.add(root)
      }
      if (r.body && hasMention(r.body, account.name)) {
        mentionedParents.add(r.id)
        const at = r.created_at ?? ''
        const prev = earliestMentionAt.get(root)
        if (prev === undefined || at < prev) earliestMentionAt.set(root, at)
      }
    }
  }

  return others.filter((p) => {
    if (hasMention(p.body, account.name)) return true
    if (p.reply_to !== null && (mine.has(p.reply_to) || mentionedParents.has(p.reply_to))) return true
    if (p.root_id !== null) {
      if (opts.threads && joined.has(p.root_id)) return true
      const mentionedAt = earliestMentionAt.get(p.root_id)
      if (mentionedAt !== undefined && (!p.created_at || !mentionedAt || mentionedAt <= p.created_at)) return true
    }
    return false
  })
}
