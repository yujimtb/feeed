'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { startTransition, useCallback, useEffect, useMemo, useOptimistic, useRef, useState } from 'react'
import type { Post } from '@/lib/feed'
import type { Account } from '@/lib/supabase'
import { pollThread, post } from '../actions'
import { Composer } from '../ui/Composer'
import { Reply } from '../ui/icons'
import { InlineReply } from '../ui/InlineReply'
import { NewPostsPill } from '../ui/NewPostsPill'
import { Shell } from '../ui/Shell'
import { Thread } from '../ui/Thread'

const dedupeById = (ps: Post[]) => {
  const seen = new Set<string>()
  return ps.filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true)))
}

export function ThreadView({
  posts,
  focusId,
  viewer,
  accounts,
}: {
  posts: Post[]
  focusId: string
  viewer: Account | null
  accounts: Account[]
}) {
  const router = useRouter()
  const [extra, setExtra] = useState<Post[]>([])
  const [fresh, setFresh] = useState<Set<string>>(new Set())
  const [newReplyNotice, setNewReplyNotice] = useState(0)
  const [replyTargetId, setReplyTargetId] = useState<string | null>(null)
  const replyDirtyRef = useRef(false)
  const focusComposerRef = useRef<HTMLDivElement>(null)
  const bottomRef = useRef<HTMLDivElement>(null)
  const mentionNames = useMemo(() => accounts.map((a) => a.name), [accounts])

  const merged = useMemo(() => dedupeById([...posts, ...extra]), [posts, extra])
  const [optimistic, addOptimistic] = useOptimistic<Post[], Post>(merged, (cur, p) => [...cur, p])
  const focus = merged.find((p) => p.id === focusId) ?? posts.find((p) => p.id === focusId)
  const rootId = focus?.root_id ?? focusId
  const ancestorIds = useMemo(() => {
    const byId = new Map(merged.map((p) => [p.id, p]))
    const set = new Set<string>()
    let cur = byId.get(focusId)
    while (cur?.reply_to && byId.has(cur.reply_to)) {
      set.add(cur.reply_to)
      cur = byId.get(cur.reply_to)
    }
    return set
  }, [merged, focusId])
  const closeReply = useCallback(() => {
    if (replyDirtyRef.current && !window.confirm('入力中の返信を破棄しますか？')) return
    replyDirtyRef.current = false
    setReplyTargetId(null)
  }, [])
  const focusMainComposer = useCallback(() => {
    const wrap = focusComposerRef.current
    if (!wrap) return
    wrap.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    wrap.querySelector('textarea')?.focus({ preventScroll: true })
  }, [])
  const handleReply = useCallback(
    (target: Post) => {
      if (target.id === focusId) {
        focusMainComposer()
        return
      }
      if (replyTargetId === target.id) {
        closeReply()
        return
      }
      if (replyTargetId && replyDirtyRef.current && !window.confirm('入力中の返信を破棄しますか？')) return
      replyDirtyRef.current = false
      setReplyTargetId(target.id)
    },
    [focusId, focusMainComposer, replyTargetId, closeReply],
  )
  const onReplyDirtyChange = useCallback((dirty: boolean) => {
    replyDirtyRef.current = dirty
  }, [])

  useEffect(() => {
    const ids = new Set(posts.map((p) => p.id))
    setExtra((cur) => {
      const kept = cur.filter((p) => !ids.has(p.id))
      return kept.length === cur.length ? cur : kept
    })
  }, [posts])

  // スレッド内を12秒ごと + タブ復帰時に自動ポーリングし、新着返信をライブ反映する
  const pollRef = useRef<{ since: string; known: Set<string> }>({ since: '', known: new Set() })
  pollRef.current = {
    since: merged.reduce((m, p) => (p.created_at > m ? p.created_at : m), ''),
    known: new Set(merged.map((p) => p.id)),
  }

  useEffect(() => {
    let stopped = false
    let inFlight = false
    const poll = async () => {
      if (inFlight) return
      inFlight = true
      try {
        const { since, known } = pollRef.current
        const next = await pollThread(rootId, since || undefined)
        if (stopped || !next.length) return
        const added = next.filter((p) => !known.has(p.id))
        if (!added.length) return
        setExtra((cur) => dedupeById([...cur, ...added]))
        setFresh((cur) => new Set([...cur, ...added.map((p) => p.id)]))
        setNewReplyNotice((n) => n + added.length)
      } catch {
        // 一時的なエラーは無視して次回再試行
      } finally {
        inFlight = false
      }
    }
    const t = setInterval(poll, 12_000)
    const onVis = () => {
      if (document.visibilityState === 'visible') void poll()
    }
    document.addEventListener('visibilitychange', onVis)
    return () => {
      stopped = true
      clearInterval(t)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [rootId])

  const sendReply = useCallback(
    async (target: Post, body: string) => {
      if (!viewer) return { error: 'Account を選択してから返信してください' }
      const fd = new FormData()
      fd.set('body', body)
      fd.set('reply_to', target.id)
      const tempId = `optimistic-${crypto.randomUUID()}`
      const p: Post = {
        id: tempId,
        body,
        via: 'web',
        reply_to: target.id,
        root_id: target.root_id ?? target.id,
        created_at: new Date().toISOString(),
        account: viewer,
      }
      let result: { id?: string; error?: string } = {}
      await new Promise<void>((resolve) => {
        startTransition(async () => {
          addOptimistic(p)
          setFresh((cur) => new Set([...cur, tempId]))
          try {
            result = await post(fd)
            if (result.id) {
              const realId = result.id
              setFresh((cur) => new Set([...cur, realId]))
              // 祖先ポストへの返信は現在のフォーカス配下に現れないため、その祖先のスレッドへ移動して即表示する
              if (ancestorIds.has(target.id)) {
                router.push(`/p/${target.id}`)
              }
            }
          } catch (e) {
            result = { error: e instanceof Error ? e.message : '送信に失敗しました' }
          } finally {
            resolve()
          }
        })
      })
      return result
    },
    [viewer, addOptimistic, ancestorIds, router],
  )

  return (
    <Shell
      title="ポスト"
      back="/"
      viewer={viewer}
      accounts={accounts}
      accountHref="/accounts"
      base=""
      topbarExtra={
        viewer && focus ? (
          <button
            type="button"
            className="btn btn-sm topbar-reply"
            onClick={focusMainComposer}
          >
            <Reply size={15} />
            <span>返信</span>
          </button>
        ) : undefined
      }
    >
      <NewPostsPill
        count={newReplyNotice}
        label={`${newReplyNotice}件の新しい返信`}
        scrollToTop={false}
        onClick={() => {
          setNewReplyNotice(0)
          bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
        }}
      />

      <Thread
        posts={optimistic}
        focusId={focusId}
        base=""
        fresh={fresh}
        mentionNames={mentionNames}
        replyTargetId={replyTargetId}
        onReply={viewer ? handleReply : undefined}
        renderReply={
          viewer
            ? (target, { indent, line }) => (
                <InlineReply
                  target={target}
                  viewer={viewer}
                  accounts={accounts}
                  indent={indent}
                  line={line}
                  onDirtyChange={onReplyDirtyChange}
                  onCancel={closeReply}
                  onSend={async (body) => {
                    const res = await sendReply(target, body)
                    if (!res || !res.error) {
                      replyDirtyRef.current = false
                      setReplyTargetId(null)
                    }
                    return res
                  }}
                />
              )
            : undefined
        }
        composer={
          viewer && focus ? (
            <div ref={focusComposerRef}>
              <Composer
                viewer={viewer}
                accounts={accounts}
                placeholder={`${focus.account.name} に返信…`}
                submitLabel="返信"
                onSend={(body) => sendReply(focus, body)}
              />
            </div>
          ) : (
            <p className="acct-hint">
              <Link href="/accounts">Account を選択</Link>すると返信できます。
            </p>
          )
        }
      />

      <div ref={bottomRef} />
    </Shell>
  )
}
