'use client'

import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import type { Account } from '@/lib/supabase'
import { findMention, type MentionMatch } from '@/lib/ui-logic'
import { Avatar, KindBadge, type Viewer } from './Avatar'
import { AtSign } from './icons'

const MAX = 10_000
const RING_C = 2 * Math.PI * 10

export function Composer({
  viewer,
  accounts = [],
  placeholder = 'いまどうしてる？',
  submitLabel = 'ポスト',
  onSend,
  autoFocus,
  minRows = 2,
  onDirtyChange,
}: {
  viewer: NonNullable<Viewer>
  accounts?: Account[]
  placeholder?: string
  submitLabel?: string
  onSend: (body: string) => Promise<{ error?: string } | void>
  autoFocus?: boolean
  minRows?: number
  onDirtyChange?: (dirty: boolean) => void
}) {
  const [body, setBody] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [mention, setMention] = useState<MentionMatch | null>(null)
  const [activeIdx, setActiveIdx] = useState(0)
  const ta = useRef<HTMLTextAreaElement>(null)
  const composingRef = useRef(false)
  const listboxId = useId()

  const remaining = MAX - body.length
  const over = remaining < 0
  const canSend = !sending && body.trim().length > 0 && !over

  useEffect(() => {
    onDirtyChange?.(body.trim().length > 0)
  }, [body, onDirtyChange])

  useEffect(() => {
    if (autoFocus) {
      const id = requestAnimationFrame(() => ta.current?.focus({ preventScroll: true }))
      return () => cancelAnimationFrame(id)
    }
  }, [autoFocus])

  // textarea の高さを内容に追従させる（上限固定で iOS キーボード開閉時の dvh ガタつきを防ぐ）
  useEffect(() => {
    const el = ta.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`
  }, [body])

  const suggestions = useMemo(() => {
    if (!mention || !accounts.length) return []
    const q = mention.query.toLowerCase()
    return accounts
      .filter((a) => !q || a.name.toLowerCase().includes(q))
      .sort((a, b) => {
        const aSelf = a.name === viewer.name ? 1 : 0
        const bSelf = b.name === viewer.name ? 1 : 0
        if (aSelf !== bSelf) return aSelf - bSelf
        const aPre = a.name.toLowerCase().startsWith(q) ? 0 : 1
        const bPre = b.name.toLowerCase().startsWith(q) ? 0 : 1
        return aPre - bPre
      })
      .slice(0, 6)
  }, [mention, accounts, viewer.name])

  const safeIdx = suggestions.length > 0 ? Math.min(activeIdx, suggestions.length - 1) : 0

  useEffect(() => {
    setActiveIdx(0)
  }, [mention?.query, suggestions.length])

  const accountNames = useMemo(() => accounts.map((a) => a.name), [accounts])

  const updateMentionFromCaret = (val: string, caret: number | null) => {
    if (composingRef.current || caret === null) {
      if (caret === null) setMention(null)
      return
    }
    setMention(findMention(val, caret, accountNames))
  }

  const insertMention = (name: string) => {
    const el = ta.current
    if (!mention) return
    const next = `${body.slice(0, mention.start)}@${name} ${body.slice(mention.end)}`
    const nextCaret = mention.start + name.length + 2
    setBody(next)
    setMention(null)
    setError(null)
    requestAnimationFrame(() => {
      if (!el) return
      el.focus()
      el.setSelectionRange(nextCaret, nextCaret)
    })
  }

  const insertAtTrigger = () => {
    const el = ta.current
    const start = el?.selectionStart ?? body.length
    const end = el?.selectionEnd ?? body.length
    const needsSpace = start > 0 && /[\p{L}\p{N}._%+-]$/u.test(body.slice(0, start))
    const insert = needsSpace ? ' @' : '@'
    const next = `${body.slice(0, start)}${insert}${body.slice(end)}`
    const nextCaret = start + insert.length
    setBody(next)
    setError(null)
    requestAnimationFrame(() => {
      if (!el) return
      el.focus()
      el.setSelectionRange(nextCaret, nextCaret)
      setMention(findMention(next, nextCaret, accountNames))
    })
  }

  const submit = async (e?: FormEvent<HTMLFormElement>) => {
    e?.preventDefault()
    if (!canSend) return
    setSending(true)
    setError(null)
    setMention(null)
    const draft = body
    try {
      const res = await onSend(draft)
      if (res && res.error) {
        setError(res.error)
      } else {
        setBody('')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '送信に失敗しました。もう一度お試しください')
    } finally {
      setSending(false)
    }
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // IME 変換中は候補移動・確定・キャンセルを一切邪魔しない
    if (composingRef.current || e.nativeEvent.isComposing || e.keyCode === 229) return

    if (suggestions.length > 0 && mention) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setActiveIdx((i) => (i + 1) % suggestions.length)
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setActiveIdx((i) => (i - 1 + suggestions.length) % suggestions.length)
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        const picked = suggestions[safeIdx]
        if (picked) insertMention(picked.name)
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        e.nativeEvent.stopImmediatePropagation()
        setMention(null)
        return
      }
    }
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault()
      void submit()
    }
  }

  const menuOpen = suggestions.length > 0 && !!mention

  return (
    <form
      className={`composer${body ? ' has-body' : ''}`}
      onSubmit={submit}
      onClick={(e) => {
        if ((e.target as Element).closest('button, a, .mention-menu')) return
        ta.current?.focus()
      }}
    >
      <Avatar name={viewer.name} kind={viewer.kind} src={viewer.avatar_url} />
      <div className="c-main">
        <div className="c-input-wrap">
          <textarea
            ref={ta}
            name="body"
            rows={minRows}
            required
            maxLength={MAX}
            disabled={sending}
            autoFocus={autoFocus}
            placeholder={placeholder}
            value={body}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={menuOpen}
            aria-controls={menuOpen ? listboxId : undefined}
            aria-activedescendant={menuOpen && suggestions[safeIdx] ? `${listboxId}-${suggestions[safeIdx].id}` : undefined}
            onCompositionStart={() => {
              composingRef.current = true
            }}
            onCompositionEnd={(e) => {
              composingRef.current = false
              updateMentionFromCaret(e.currentTarget.value, e.currentTarget.selectionStart)
            }}
            onChange={(e) => {
              setBody(e.target.value)
              if (error) setError(null)
              updateMentionFromCaret(e.target.value, e.target.selectionStart)
            }}
            onClick={(e) => updateMentionFromCaret(e.currentTarget.value, e.currentTarget.selectionStart)}
            onKeyUp={(e) => {
              if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
                updateMentionFromCaret(e.currentTarget.value, e.currentTarget.selectionStart)
              }
            }}
            onKeyDown={onKeyDown}
            onBlur={() => setTimeout(() => setMention(null), 150)}
            aria-label={placeholder}
          />
          {menuOpen && (
            <div id={listboxId} className="mention-menu" role="listbox" aria-label="メンション候補">
              {suggestions.map((a, idx) => (
                <button
                  key={a.id}
                  id={`${listboxId}-${a.id}`}
                  type="button"
                  role="option"
                  aria-selected={idx === safeIdx}
                  className={`mention-item${idx === safeIdx ? ' active' : ''}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => insertMention(a.name)}
                >
                  <Avatar name={a.name} kind={a.kind} src={a.avatar_url} size={24} />
                  <span className="mention-name">{a.name}</span>
                  <KindBadge kind={a.kind} />
                </button>
              ))}
            </div>
          )}
        </div>
        {error && (
          <p className="c-error" role="alert">
            {error}
          </p>
        )}
        <div className="c-tools">
          {accounts.length > 0 && (
            <button
              type="button"
              className="c-tool-btn"
              onClick={insertAtTrigger}
              disabled={sending}
              aria-label="メンションを挿入"
              title="メンション (@) を挿入"
            >
              <AtSign size={17} />
            </button>
          )}
          <span className="c-as">{viewer.name}</span>
          <span className="c-spacer" />
          {body.length > 0 && (
            <svg className={`ring${over ? ' over' : ''}`} width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
              <circle className="track" cx="12" cy="12" r="10" fill="none" strokeWidth="2.5" />
              <circle
                className="prog"
                cx="12"
                cy="12"
                r="10"
                fill="none"
                strokeWidth="2.5"
                strokeDasharray={RING_C}
                strokeDashoffset={RING_C * (1 - Math.min(1, body.length / MAX))}
                transform="rotate(-90 12 12)"
              />
            </svg>
          )}
          {remaining < 1000 && <span className={`ring-num${over ? ' over' : ''}`}>{remaining}</span>}
          <button className="btn btn-sm" type="submit" disabled={!canSend}>
            {sending ? '送信中…' : submitLabel}
          </button>
        </div>
      </div>
    </form>
  )
}
