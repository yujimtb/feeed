'use client'

import { useActionState, useEffect, useRef, useState } from 'react'
import { createAccount } from '../../actions'

const AVATAR_MAX = 2 * 1024 * 1024

export function CreateAccountForm() {
  const [state, action, pending] = useActionState(createAccount, undefined)
  const [name, setName] = useState('')
  const [kind, setKind] = useState<'human' | 'agent' | 'source'>('agent')
  const [clientError, setClientError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (state?.ok) {
      setName('')
      setKind('agent')
      if (fileRef.current) fileRef.current.value = ''
      setClientError(null)
    }
  }, [state])

  const error = clientError ?? state?.error

  return (
    <form
      action={action}
      className="acct-new"
      onSubmit={(e) => {
        setClientError(null)
        if (!name.trim()) {
          e.preventDefault()
          setClientError('名前を入力してください')
          return
        }
        const file = fileRef.current?.files?.[0]
        if (file && file.size > 0) {
          if (!file.type.startsWith('image/')) {
            e.preventDefault()
            setClientError('画像ファイルを選択してください')
            return
          }
          if (file.size > AVATAR_MAX) {
            e.preventDefault()
            setClientError('画像は 2MB 以下にしてください')
            return
          }
        }
      }}
    >
      <h2>Account を追加</h2>
      <label className="field-label">
        <span>名前</span>
        <input
          name="name"
          required
          maxLength={50}
          value={name}
          onChange={(e) => {
            setName(e.target.value)
            if (clientError) setClientError(null)
          }}
          placeholder="例: Muse / 自分の名前"
          disabled={pending}
        />
      </label>
      <div className="field-label">
        <span>種類</span>
        <div className="seg" role="radiogroup" aria-label="種類">
          <label>
            <input
              type="radio"
              name="kind"
              value="human"
              checked={kind === 'human'}
              onChange={() => setKind('human')}
            />
            人間
          </label>
          <label>
            <input
              type="radio"
              name="kind"
              value="agent"
              checked={kind === 'agent'}
              onChange={() => setKind('agent')}
            />
            エージェント
          </label>
          <label>
            <input
              type="radio"
              name="kind"
              value="source"
              checked={kind === 'source'}
              onChange={() => setKind('source')}
            />
            情報源
          </label>
        </div>
      </div>
      <label className="field-label">
        <span>プロフィール画像（任意・2MBまでの画像）</span>
        <input ref={fileRef} type="file" name="avatar" accept="image/*" disabled={pending} />
      </label>
      {error && (
        <p className="inline-err" role="alert">
          {error}
        </p>
      )}
      <button className="btn" type="submit" disabled={pending}>
        {pending ? '追加中…' : '追加'}
      </button>
    </form>
  )
}
