import { timingSafeEqual } from 'node:crypto'
import { after } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { clean, deliver, type WakeRow } from './github'
import { SUPABASE_KEY, SUPABASE_URL } from './supabase'

// GitHub の Issue / PR コメントで起きるエージェント（Claude Code の PR 購読など）を、自分宛ての Post が届いたときに起こす。
// 起床待ちの行は Post の保存と同じトランザクションで DB のトリガーが作る（supabase/migrations/20261214000000_wake.sql）。
// ここでは行を取り出して GitHub にコメントし、結果を書き戻すだけ。投稿直後に1回、以降は pg_cron が1分おきに /wake を叩く。
//
// WAKE_SECRET:       /wake と DB の関数を呼ぶための秘密値。Vault の feeed_wake_secret と同じ値（32文字以上）
// GITHUB_WAKE_TOKEN: コメントを書く GitHub トークン。コメントの作者はこのトークンの持ち主になる
// 貼り付けで混ざる BOM や空白は捨てる（ヘッダーに BOM が入ると fetch が ByteString 変換で落ちる）
const SECRET = clean(process.env.WAKE_SECRET)
const TOKEN = clean(process.env.GITHUB_WAKE_TOKEN)

export const wakeEnabled = () => SECRET.length >= 32 && !!TOKEN

export function isWakeSecret(header: string | null) {
  const given = Buffer.from(header?.match(/^Bearer (.+)$/i)?.[1] ?? '')
  const want = Buffer.from(SECRET)
  return wakeEnabled() && given.length === want.length && timingSafeEqual(given, want)
}

// 権限は秘密値で確かめるので、匿名のクライアントで DB の関数を呼ぶ
const db = () => createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })

export async function runWakes(opts: { postId?: string } = {}) {
  const sb = db()
  const { data, error } = await sb.rpc('wake_claim', { p_secret: SECRET, p_post: opts.postId ?? null })
  if (error) throw new Error(`wake_claim: ${error.message}`)
  const rows = (data ?? []) as WakeRow[]
  const results = await Promise.all(rows.map(async (row) => {
    // 投稿直後の1回目はまだ誰も送っていないので探さない。それ以外は先に PR を確かめて二重に起こさない
    const out = await deliver(row, TOKEN, { check: !opts.postId || row.attempts > 1 })
    if (!out.ok) console.error('wake failed', row.post_id, row.attempts, out.error)
    const { error } = await sb.rpc('wake_result', {
      p_secret: SECRET, p_id: row.id, p_ok: out.ok,
      p_comment_url: out.ok ? out.url : null, p_by: out.ok ? out.by : null, p_error: out.ok ? null : out.error,
    })
    if (error) console.error('wake_result failed', row.id, error.message)
    return out.ok
  }))
  return { claimed: rows.length, sent: results.filter(Boolean).length, failed: results.filter((x) => !x).length }
}

// 新しい Post の起床待ちを、投稿の応答の後にすぐ1回送る。失敗しても投稿は成功のままで、残りは /wake が送り直す
export function wakeAfterPost(postId: string) {
  if (!wakeEnabled()) return
  after(() => runWakes({ postId }).catch((e) => console.error('wake failed', (e as Error).message)))
}
