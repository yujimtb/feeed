'use client'

import Link from 'next/link'
import { startTransition, useCallback, useEffect, useMemo, useOptimistic, useRef, useState } from 'react'
import { LIMIT, type Post } from '@/lib/feed'
import type { Account } from '@/lib/supabase'
import { hasMention } from '@/lib/ui-logic'
import { loadOlderPosts, pollFeed, post } from '../actions'
import { Composer } from '../ui/Composer'
import { Search, XIcon } from '../ui/icons'
import { InlineReply } from '../ui/InlineReply'
import { NewPostsPill } from '../ui/NewPostsPill'
import { Shell } from '../ui/Shell'
import { Timeline } from '../ui/Timeline'

const dedupeById = (ps: Post[]) => {
  const seen = new Set<string>()
  return ps.filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true)))
}

export function Feed({
  posts,
  viewer,
  accounts,
  initialTab = 'all',
  initialSearchOpen = false,
}: {
  posts: Post[]
  viewer: Account | null
  accounts: Account[]
  initialTab?: 'all' | 'mentions'
  initialSearchOpen?: boolean
}) {
  const [extra, setExtra] = useState<Post[]>([])
  const [older, setOlder] = useState<Post[]>([])
  const [pending, setPending] = useState<Post[]>([])
  const [fresh, setFresh] = useState<Set<string>>(new Set())
  const [hasMore, setHasMore] = useState(posts.length >= LIMIT)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [tab, setTab] = useState<'all' | 'mentions'>(initialTab)
  const [query, setQuery] = useState('')
  const [mobileSearchOpen, setMobileSearchOpen] = useState(initialSearchOpen)
  const [authorFilter, setAuthorFilter] = useState<string | null>(null)
  const [replyTargetId, setReplyTargetId] = useState<string | null>(null)
  const replyDirtyRef = useRef(false)
  const mobileSearchRef = useRef<HTMLInputElement>(null)
  const mentionNames = useMemo(() => accounts.map((a) => a.name), [accounts])

  useEffect(() => {
    setTab(initialTab)
  }, [initialTab])

  useEffect(() => {
    if (initialSearchOpen) {
      setMobileSearchOpen(true)
      requestAnimationFrame(() => mobileSearchRef.current?.focus())
    }
  }, [initialSearchOpen])

  const merged = useMemo(() => dedupeById([...extra, ...posts, ...older]), [extra, posts, older])
  const [optimistic, addOptimistic] = useOptimistic<Post[], Post>(merged, (cur, p) => [p, ...cur])

  // サーバー側に取り込まれた分は extra から落とす
  useEffect(() => {
    const ids = new Set(posts.map((p) => p.id))
    setExtra((cur) => {
      const kept = cur.filter((p) => !ids.has(p.id))
      return kept.length === cur.length ? cur : kept
    })
  }, [posts])

  // 最新時刻と既知IDを ref に保持し、ポーリングタイマーが毎描画で張り直されないようにする
  const pollStateRef = useRef<{ since: string; known: Set<string> }>({ since: '', known: new Set() })
  pollStateRef.current = {
    since: merged.reduce((m, p) => (p.created_at > m ? p.created_at : m), ''),
    known: new Set(merged.map((p) => p.id)),
  }

  // 20秒ごと + タブ復帰時に差分を取得（0件タイムラインでも初回投稿を拾う）
  useEffect(() => {
    let stopped = false
    let inFlight = false
    const poll = async () => {
      if (inFlight) return
      inFlight = true
      try {
        const { since, known } = pollStateRef.current
        const next = await pollFeed(since || undefined)
        if (stopped || !next.length) return
        setPending((cur) => {
          const allKnown = new Set([...known, ...cur.map((p) => p.id)])
          const add = next.filter((p) => !allKnown.has(p.id))
          return add.length ? [...cur, ...add] : cur
        })
      } catch {
        // 一時的なネットワーク断やオフライン時は次回ポーリングで再試行
      } finally {
        inFlight = false
      }
    }
    const t = setInterval(poll, 20_000)
    const onVis = () => {
      if (document.visibilityState === 'visible') void poll()
    }
    document.addEventListener('visibilitychange', onVis)
    return () => {
      stopped = true
      clearInterval(t)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [])

  const showPending = () => {
    setFresh((cur) => new Set([...cur, ...pending.map((p) => p.id)]))
    setExtra((cur) => dedupeById([...pending, ...cur]))
    setPending([])
  }

  const handleLoadOlder = async () => {
    if (loadingOlder || !hasMore) return
    const oldest = merged.reduce((m, p) => (!m || p.created_at < m ? p.created_at : m), '')
    if (!oldest) return
    setLoadingOlder(true)
    try {
      const more = await loadOlderPosts(oldest)
      if (more.length < LIMIT) setHasMore(false)
      if (more.length > 0) {
        setOlder((cur) => dedupeById([...cur, ...more]))
      }
    } catch {
      // ネットワークエラー時は再度押せる状態を保つ
    } finally {
      setLoadingOlder(false)
    }
  }

  const sendPost = useCallback(
    async (body: string, target?: Post) => {
      if (!viewer) return { error: 'Account を選択してから投稿してください' }
      const fd = new FormData()
      fd.set('body', body)
      if (target) fd.set('reply_to', target.id)
      const tempId = `optimistic-${crypto.randomUUID()}`
      const p: Post = {
        id: tempId,
        body,
        via: 'web',
        reply_to: target?.id ?? null,
        root_id: target ? (target.root_id ?? target.id) : null,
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
    [viewer, addOptimistic],
  )

  const filteredPosts = useMemo(() => {
    let list = optimistic
    if (tab === 'mentions' && viewer) {
      const myPostIds = new Set(list.filter((p) => p.account.name === viewer.name).map((p) => p.id))
      const myRoots = new Set(
        list.filter((p) => p.account.name === viewer.name).map((p) => p.root_id ?? p.id),
      )
      const matchedRoots = new Set<string>()
      for (const p of list) {
        if (p.account.name === viewer.name) continue
        if (hasMention(p.body, viewer.name)) {
          matchedRoots.add(p.root_id ?? p.id)
          continue
        }
        // 本文で他の Account を明示メンションしている場合は対象外
        if (accounts.some((a) => a.name !== p.account.name && hasMention(p.body, a.name))) continue
        if (
          p.account.notify_all ||
          (p.reply_to !== null && myPostIds.has(p.reply_to)) ||
          (p.root_id !== null && myRoots.has(p.root_id))
        ) {
          matchedRoots.add(p.root_id ?? p.id)
        }
      }
      list = list.filter((p) => matchedRoots.has(p.root_id ?? p.id))
    }
    if (authorFilter) {
      const matchedRoots = new Set(
        list.filter((p) => p.account.name === authorFilter).map((p) => p.root_id ?? p.id),
      )
      list = list.filter((p) => matchedRoots.has(p.root_id ?? p.id))
    }
    const q = query.trim().toLowerCase()
    if (q) {
      const matchedRoots = new Set(
        list
          .filter((p) => p.body.toLowerCase().includes(q) || p.account.name.toLowerCase().includes(q))
          .map((p) => p.root_id ?? p.id),
      )
      list = list.filter((p) => matchedRoots.has(p.root_id ?? p.id))
    }
    return list
  }, [optimistic, tab, viewer, authorFilter, query])

  const isFiltered = tab === 'mentions' || !!authorFilter || query.trim().length > 0
  const closeReply = useCallback(() => {
    if (replyDirtyRef.current && !window.confirm('入力中の返信を破棄しますか？')) return
    replyDirtyRef.current = false
    setReplyTargetId(null)
  }, [])
  const toggleReply = useCallback(
    (target: Post) => {
      if (replyTargetId === target.id) {
        closeReply()
        return
      }
      if (replyTargetId && replyDirtyRef.current && !window.confirm('入力中の返信を破棄しますか？')) return
      replyDirtyRef.current = false
      setReplyTargetId(target.id)
    },
    [replyTargetId, closeReply],
  )
  const onReplyDirtyChange = useCallback((dirty: boolean) => {
    replyDirtyRef.current = dirty
  }, [])

  return (
    <Shell
      title={tab === 'mentions' ? '自分宛て' : 'ホーム'}
      viewer={viewer}
      accounts={accounts}
      accountHref="/accounts"
      base=""
      feedNav={{
        tab,
        onSelectTab: (next) => {
          setTab(next)
          setMobileSearchOpen(false)
          window.scrollTo({ top: 0, behavior: 'smooth' })
        },
        query,
        onQueryChange: setQuery,
        mobileSearchOpen,
        onToggleMobileSearch: () => {
          setMobileSearchOpen((v) => {
            const next = !v
            if (next) {
              requestAnimationFrame(() => mobileSearchRef.current?.focus({ preventScroll: true }))
            }
            return next
          })
        },
      }}
    >
      {(mobileSearchOpen || query) && (
        <div className="mobile-search-bar">
          <label className="feed-search">
            <Search size={15} />
            <input
              ref={mobileSearchRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="ポストを検索…"
              aria-label="ポストを検索"
            />
            {query && (
              <button
                type="button"
                className="search-clear"
                aria-label="検索をクリア"
                onClick={() => setQuery('')}
              >
                <XIcon size={14} />
              </button>
            )}
          </label>
          <button
            type="button"
            className="mobile-search-close"
            onClick={() => {
              setQuery('')
              setMobileSearchOpen(false)
            }}
          >
            閉じる
          </button>
        </div>
      )}

      {viewer ? (
        <Composer viewer={viewer} accounts={accounts} onSend={(body) => sendPost(body)} />
      ) : (
        <p className="acct-hint">
          <Link href="/accounts">Account を選択</Link>すると投稿できます。
        </p>
      )}

      {authorFilter && (
        <div className="active-filter">
          <span>
            絞り込み: <strong>{authorFilter}</strong>
          </span>
          <button type="button" className="filter-clear" onClick={() => setAuthorFilter(null)}>
            <XIcon size={14} />
            解除
          </button>
        </div>
      )}

      <NewPostsPill count={pending.length} onClick={showPending} />

      <Timeline
        posts={filteredPosts}
        base=""
        fresh={fresh}
        mentionNames={mentionNames}
        replyTargetId={replyTargetId}
        onReply={viewer ? toggleReply : undefined}
        renderReply={
          viewer
            ? (target, { line }) => (
                <InlineReply
                  target={target}
                  viewer={viewer}
                  accounts={accounts}
                  line={line}
                  onDirtyChange={onReplyDirtyChange}
                  onCancel={closeReply}
                  onSend={async (body) => {
                    const res = await sendPost(body, target)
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
        onAuthorClick={(name) => setAuthorFilter((cur) => (cur === name ? null : name))}
        emptyMessage={
          isFiltered
            ? '条件に一致するポストはありません。'
            : 'まだポストがありません。最初のポストを投稿してみましょう。'
        }
      />

      {merged.length > 0 && (
        <div className="feed-more">
          {hasMore ? (
            <button type="button" className="btn-pill" disabled={loadingOlder} onClick={handleLoadOlder}>
              {loadingOlder ? '読み込み中…' : 'さらに読み込む'}
            </button>
          ) : (
            <span className="feed-end">これ以前のポストはありません</span>
          )}
        </div>
      )}
    </Shell>
  )
}
