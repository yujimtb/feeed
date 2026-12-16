'use client'

import { useEffect, useState } from 'react'
import { Moon, Sun } from './icons'

function setThemeColorMeta(theme: 'light' | 'dark') {
  const color = theme === 'dark' ? '#000000' : '#ffffff'
  const metas = document.querySelectorAll('meta[name="theme-color"]')
  if (metas.length > 1) {
    metas.forEach((el, i) => {
      if (i > 0) el.remove()
    })
  }
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (!meta) {
    meta = document.createElement('meta')
    meta.name = 'theme-color'
    document.head.appendChild(meta)
  }
  meta.removeAttribute('media')
  meta.content = color
}

// dataset.theme・localStorage・Cookie・meta[name=theme-color] を常に同期する
export function ThemeToggle() {
  const [theme, setTheme] = useState<'light' | 'dark' | null>(null)

  useEffect(() => {
    const sync = () => {
      const cur = document.documentElement.dataset.theme
      if (cur === 'dark' || cur === 'light') {
        setTheme(cur)
      } else {
        setTheme(matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
      }
    }
    sync()
    const obs = new MutationObserver(sync)
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    window.addEventListener('pageshow', sync)
    return () => {
      obs.disconnect()
      window.removeEventListener('pageshow', sync)
    }
  }, [])

  const toggle = () => {
    const next: 'light' | 'dark' = theme === 'dark' ? 'light' : 'dark'
    document.documentElement.dataset.theme = next
    try {
      localStorage.setItem('theme', next)
    } catch {}
    document.cookie = `theme=${next}; Path=/; Max-Age=31536000; SameSite=Lax`
    setThemeColorMeta(next)
    setTheme(next)
  }

  const label = theme === 'light' ? 'ダークモードにする' : 'ライトモードにする'
  return (
    <button type="button" className="icon-btn theme-toggle" aria-label={label} title={label} onClick={toggle}>
      {theme === 'light' ? <Moon size={20} /> : theme === 'dark' ? <Sun size={20} /> : <span className="theme-blank" />}
    </button>
  )
}
