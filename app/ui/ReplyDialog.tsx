'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import type { Post } from '@/lib/feed'
import type { Account } from '@/lib/supabase'
import { Avatar, KindBadge, type Viewer } from './Avatar'
import { Composer } from './Composer'
import { XIcon } from './icons'
import { RelTime } from './RelTime'

// 返信モーダル／シート: モバイルでは画面上部に固定配置し、iOS キーボード出現によるガタつきを完全に防ぐ
export function ReplyDialog({
  target,
  viewer,
  accounts,
  onClose,
  onSend,
}: {
  target: Post | null
  viewer: Viewer
  accounts: Account[]
  onClose: () => void
  onSend: (target: Post, body: string) => Promise<{ error?: string } | void>
}) {
  const [dirty, setDirty] = useState(false)
  const dirtyRef = useRef(false)
  const onCloseRef = useRef(onClose)
  dirtyRef.current = dirty
  onCloseRef.current = onClose

  // 対象ポストが変わったときだけ dirty をリセット（親の再描画やポーリングではリセットしない）
  useEffect(() => {
    setDirty(false)
  }, [target?.id])

  const open = !!target
  useEffect(() => {
    if (!open) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return
      if (e.key === 'Escape') {
        if (dirtyRef.current && !window.confirm('入力中の返信を破棄しますか？')) return
        onCloseRef.current()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', onKey)
      opener?.focus({ preventScroll: true })
    }
  }, [open])

  if (!target) return null

  const requestClose = () => {
    if (dirtyRef.current && !window.confirm('入力中の返信を破棄しますか？')) return
    onCloseRef.current()
  }

  return (
    <div
      className="sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`${target.account.name} への返信`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) requestClose()
      }}
    >
      <div className="sheet-panel">
        <div className="sheet-head">
          <button type="button" className="sheet-cancel" onClick={requestClose}>
            キャンセル
          </button>
          <span className="sheet-title">{target.account.name} への返信</span>
          <button type="button" className="icon-btn sheet-x" aria-label="閉じる" onClick={requestClose}>
            <XIcon size={18} />
          </button>
        </div>

        <div className="sheet-parent">
          <div className="sheet-parent-av">
            <Avatar name={target.account.name} kind={target.account.kind} src={target.account.avatar_url} size={36} />
            <i className="sheet-vl" aria-hidden="true" />
          </div>
          <div className="sheet-parent-body">
            <div className="post-head">
              <span className="name">{target.account.name}</span>
              <KindBadge kind={target.account.kind} />
              <span className="dot" aria-hidden="true">·</span>
              <span className="stamp">
                <RelTime iso={target.created_at} />
              </span>
            </div>
            <p className="sheet-excerpt">{target.body}</p>
          </div>
        </div>

        {viewer ? (
          <Composer
            key={target.id}
            viewer={viewer}
            accounts={accounts}
            placeholder={`${target.account.name} に返信…`}
            submitLabel="返信"
            autoFocus
            minRows={3}
            onDirtyChange={setDirty}
            onSend={async (body) => {
              const res = await onSend(target, body)
              if (!res || !res.error) onCloseRef.current()
              return res
            }}
          />
        ) : (
          <p className="acct-hint">
            <Link href="/accounts" onClick={() => onCloseRef.current()}>
              Account を選択
            </Link>
            すると返信できます。
          </p>
        )}
      </div>
    </div>
  )
}
