'use client'

import { useEffect, useRef } from 'react'
import type { Post } from '@/lib/feed'
import type { Account } from '@/lib/supabase'
import type { Viewer } from './Avatar'
import { Composer } from './Composer'
import { XIcon } from './icons'

// 対象ポストの直下にインライン表示する返信コンポーザー（長文を読みながらそのまま返信できる）
export function InlineReply({
  target,
  viewer,
  accounts,
  indent = 0,
  line,
  onDirtyChange,
  onCancel,
  onSend,
}: {
  target: Post
  viewer: NonNullable<Viewer>
  accounts: Account[]
  indent?: number
  line?: 'above' | 'both'
  onDirtyChange?: (dirty: boolean) => void
  onCancel: () => void
  onSend: (body: string) => Promise<{ error?: string } | void>
}) {
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    wrapRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [target.id])

  const indentCls = indent > 0 ? ` indent-${Math.min(indent, 2)}` : ''

  return (
    <div
      ref={wrapRef}
      className={`inline-reply${indentCls}`}
      role="region"
      aria-label={`${target.account.name} への返信`}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return
        if (e.key === 'Escape') {
          e.preventDefault()
          onCancel()
        }
      }}
    >
      {line && <i className={`vl ${line === 'both' ? 'full' : 'up'}`} aria-hidden="true" />}
      <div className="inline-reply-head">
        <span className="inline-reply-to">{target.account.name} に返信</span>
        <button
          type="button"
          className="icon-btn inline-reply-close"
          aria-label="返信を閉じる"
          onClick={onCancel}
        >
          <XIcon size={16} />
        </button>
      </div>
      <Composer
        key={target.id}
        viewer={viewer}
        accounts={accounts}
        placeholder={`${target.account.name} に返信…`}
        submitLabel="返信"
        autoFocus
        minRows={2}
        onDirtyChange={onDirtyChange}
        onSend={onSend}
      />
    </div>
  )
}
