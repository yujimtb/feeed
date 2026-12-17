import { Fragment, type ReactNode } from 'react'
import type { Post } from '@/lib/feed'
import { layoutThreadGroups } from '@/lib/ui-logic'
import { PostRow } from './PostRow'

// 祖先チェーン → フォーカス投稿 → コンポーザー → 返信グループ
// 1本道の会話は縦線で繋ぎ、分岐した箇所だけインデント＋返信先ラベルで親子関係を明示する
export function Thread({
  posts,
  focusId,
  base,
  composer,
  fresh,
  mentionNames,
  replyTargetId,
  renderReply,
  onReply,
}: {
  posts: Post[]
  focusId: string
  base: string
  composer: ReactNode
  fresh?: Set<string>
  mentionNames?: readonly string[]
  replyTargetId?: string | null
  renderReply?: (post: Post, meta: { indent?: number; line?: 'above' | 'both' }) => ReactNode
  onReply?: (post: Post) => void
}) {
  const byId = new Map(posts.map((p) => [p.id, p]))
  const focus = byId.get(focusId)
  if (!focus) return null

  const replies = new Map<string, number>()
  for (const p of posts) {
    if (p.reply_to) replies.set(p.reply_to, (replies.get(p.reply_to) ?? 0) + 1)
  }

  const ancestors: Post[] = []
  for (let cur = focus; cur.reply_to && byId.has(cur.reply_to); ) {
    cur = byId.get(cur.reply_to)!
    ancestors.unshift(cur)
  }

  const groups = layoutThreadGroups(posts, focusId)

  let i = 0
  return (
    <div className="thread">
      {ancestors.map((p, j) => {
        const replyingToP = replyTargetId === p.id
        return (
          <Fragment key={p.id}>
            <PostRow
              post={p}
              base={base}
              parent={p.reply_to ? byId.get(p.reply_to) : null}
              replyCount={replies.get(p.id) ?? 0}
              index={i++}
              line={j === 0 ? 'below' : 'both'}
              hideReplyTo={j > 0}
              replying={replyingToP}
              mentionNames={mentionNames}
              onReply={onReply}
            />
            {replyingToP && renderReply?.(p, { line: 'both' })}
          </Fragment>
        )
      })}
      <PostRow
        post={focus}
        focused
        base={base}
        replyCount={replies.get(focus.id) ?? 0}
        index={i++}
        line={ancestors.length ? 'above' : undefined}
        mentionNames={mentionNames}
        onReply={onReply}
      />
      <div className="thread-composer">{composer}</div>
      {groups.length === 0 ? (
        <div className="thread-empty">まだ返信はありません</div>
      ) : (
        groups.map((g) => (
          <div className="reply-group" key={g[0].post.id}>
            {g.map(({ post: p, indent, line, hideReplyTo }) => {
              const replyingToP = replyTargetId === p.id
              const connectsDown = line === 'below' || line === 'both'
              const rowLine = replyingToP ? (line === 'above' || line === 'both' ? 'both' : 'below') : line
              return (
                <Fragment key={p.id}>
                  <PostRow
                    post={p}
                    base={base}
                    parent={p.reply_to ? byId.get(p.reply_to) : null}
                    replyCount={replies.get(p.id) ?? 0}
                    index={i++}
                    line={rowLine}
                    indent={indent}
                    fresh={fresh?.has(p.id)}
                    hideReplyTo={hideReplyTo}
                    replying={replyingToP}
                    mentionNames={mentionNames}
                    onReply={onReply}
                  />
                  {replyingToP && renderReply?.(p, { indent, line: connectsDown ? 'both' : 'above' })}
                </Fragment>
              )
            })}
          </div>
        ))
      )}
    </div>
  )
}
