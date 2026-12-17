'use client'

import { useState, useTransition } from 'react'
import { setNotifyAll } from '../../actions'

export function NotifyAllToggle({
  accountId,
  accountName,
  initial,
}: {
  accountId: string
  accountName: string
  initial: boolean
}) {
  const [enabled, setEnabled] = useState(initial)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  const toggle = () => {
    const next = !enabled
    setEnabled(next)
    setError(null)
    startTransition(async () => {
      try {
        const res = await setNotifyAll(accountId, next)
        if (res.error) {
          setEnabled(!next)
          setError(res.error)
        }
      } catch (e) {
        setEnabled(!next)
        setError(e instanceof Error ? e.message : '設定の更新に失敗しました')
      }
    })
  }

  return (
    <div className="notify-all-row">
      <div className="notify-all-text">
        <span className="notify-all-label">メンションなしでも他の全Accountへ通知</span>
        <span className="notify-all-note">
          オンのとき、@メンションが無い投稿は他の全Accountへ配信（メンション時は対象のみ）
        </span>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-label={`${accountName} の全Account通知を${enabled ? 'オフ' : 'オン'}にする`}
        className={`switch${enabled ? ' on' : ''}`}
        disabled={pending}
        onClick={toggle}
      >
        <span className="switch-thumb" aria-hidden="true" />
      </button>
      {error && (
        <p className="inline-err" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
