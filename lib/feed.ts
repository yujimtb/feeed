import type { DB } from './supabase'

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

// account 宛ての Post: 本文で @名前 とメンションされたものと、account の Post への返信。自分の投稿は除く
// threads: true なら、account が起点を書いたか返信したことのあるスレッドへの投稿も含める
// shortcut: @Muse は @Museum にも一致する。紛らわしい名前の Account ができたら名前の境界を判定する
export async function addressedTo(sb: DB, account: { id: string; name: string }, posts: Post[], opts: { threads?: boolean } = {}) {
  const mention = `@${account.name}`.toLowerCase()
  const parents = [...new Set(posts.flatMap((p) => p.reply_to ?? []))]
  let mine = new Set<string>()
  if (parents.length) {
    const { data, error } = await sb.from('post').select('id').eq('account_id', account.id).in('id', parents)
    if (error) throw new Error(error.message)
    mine = new Set(data.map((r) => r.id as string))
  }
  let joined = new Set<string>()
  const roots = opts.threads ? [...new Set(posts.flatMap((p) => p.root_id ?? []))] : []
  if (roots.length) {
    const list = roots.join(',')
    const { data, error } = await sb.from('post').select('id, root_id').eq('account_id', account.id)
      .or(`id.in.(${list}),root_id.in.(${list})`)
    if (error) throw new Error(error.message)
    joined = new Set(data.map((r) => (r.root_id ?? r.id) as string))
  }
  return posts.filter((p) => p.account.name !== account.name
    && (p.body.toLowerCase().includes(mention)
      || (p.reply_to !== null && mine.has(p.reply_to))
      || (p.root_id !== null && joined.has(p.root_id))))
}
