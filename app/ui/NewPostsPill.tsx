'use client'

import { ArrowUp } from './icons'

export function NewPostsPill({
  count,
  label,
  onClick,
  scrollToTop = true,
}: {
  count: number
  label?: string
  onClick: () => void
  scrollToTop?: boolean
}) {
  if (!count) return null
  return (
    <div className="pill-wrap">
      <button
        type="button"
        className="pill-new"
        onClick={() => {
          if (scrollToTop) window.scrollTo({ top: 0, behavior: 'smooth' })
          onClick()
        }}
      >
        <ArrowUp size={15} />
        {label ?? `${count}件の新しいポスト`}
      </button>
    </div>
  )
}
