'use client'

import { Fragment, useMemo, useState, type ReactNode } from 'react'
import { buildInlineTokenRe, splitTrailingPunct } from '@/lib/ui-logic'

// インラインテキスト内のコードスパン・URL・@メンションを装飾する
function renderInline(text: string, tokenRe: RegExp): ReactNode[] {
  tokenRe.lastIndex = 0
  const out: ReactNode[] = []
  let last = 0
  let key = 0

  for (const m of text.matchAll(tokenRe)) {
    const idx = m.index ?? 0
    if (idx > last) out.push(text.slice(last, idx))
    const tok = m[0]

    if (tok.startsWith('`') && tok.endsWith('`') && tok.length >= 2) {
      out.push(
        <code key={key++} className="inline-code">
          {tok.slice(1, -1)}
        </code>,
      )
    } else if (/^https?:\/\//i.test(tok)) {
      const [url, tail] = splitTrailingPunct(tok)
      if (url.length > 8) {
        const display = url.replace(/^https?:\/\//i, '')
        out.push(
          <Fragment key={key++}>
            <a
              className="body-link"
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
            >
              {display.length > 56 ? `${display.slice(0, 55)}…` : display}
            </a>
            {tail}
          </Fragment>,
        )
      } else {
        out.push(tok)
      }
    } else if (tok.startsWith('@')) {
      out.push(
        <span key={key++} className="mention">
          {tok}
        </span>,
      )
    } else {
      out.push(tok)
    }
    last = idx + tok.length
  }

  if (last < text.length) out.push(text.slice(last))
  return out
}

// フェンスコードブロックと通常テキストに分割してレンダリングする
function renderBody(text: string, tokenRe: RegExp): ReactNode[] {
  const fenceRe = /```([a-zA-Z0-9_+-]*)\n?([\s\S]*?)```/g
  const out: ReactNode[] = []
  let last = 0
  let key = 0

  for (const m of text.matchAll(fenceRe)) {
    const idx = m.index ?? 0
    if (idx > last) {
      const before = text.slice(last, idx)
      if (before) out.push(<Fragment key={key++}>{renderInline(before, tokenRe)}</Fragment>)
    }
    const lang = m[1]?.trim()
    const code = m[2].replace(/\n$/, '')
    out.push(
      <pre key={key++} className="code-block" onClick={(e) => e.stopPropagation()}>
        {lang && <span className="code-lang">{lang}</span>}
        <code>{code}</code>
      </pre>,
    )
    last = idx + m[0].length
  }

  if (last < text.length) {
    out.push(<Fragment key={key++}>{renderInline(text.slice(last), tokenRe)}</Fragment>)
  }
  return out
}

const COLLAPSE_CHARS = 420
const COLLAPSE_LINES = 10

export function PostBody({
  body,
  collapsible,
  autoExpand,
  mentionNames,
}: {
  body: string
  collapsible?: boolean
  autoExpand?: boolean
  mentionNames?: readonly string[]
}) {
  const isLong =
    collapsible && (body.length > COLLAPSE_CHARS || body.split('\n').length > COLLAPSE_LINES)
  const [expanded, setExpanded] = useState(!!autoExpand)
  const [prevAutoExpand, setPrevAutoExpand] = useState(!!autoExpand)
  if (!!autoExpand !== prevAutoExpand) {
    setPrevAutoExpand(!!autoExpand)
    if (autoExpand) setExpanded(true)
  }

  const tokenRe = useMemo(() => buildInlineTokenRe(mentionNames), [mentionNames])

  return (
    <>
      <div className={`post-body${isLong && !expanded ? ' clamped' : ''}`}>{renderBody(body, tokenRe)}</div>
      {isLong && (
        <button
          type="button"
          className="expand-btn"
          onClick={(e) => {
            e.stopPropagation()
            setExpanded((v) => !v)
          }}
        >
          {expanded ? '折りたたむ' : '続きを読む'}
        </button>
      )}
    </>
  )
}
