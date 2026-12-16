'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react'
import type { Account } from '@/lib/supabase'
import { switchAccount } from '../actions'
import { Avatar, KindBadge } from './Avatar'
import { AtSign, Back, Check, ChevronDown, Home, Person, Search, XIcon } from './icons'
import { ThemeToggle } from './ThemeToggle'

let prevPathname: string | null = null
let hasInternalHistory = false

export type FeedNavProps = {
  tab: 'all' | 'mentions'
  onSelectTab: (tab: 'all' | 'mentions') => void
  query: string
  onQueryChange: (q: string) => void
  mobileSearchOpen: boolean
  onToggleMobileSearch: () => void
}

// ページ枠: 左サイドバー（>=1000px）+ 中央カラム + stickyヘッダー + モバイル下部ナビ
export function Shell({
  title,
  back,
  viewer,
  accounts = [],
  accountHref,
  base,
  topbarExtra,
  feedNav,
  children,
}: {
  title: string
  back?: string
  viewer: Account | null
  accounts?: Account[]
  accountHref: string
  base: string
  topbarExtra?: ReactNode
  feedNav?: FeedNavProps
  children: ReactNode
}) {
  const pathname = usePathname()
  const router = useRouter()
  const [menuOpen, setMenuOpen] = useState(false)
  const [switchError, setSwitchError] = useState<string | null>(null)
  const [switching, startSwitch] = useTransition()
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (prevPathname !== null && prevPathname !== pathname) {
      hasInternalHistory = true
    }
    prevPathname = pathname
    setMenuOpen(false)
  }, [pathname])

  useEffect(() => {
    if (!menuOpen) return
    const onDown = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [menuOpen])

  const homeHref = base || '/'
  const isHome = pathname === homeHref
  const isAccounts = pathname === accountHref
  const homeActive = isHome && (!feedNav || (feedNav.tab === 'all' && !feedNav.mobileSearchOpen))
  const mentionsActive = isHome && !!feedNav && feedNav.tab === 'mentions' && !feedNav.mobileSearchOpen
  const searchActive = isHome && !!feedNav && (feedNav.mobileSearchOpen || feedNav.query.length > 0)

  const handleBack = () => {
    if (hasInternalHistory && window.history.length > 1) {
      router.back()
    } else if (back) {
      router.push(back)
    }
  }

  const handleSwitch = (id: string) => {
    setSwitchError(null)
    if (id === viewer?.id) {
      setMenuOpen(false)
      return
    }
    startSwitch(async () => {
      try {
        const res = await switchAccount(id)
        if (res?.error) {
          setSwitchError(res.error)
          return
        }
        setMenuOpen(false)
        router.refresh()
      } catch (e) {
        setSwitchError(e instanceof Error ? e.message : 'Account の切り替えに失敗しました')
      }
    })
  }

  return (
    <div className="shell">
      <nav className="rail" aria-label="メイン">
        <Link className="brand" href={homeHref}>
          feeed
        </Link>

        {feedNav ? (
          <button
            type="button"
            className="rail-item"
            aria-current={feedNav.tab === 'all' ? 'page' : undefined}
            onClick={() => feedNav.onSelectTab('all')}
          >
            <Home size={22} />
            <span>ホーム</span>
          </button>
        ) : (
          <Link className="rail-item" href={homeHref} aria-current={isHome ? 'page' : undefined}>
            <Home size={22} />
            <span>ホーム</span>
          </Link>
        )}

        {viewer &&
          (feedNav ? (
            <button
              type="button"
              className="rail-item"
              aria-current={feedNav.tab === 'mentions' ? 'page' : undefined}
              onClick={() => feedNav.onSelectTab('mentions')}
            >
              <AtSign size={22} />
              <span>自分宛て</span>
            </button>
          ) : (
            <Link className="rail-item" href={`${homeHref}?tab=mentions`}>
              <AtSign size={22} />
              <span>自分宛て</span>
            </Link>
          ))}

        {feedNav ? (
          <label className={`rail-item rail-search${feedNav.query ? ' has-query' : ''}`}>
            <Search size={22} />
            <input
              type="search"
              value={feedNav.query}
              onChange={(e) => feedNav.onQueryChange(e.target.value)}
              placeholder="検索"
              aria-label="ポストを検索"
            />
            {feedNav.query && (
              <button
                type="button"
                className="search-clear"
                aria-label="検索をクリア"
                onClick={() => feedNav.onQueryChange('')}
              >
                <XIcon size={15} />
              </button>
            )}
          </label>
        ) : (
          <Link className="rail-item" href={`${homeHref}?search=1`}>
            <Search size={22} />
            <span>検索</span>
          </Link>
        )}

        <Link className="rail-item" href={accountHref} aria-current={isAccounts ? 'page' : undefined}>
          <Person size={22} />
          <span>Account</span>
        </Link>
      </nav>

      <div className="col">
        <header className="topbar">
          {back && (
            <button type="button" className="icon-btn" onClick={handleBack} aria-label="戻る">
              <Back size={20} />
            </button>
          )}
          <h1 className="title">{title}</h1>
          <div className="topbar-end">
            {topbarExtra}
            <ThemeToggle />
            {viewer ? (
              <div className="acct-switcher" ref={menuRef}>
                <button
                  type="button"
                  className="viewer-chip"
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  onClick={() => setMenuOpen((v) => !v)}
                >
                  <Avatar name={viewer.name} kind={viewer.kind} src={viewer.avatar_url} size={28} />
                  <span className="viewer-name">{viewer.name}</span>
                  {accounts.length > 1 && <ChevronDown size={14} />}
                </button>
                {menuOpen && (
                  <div className="acct-menu" role="menu" aria-label="Account 切り替え">
                    {accounts.length > 0 && (
                      <div className="acct-menu-group">
                        <div className="acct-menu-label">操作する Account</div>
                        {accounts.map((a) => (
                          <button
                            key={a.id}
                            type="button"
                            role="menuitemradio"
                            aria-checked={a.id === viewer.id}
                            disabled={switching}
                            className={`acct-menu-item${a.id === viewer.id ? ' current' : ''}`}
                            onClick={() => handleSwitch(a.id)}
                          >
                            <Avatar name={a.name} kind={a.kind} src={a.avatar_url} size={26} />
                            <span className="acct-menu-name">{a.name}</span>
                            <KindBadge kind={a.kind} />
                            {a.id === viewer.id && (
                              <span className="acct-menu-check" aria-hidden="true">
                                <Check size={15} />
                              </span>
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                    {switchError && (
                      <p className="acct-menu-err" role="alert">
                        {switchError}
                      </p>
                    )}
                    <Link className="acct-menu-manage" href={accountHref} role="menuitem" onClick={() => setMenuOpen(false)}>
                      Account 管理・通知設定
                    </Link>
                  </div>
                )}
              </div>
            ) : (
              <Link className="viewer-chip viewer-pick" href={accountHref}>
                Account 選択
              </Link>
            )}
          </div>
        </header>

        <main className="main-content">{children}</main>
      </div>

      <div className="shell-spacer" aria-hidden="true" />

      <nav className="bottom-nav" aria-label="モバイルナビゲーション">
        {feedNav ? (
          <button
            type="button"
            className="bnav-item"
            aria-current={homeActive ? 'page' : undefined}
            onClick={() => feedNav.onSelectTab('all')}
          >
            <Home size={22} />
            <span>ホーム</span>
          </button>
        ) : (
          <Link className="bnav-item" href={homeHref} aria-current={isHome ? 'page' : undefined}>
            <Home size={22} />
            <span>ホーム</span>
          </Link>
        )}

        {viewer &&
          (feedNav ? (
            <button
              type="button"
              className="bnav-item"
              aria-current={mentionsActive ? 'page' : undefined}
              onClick={() => feedNav.onSelectTab('mentions')}
            >
              <AtSign size={22} />
              <span>自分宛て</span>
            </button>
          ) : (
            <Link className="bnav-item" href={`${homeHref}?tab=mentions`}>
              <AtSign size={22} />
              <span>自分宛て</span>
            </Link>
          ))}

        {feedNav ? (
          <button
            type="button"
            className="bnav-item"
            aria-current={searchActive ? 'page' : undefined}
            aria-expanded={feedNav.mobileSearchOpen}
            onClick={feedNav.onToggleMobileSearch}
          >
            <Search size={22} />
            <span>検索</span>
          </button>
        ) : (
          <Link className="bnav-item" href={`${homeHref}?search=1`}>
            <Search size={22} />
            <span>検索</span>
          </Link>
        )}

        <Link className="bnav-item" href={accountHref} aria-current={isAccounts ? 'page' : undefined}>
          <Person size={22} />
          <span>Account</span>
        </Link>
      </nav>
    </div>
  )
}
