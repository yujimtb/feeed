'use client'

import { useActionState, useEffect, useRef, useState } from 'react'
import { setAvatar } from '../../actions'

const AVATAR_MAX = 2 * 1024 * 1024

// アップロード・URL指定・削除を独立フォームにしつつ、単一 state で古いエラーの残留を防ぐ
export function AvatarForm({ accountId, hasAvatar }: { accountId: string; hasAvatar: boolean }) {
  const [state, action, pending] = useActionState(setAvatar, undefined)
  const [activeOp, setActiveOp] = useState<'upload' | 'url' | 'remove' | null>(null)
  const [showUrl, setShowUrl] = useState(false)
  const [urlValue, setUrlValue] = useState('')
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [clientError, setClientError] = useState<string | null>(null)
  const [dismissedState, setDismissedState] = useState(state)
  const fileRef = useRef<HTMLInputElement>(null)
  const uploadFormRef = useRef<HTMLFormElement>(null)

  useEffect(() => {
    if (state?.ok) {
      if (activeOp === 'url') {
        setShowUrl(false)
        setUrlValue('')
      }
      if (activeOp === 'remove') setConfirmRemove(false)
      setActiveOp(null)
    } else if (state?.error) {
      setActiveOp(null)
    }
  }, [state, activeOp])

  const clearErrors = () => {
    setClientError(null)
    setDismissedState(state)
  }

  const serverError = state !== dismissedState ? state?.error : undefined
  const error = clientError ?? serverError

  const onFileChange = () => {
    clearErrors()
    const file = fileRef.current?.files?.[0]
    if (!file) return
    if (!file.type.startsWith('image/')) {
      setClientError('画像ファイルを選択してください')
      if (fileRef.current) fileRef.current.value = ''
      return
    }
    if (file.size > AVATAR_MAX) {
      setClientError('画像は 2MB 以下にしてください')
      if (fileRef.current) fileRef.current.value = ''
      return
    }
    setActiveOp('upload')
    uploadFormRef.current?.requestSubmit()
  }

  return (
    <div className="acct-avatar-wrap">
      <div className="acct-avatar-actions">
        <form ref={uploadFormRef} action={action} className="inline-form">
          <input type="hidden" name="account_id" value={accountId} />
          <input type="hidden" name="intent" value="upload" />
          <input
            ref={fileRef}
            type="file"
            name="avatar"
            accept="image/*"
            className="vh"
            onChange={onFileChange}
          />
          <button
            type="button"
            className="linklike"
            disabled={pending}
            onClick={() => {
              clearErrors()
              fileRef.current?.click()
            }}
          >
            {pending && activeOp === 'upload' ? 'アップロード中…' : '画像を変更（2MBまで）'}
          </button>
        </form>

        <button
          type="button"
          className="linklike muted-link"
          disabled={pending}
          onClick={() => {
            clearErrors()
            setConfirmRemove(false)
            setShowUrl((v) => !v)
          }}
        >
          {showUrl ? 'URL入力を閉じる' : 'URLで指定'}
        </button>

        {hasAvatar && !confirmRemove && (
          <button
            type="button"
            className="linklike danger-link"
            disabled={pending}
            onClick={() => {
              clearErrors()
              setShowUrl(false)
              setConfirmRemove(true)
            }}
          >
            画像を削除
          </button>
        )}

        {hasAvatar && confirmRemove && (
          <form
            action={action}
            className="inline-form confirm-inline"
            onSubmit={() => {
              clearErrors()
              setActiveOp('remove')
            }}
          >
            <input type="hidden" name="account_id" value={accountId} />
            <input type="hidden" name="intent" value="remove" />
            <button type="submit" className="linklike danger-link" disabled={pending}>
              {pending && activeOp === 'remove' ? '削除中…' : '本当に削除する'}
            </button>
            <button
              type="button"
              className="linklike muted-link"
              disabled={pending}
              onClick={() => setConfirmRemove(false)}
            >
              キャンセル
            </button>
          </form>
        )}
      </div>

      {showUrl && (
        <form
          action={action}
          className="acct-url-form"
          onSubmit={() => {
            clearErrors()
            setActiveOp('url')
          }}
        >
          <input type="hidden" name="account_id" value={accountId} />
          <input type="hidden" name="intent" value="url" />
          <input
            name="avatar_url"
            type="url"
            required
            value={urlValue}
            onChange={(e) => {
              setUrlValue(e.target.value)
              clearErrors()
            }}
            placeholder="https://example.com/avatar.png"
            aria-label="アバター画像URL"
          />
          <button className="btn btn-sm" type="submit" disabled={pending}>
            {pending && activeOp === 'url' ? '設定中…' : '設定'}
          </button>
        </form>
      )}

      {error && (
        <p className="inline-err" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
