'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { deletePush, savePush } from '../../actions'
import { Bell } from '../../ui/icons'

type SubInfo = { endpoint: string; accountId: string; accountName: string }

// この端末で選択中の Account 宛ての Post（メンションと返信）を通知で受け取る
export function PushToggle({
  vapidKey,
  currentAccount,
  subscriptions,
}: {
  vapidKey: string
  currentAccount: { id: string; name: string }
  subscriptions: SubInfo[]
}) {
  const router = useRouter()
  const [status, setStatus] = useState<'checking' | 'unsupported' | 'ready'>('checking')
  const [endpoint, setEndpoint] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      setStatus('unsupported')
      return
    }
    navigator.serviceWorker
      .register('/sw.js')
      .then((r) => r.pushManager.getSubscription())
      .then((s) => {
        setEndpoint(s?.endpoint ?? null)
        setStatus('ready')
      })
      .catch(() => setStatus('unsupported'))
  }, [])

  if (status === 'checking') return null

  if (status === 'unsupported') {
    return (
      <div className="push-box">
        <div className="push-head">
          <Bell size={15} />
          <span>プッシュ通知</span>
        </div>
        <p className="push-note">
          このブラウザでは通知を利用できません。iPhone は共有メニューから「ホーム画面に追加」して開くと有効にできます。
        </p>
      </div>
    )
  }

  const matched = endpoint ? subscriptions.find((s) => s.endpoint === endpoint) : undefined
  const isBoundHere = matched?.accountId === currentAccount.id

  const subscribe = async () => {
    setBusy(true)
    setError(null)
    try {
      const r = await navigator.serviceWorker.ready
      const s =
        (await r.pushManager.getSubscription()) ??
        (await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: vapidKey }))
      await savePush(s.toJSON())
      setEndpoint(s.endpoint)
      router.refresh()
    } catch (e) {
      setError(`通知を有効にできませんでした: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setBusy(false)
    }
  }

  const unsubscribe = async () => {
    setBusy(true)
    setError(null)
    try {
      const r = await navigator.serviceWorker.ready
      const s = await r.pushManager.getSubscription()
      if (s) await Promise.all([deletePush(s.endpoint), s.unsubscribe()])
      setEndpoint(null)
      router.refresh()
    } catch (e) {
      setError(`通知の解除に失敗しました: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="push-box">
      <div className="push-head">
        <Bell size={15} />
        <span>この端末のプッシュ通知</span>
        {isBoundHere && <span className="push-badge on">オン</span>}
        {matched && !isBoundHere && <span className="push-badge other">別Accountでオン</span>}
      </div>
      <p className="push-note">
        {isBoundHere
          ? `${currentAccount.name} 宛てのメンション・返信をこの端末に通知します。`
          : matched
            ? `現在は「${matched.accountName}」宛ての通知が有効です。`
            : `${currentAccount.name} 宛てのメンション・返信をこの端末で受け取れます。`}
      </p>
      <div className="push-actions">
        {!isBoundHere && (
          <button type="button" className="btn-pill" disabled={busy} onClick={subscribe}>
            {busy
              ? '設定中…'
              : matched
                ? `${currentAccount.name} 宛てに切り替え`
                : '通知を受け取る'}
          </button>
        )}
        {endpoint && (
          <button type="button" className="linklike danger-link" disabled={busy} onClick={unsubscribe}>
            通知を止める
          </button>
        )}
      </div>
      {error && (
        <p className="inline-err" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
