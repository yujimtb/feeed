'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState, type CSSProperties, type MouseEvent } from 'react'
import type { Post } from '@/lib/feed'
import { Avatar, KindBadge } from './Avatar'
import { Check, Copy, Reply } from './icons'
import { PostBody } from './PostBody'
import { AbsTime, RelTime } from './RelTime'

export function PostRow({
  post,
  base,
  parent,
  replyCount = 0,
  index = 0,
  focused,
  line,
  fresh,
  hideReplyTo,
  indent = 0,
  replying,
  mentionNames,
  onReply,
  onAuthorClick,
}: {
  post: Post
  base: string
  parent?: Post | null
  replyCount?: number
  index?: number
  focused?: boolean
  line?: 'above' | 'below' | 'both'
  fresh?: boolean
  hideReplyTo?: boolean
  indent?: number
  replying?: boolean
  mentionNames?: readonly string[]
  onReply?: (post: Post) => void
  onAuthorClick?: (name: string) => void
}) {
  const router = useRouter()
  const [copied, setCopied] = useState(false)
  const href = `${base}/p/${post.id}`
  const isOptimistic = post.id.startsWith('optimistic-')
  const style = { '--i': index } as CSSProperties
  const indentCls = indent > 0 ? ` indent-${Math.min(indent, 2)}` : ''
  const cls = `post${focused ? ' focused' : ''}${fresh ? ' fresh' : ''}${!focused && !isOptimistic ? ' clickable' : ''}${indentCls}`

  const lines = (
    <>
      {(line === 'above' || line === 'both') && <i className="vl up" aria-hidden="true" />}
      {(line === 'below' || line === 'both') && <i className="vl down" aria-hidden="true" />}
    </>
  )

  const handleCardClick = (e: MouseEvent<HTMLElement>) => {
    if (focused || isOptimistic) return
    if (e.defaultPrevented || e.button !== 0 || e.shiftKey || e.altKey) return
    const sel = window.getSelection()?.toString()
    if (sel && sel.length > 0) return
    const el = e.target as Element | null
    if (el?.closest('a, button, input, textarea, summary, details, pre, code')) return
    if (e.metaKey || e.ctrlKey) {
      window.open(href, '_blank', 'noopener')
      return
    }
    router.push(href)
  }

  const handleAuxClick = (e: MouseEvent<HTMLElement>) => {
    if (focused || isOptimistic || e.button !== 1) return
    const el = e.target as Element | null
    if (el?.closest('a, button, input, textarea, summary, details, pre, code')) return
    window.open(href, '_blank', 'noopener')
  }

  const handleCopy = async (e: MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation()
    try {
      await navigator.clipboard.writeText(post.body)
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    } catch {
      // clipboard API 非対応環境向けフォールバック
      const ta = document.createElement('textarea')
      ta.value = post.body
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      try {
        document.execCommand('copy')
        setCopied(true)
        setTimeout(() => setCopied(false), 1600)
      } finally {
        ta.remove()
      }
    }
  }

  const acts = (
    <div className="post-acts">
      {isOptimistic ? (
        <button type="button" className="act" disabled aria-label="送信中">
          <span className="ic">
            <Reply size={focused ? 18 : 17} />
          </span>
        </button>
      ) : onReply ? (
        <button
          type="button"
          className={`act${replying ? ' active' : ''}`}
          aria-label={replying ? '返信を閉じる' : '返信'}
          aria-expanded={replying || undefined}
          onClick={(e) => {
            e.stopPropagation()
            onReply(post)
          }}
        >
          <span className="ic">
            <Reply size={focused ? 18 : 17} />
          </span>
          {replyCount > 0 && <span>{replyCount}</span>}
        </button>
      ) : (
        <Link
          className="act"
          href={focused ? '/accounts' : href}
          aria-label={focused ? 'Accountを選択して返信' : '返信'}
          onClick={(e) => e.stopPropagation()}
        >
          <span className="ic">
            <Reply size={focused ? 18 : 17} />
          </span>
          {replyCount > 0 && <span>{replyCount}</span>}
        </Link>
      )}
      <button
        type="button"
        className={`act${copied ? ' copied' : ''}`}
        aria-label="本文をコピー"
        title="本文をコピー"
        onClick={handleCopy}
      >
        <span className="ic">
          {copied ? <Check size={focused ? 17 : 16} /> : <Copy size={focused ? 17 : 16} />}
        </span>
        {copied && <span className="act-label">コピー済み</span>}
      </button>
    </div>
  )

  if (focused) {
    return (
      <article className={cls} style={style}>
        {lines}
        <div className="f-head">
          <Avatar name={post.account.name} kind={post.account.kind} src={post.account.avatar_url} />
          <span className="f-id">
            <span className="name">{post.account.name}</span>
            <KindBadge kind={post.account.kind} />
          </span>
        </div>
        <PostBody body={post.body} mentionNames={mentionNames} />
        <div className="focus-meta">
          <AbsTime iso={post.created_at} /> · via {post.via}
        </div>
        {acts}
      </article>
    )
  }

  return (
    <article className={cls} style={style} onClick={handleCardClick} onAuxClick={handleAuxClick}>
      {lines}
      <div className="post-avatar">
        <Avatar name={post.account.name} kind={post.account.kind} src={post.account.avatar_url} />
      </div>
      <div className="post-main">
        {post.reply_to && !hideReplyTo && (
          <div className="reply-to">
            {parent ? (
              <>
                返信先:{' '}
                <Link href={`${base}/p/${parent.id}`} onClick={(e) => e.stopPropagation()}>
                  {parent.account.name}
                </Link>
              </>
            ) : (
              <Link href={`${base}/p/${post.reply_to}`} onClick={(e) => e.stopPropagation()}>
                返信先のポスト
              </Link>
            )}
          </div>
        )}
        <div className="post-head">
          {onAuthorClick ? (
            <button
              type="button"
              className="name name-btn"
              onClick={(e) => {
                e.stopPropagation()
                onAuthorClick(post.account.name)
              }}
              title={`${post.account.name} で絞り込み`}
            >
              {post.account.name}
            </button>
          ) : (
            <span className="name">{post.account.name}</span>
          )}
          <KindBadge kind={post.account.kind} />
          <span className="dot" aria-hidden="true">
            ·
          </span>
          {isOptimistic ? (
            <span className="stamp">送信中…</span>
          ) : (
            <Link className="stamp" href={href} onClick={(e) => e.stopPropagation()}>
              <RelTime iso={post.created_at} />
            </Link>
          )}
        </div>
        <PostBody body={post.body} collapsible autoExpand={replying} mentionNames={mentionNames} />
        {acts}
      </div>
    </article>
  )
}
