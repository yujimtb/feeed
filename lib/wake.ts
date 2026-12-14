import { after } from 'next/server'
import { addressedTo, getPost } from './feed'
import { clean, comment, parseTargets, wakeBody } from './github'
import type { DB } from './supabase'

// GitHub の Issue / PR コメントで起きるエージェント（Claude Code の PR 購読など）を、
// 自分宛ての Post が届いたときに起こす。feeed は通知を保存せず、コメント本文に Post の id だけを書く。
//
// GITHUB_WAKE_TARGETS: Account 名と宛先の組を ; で区切る。例: `Claude Duet=owner/repo#180`
// GITHUB_WAKE_TOKEN:   コメントを書く GitHub トークン。コメントの作者はこのトークンの持ち主になる
// 貼り付けで混ざる BOM や空白は捨てる（ヘッダーに BOM が入ると fetch が ByteString 変換で落ちる）
const TARGETS = clean(process.env.GITHUB_WAKE_TARGETS)
const TOKEN = clean(process.env.GITHUB_WAKE_TOKEN) || undefined

// 新しい Post が宛てた Account の GitHub 宛先へ起床コメントを付ける。投稿の応答は待たせず、失敗しても投稿は成功のまま
export function wakeAfterPost(sb: DB, postId: string) {
  const targets = parseTargets(TARGETS)
  if (!TOKEN || !targets.length) return
  after(async () => {
    try {
      const post = await getPost(sb, postId)
      if (!post) return
      for (const t of targets) {
        // RLS によりこのユーザーの Account しか見つからない
        const { data: account } = await sb.from('account').select('id, name').eq('name', t.account).limit(1).maybeSingle()
        if (!account) continue
        if (!(await addressedTo(sb, account, [post], { threads: true })).length) continue
        await comment(t, wakeBody(post.id), TOKEN).catch((e) => console.error('wake failed', t.account, e.message))
      }
    } catch (e) {
      console.error('wake failed', (e as Error).message)
    }
  })
}
