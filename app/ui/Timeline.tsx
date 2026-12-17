'use client'

import Link from 'next/link'
import { Fragment, useState, type ReactNode } from 'react'
import type { Post } from '@/lib/feed'
import { groupTimelinePosts } from '@/lib/ui-logic'
import { Inbox } from './icons'
import { PostRow } from './PostRow'

// grouped: グループは「スレッド内の最新 created_at」降順。
// 子孫すべてから最新2件を表示し、「他N件の返信を表示」はその場で展開／折りたたみできる
export function Timeline({
  posts,
  base,
  fresh,
  mentionNames,
  replyTargetId,
  renderReply,
  onReply,
  onAuthorClick,
  emptyMessage = 'まだポストがありません。最初のポストを投稿してみましょう。',
}: {
  posts: Post[]
  base: string
  fresh?: Set<string>
  mentionNames?: readonly string[]
  replyTargetId?: string | null
  renderReply?: (post: Post, meta: { line?: 'above' | 'both' }) => ReactNode
  onReply?: (post: Post) => void
  onAuthorClick?: (name: string) => void
  emptyMessage?: string
}) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  const byId = new Map(posts.map((p) => [p.id, p]))
  const replies = new Map<string, number>()
  for (const p of posts) {
    if (p.reply_to) replies.set(p.reply_to, (replies.get(p.reply_to) ?? 0) + 1)
  }

  const groups = groupTimelinePosts(posts)

  const toggleGroup = (rootId: string) => {
    setExpanded((cur) => {
      const next = new Set(cur)
      if (next.has(rootId)) next.delete(rootId)
      else next.add(rootId)
      return next
    })
  }

  if (groups.length === 0) {
    return (
      <div className="empty-state">
        <Inbox size={32} />
        <p>{emptyMessage}</p>
      </div>
    )
  }

  let i = 0
  return (
    <div className="timeline grouped">
      {groups.map(({ root: r, shown, allReplies, total, hiddenCount }) => {
        const hasMore = hiddenCount > 0
        const isExpanded = hasMore && expanded.has(r.id)
        const visibleReplies = isExpanded ? allReplies : shown
        const replyingToRoot = replyTargetId === r.id
        return (
          <div className="tgroup" key={r.id}>
            <PostRow
              post={r}
              base={base}
              parent={r.reply_to ? byId.get(r.reply_to) : null}
              replyCount={total}
              index={i++}
              line={visibleReplies.length || replyingToRoot ? 'below' : undefined}
              fresh={fresh?.has(r.id)}
              replying={replyingToRoot}
              mentionNames={mentionNames}
              onReply={onReply}
              onAuthorClick={onAuthorClick}
            />
            {replyingToRoot &&
              renderReply?.(r, { line: visibleReplies.length || hasMore ? 'both' : 'above' })}
            {visibleReplies.map((k, j) => {
              const prevId = j === 0 ? r.id : visibleReplies[j - 1].id
              const direct = k.reply_to === prevId
              const replyingToK = replyTargetId === k.id
              const hasNext = j < visibleReplies.length - 1 || hasMore
              return (
                <Fragment key={k.id}>
                  <PostRow
                    post={k}
                    base={base}
                    parent={k.reply_to ? byId.get(k.reply_to) : null}
                    replyCount={replies.get(k.id) ?? 0}
                    index={i++}
                    line={hasNext || replyingToK ? 'both' : 'above'}
                    fresh={fresh?.has(k.id)}
                    hideReplyTo={direct}
                    replying={replyingToK}
                    mentionNames={mentionNames}
                    onReply={onReply}
                    onAuthorClick={onAuthorClick}
                  />
                  {replyingToK && renderReply?.(k, { line: hasNext ? 'both' : 'above' })}
                </Fragment>
              )
            })}
            {hasMore && (
              <div className="show-all-row">
                <button
                  type="button"
                  className="show-all-btn"
                  aria-expanded={isExpanded}
                  onClick={() => toggleGroup(r.id)}
                >
                  {isExpanded ? '返信を折りたたむ' : `他${hiddenCount}件の返信を表示（全${total}件）`}
                </button>
                {isExpanded && (
                  <Link className="show-all-link" href={`${base}/p/${r.id}`}>
                    スレッドで開く
                  </Link>
                )}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
