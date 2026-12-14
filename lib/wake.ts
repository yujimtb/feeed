import { after } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { clean, deliver, type WakeRow } from './github'
import { SUPABASE_KEY, SUPABASE_URL, type DB } from './supabase'

// GitHub の Issue / PR コメントで起きるエージェント（Claude Code の PR 購読など）を、自分宛ての Post が届いたときに起こす。
// 起床待ちの行は Post の保存と同じトランザクションで DB のトリガーが作る（supabase/migrations/20261214000000_wake.sql）。
// ここでは行を取り出して GitHub にコメントし、結果を書き戻すだけ。投稿直後に1回、以降は pg_cron が1分おきに /wake を叩く。
//
// 秘密値は Vault の feeed_wake_secret の1か所だけに置く。/wake は受け取った値を DB の wake_claim にそのまま渡し、DB が比べる。
// 投稿直後の1回は投稿した本人のセッションで wake_claim_post を呼ぶので秘密値はいらない。
// 結果の書き戻しは、取り出したときに DB が渡した行ごとの lease で確かめる。
//
// GITHUB_WAKE_TOKEN: コメントを書く GitHub トークン。コメントの作者はこのトークンの持ち主になる
// 貼り付けで混ざる BOM や空白は捨てる（ヘッダーに BOM が入ると fetch が ByteString 変換で落ちる）
const TOKEN = clean(process.env.GITHUB_WAKE_TOKEN)

export const wakeEnabled = () => !!TOKEN

export const bearer = (header: string | null) => clean(header?.match(/^Bearer (.+)$/i)?.[1])

type Claimed = WakeRow & { lease: string }

async function send(sb: DB, rows: Claimed[], first: boolean) {
  const results = await Promise.all(rows.map(async (row) => {
    // 投稿直後の1回目はまだ誰も送っていないので探さない。それ以外は先に PR を確かめて二重に起こさない
    const out = await deliver(row, TOKEN, { check: !first || row.attempts > 1 })
    if (!out.ok) console.error('wake failed', row.post_id, row.attempts, out.error)
    const { error } = await sb.rpc('wake_result', {
      p_id: row.id, p_lease: row.lease, p_ok: out.ok,
      p_comment_url: out.ok ? out.url : null, p_by: out.ok ? out.by : null, p_error: out.ok ? null : out.error,
    })
    if (error) console.error('wake_result failed', row.id, error.message)
    return out.ok
  }))
  return { claimed: rows.length, sent: results.filter(Boolean).length, failed: results.filter((x) => !x).length }
}

// pg_cron からの送り直し。権限は秘密値で DB が確かめるので、匿名のクライアントで呼ぶ
export async function runWakes(secret: string) {
  const sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data, error } = await sb.rpc('wake_claim', { p_secret: secret })
  if (error) throw new Error(`wake_claim: ${error.message}`)
  return send(sb, (data ?? []) as Claimed[], false)
}

// 新しい Post の起床待ちを、投稿の応答の後にすぐ1回送る。投稿したセッションのまま自分の Post の行だけ取る。
// 失敗しても投稿は成功のままで、残りは /wake が送り直す
export function wakeAfterPost(sb: DB, postId: string) {
  if (!wakeEnabled()) return
  after(async () => {
    const { data, error } = await sb.rpc('wake_claim_post', { p_post: postId })
    if (error) return console.error('wake_claim_post failed', postId, error.message)
    await send(sb, (data ?? []) as Claimed[], true)
  })
}
