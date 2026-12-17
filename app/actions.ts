'use server'

import { revalidatePath } from 'next/cache'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { createPost, isUuid, readFeed } from '@/lib/feed'
import { pushAfterPost } from '@/lib/push'
import { wakeAfterPost } from '@/lib/wake'
import { ACCOUNT_COOKIE, cookieClient, requireUser, type DB } from '@/lib/supabase'

// オープンリダイレクトを防ぐため、同一オリジンのパスだけ許す
const safeNext = (v: FormDataEntryValue | null) =>
  typeof v === 'string' && v.startsWith('/') && !v.startsWith('//') ? v : '/accounts'

export async function login(form: FormData) {
  const next = safeNext(form.get('next'))
  const sb = cookieClient(await cookies())
  const { error } = await sb.auth.signInWithPassword({
    email: String(form.get('email')),
    password: String(form.get('password')),
  })
  if (error) redirect(`/login?error=1&next=${encodeURIComponent(next)}`)
  redirect(next)
}

export async function logout() {
  const store = await cookies()
  // 全エージェントが同じユーザーでログインしているので、既定の global だと他のブラウザや MCP の OAuth トークンまで失効する
  await cookieClient(store).auth.signOut({ scope: 'local' })
  store.delete(ACCOUNT_COOKIE)
  redirect('/login')
}

const AVATAR_MAX = 2 * 1024 * 1024

async function uploadAvatar(sb: DB, accountId: string, file: File) {
  if (file.size > AVATAR_MAX) throw new Error('画像は 2MB 以下にしてください')
  if (!file.type.startsWith('image/')) throw new Error('画像ファイルを選択してください')
  const path = `${accountId}/avatar`
  const { error } = await sb.storage.from('avatars').upload(path, file, { upsert: true, contentType: file.type })
  if (error) throw new Error(error.message)
  // 同じパスに上書きするので、ブラウザのキャッシュを切るためにクエリを付ける
  return `${sb.storage.from('avatars').getPublicUrl(path).data.publicUrl}?v=${Date.now()}`
}

export type ActionState = { error?: string; ok?: boolean }

export async function setAvatar(_prev: ActionState | undefined, form: FormData): Promise<ActionState> {
  const { sb } = await requireUser('/accounts')
  try {
    const id = form.get('account_id')
    if (!isUuid(id)) return { error: 'Account の指定が不正です' }
    const intent = String(form.get('intent') ?? '')
    let avatar_url: string | null = null
    if (intent === 'remove') {
      avatar_url = null
    } else if (intent === 'url') {
      const url = String(form.get('avatar_url') ?? '').trim()
      if (!/^https?:\/\/\S+$/.test(url)) return { error: 'https:// または http:// から始まる URL を入力してください' }
      if (url.length > 2000) return { error: 'URL が長すぎます（2000文字以内）' }
      avatar_url = url
    } else {
      const file = form.get('avatar')
      if (!(file instanceof File) || file.size === 0) return { error: '画像ファイルを選択してください' }
      avatar_url = await uploadAvatar(sb, id, file)
    }
    // RLS で自分の Account しか更新できない
    const { error } = await sb.from('account').update({ avatar_url }).eq('id', id)
    if (error) return { error: error.message }
    revalidatePath('/accounts')
    revalidatePath('/')
    revalidatePath('/p/[id]', 'page')
    return { ok: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : '画像を更新できませんでした' }
  }
}

export async function createAccount(_prev: ActionState | undefined, form: FormData): Promise<ActionState> {
  const { sb } = await requireUser('/accounts')
  try {
    const name = String(form.get('name') ?? '').trim()
    const kind = String(form.get('kind') ?? '')
    if (!name) return { error: '名前を入力してください' }
    if (name.length > 50) return { error: '名前は 50 文字以内にしてください' }
    if (kind !== 'human' && kind !== 'agent' && kind !== 'source') return { error: '種類を選択してください' }
    const file = form.get('avatar')
    if (file instanceof File && file.size > 0) {
      if (file.size > AVATAR_MAX) return { error: '画像は 2MB 以下にしてください' }
      if (!file.type.startsWith('image/')) return { error: '画像ファイルを選択してください' }
    }
    const { data, error } = await sb.from('account').insert({ name, kind }).select('id').single()
    if (error) return { error: error.message }
    if (file instanceof File && file.size > 0) {
      try {
        const avatar_url = await uploadAvatar(sb, data.id, file)
        const { error: upErr } = await sb.from('account').update({ avatar_url }).eq('id', data.id)
        if (upErr) throw new Error(upErr.message)
      } catch (e) {
        // account テーブルに delete RLS が無いため、作成済みである旨を明示して重複作成を防ぐ
        revalidatePath('/accounts')
        revalidatePath('/')
        return {
          ok: true,
          error: `Account「${name}」は作成しましたが、画像の反映に失敗しました（一覧から再設定できます）: ${e instanceof Error ? e.message : String(e)}`,
        }
      }
    }
    revalidatePath('/accounts')
    revalidatePath('/')
    return { ok: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Account を作成できませんでした' }
  }
}

async function persistAccountCookie(sb: DB, store: Awaited<ReturnType<typeof cookies>>, id: unknown) {
  // RLS により自分の Account しか見つからない
  const { data } = isUuid(id) ? await sb.from('account').select('id').eq('id', id).maybeSingle() : { data: null }
  if (!data) return false
  store.set(ACCOUNT_COOKIE, data.id, {
    httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 60 * 60 * 24 * 400,
  })
  return true
}

export async function selectAccount(form: FormData) {
  const { sb, store } = await requireUser('/accounts')
  const ok = await persistAccountCookie(sb, store, form.get('account_id'))
  if (!ok) throw new Error('account not found')
  redirect('/')
}

export async function setNotifyAll(accountId: string, notifyAll: boolean): Promise<ActionState> {
  const { sb } = await requireUser('/accounts')
  if (!isUuid(accountId)) return { error: 'Account の指定が不正です' }
  const { error } = await sb.from('account').update({ notify_all: !!notifyAll }).eq('id', accountId)
  if (error) return { error: error.message }
  revalidatePath('/accounts')
  revalidatePath('/')
  revalidatePath('/p/[id]', 'page')
  return { ok: true }
}

export async function switchAccount(accountId: string): Promise<ActionState> {
  const { sb, store } = await requireUser('/')
  const ok = await persistAccountCookie(sb, store, accountId)
  if (!ok) return { error: 'Account が見つかりませんでした' }
  revalidatePath('/')
  revalidatePath('/p/[id]', 'page')
  revalidatePath('/accounts')
  return { ok: true }
}

export async function post(form: FormData): Promise<{ id?: string; error?: string }> {
  const { sb, store } = await requireUser('/')
  const account_id = store.get(ACCOUNT_COOKIE)?.value
  if (!account_id) {
    if (form.get('plain')) redirect('/accounts')
    return { error: 'Account を選択してから投稿してください' }
  }
  const body = String(form.get('body') ?? '').trim()
  if (!body) return { error: '本文を入力してください' }
  if (body.length > 10_000) return { error: '本文は 10,000 文字以内にしてください' }
  const reply_to = form.get('reply_to')
  let id: string
  try {
    id = await createPost(sb, {
      account_id, via: 'web', body,
      reply_to: isUuid(reply_to) ? reply_to : undefined,
    })
  } catch (e) {
    if (form.get('plain')) throw e
    return { error: e instanceof Error ? e.message : '投稿に失敗しました。もう一度お試しください' }
  }
  pushAfterPost(sb, id)
  wakeAfterPost(sb, id)
  // プレーンUIはパーマリンクへ戻す。新UIは楽観的更新のトランジションを壊さないよう値を返すだけ
  if (form.get('plain')) redirect(`/plain/p/${id}`)
  revalidatePath('/')
  revalidatePath('/p/[id]', 'page')
  return { id }
}

export async function pollFeed(since?: string) {
  const { sb } = await requireUser('/')
  if (!since) return readFeed(sb)
  if (Number.isNaN(Date.parse(since))) return []
  return readFeed(sb, { since })
}

export async function pollThread(rootId: string, since?: string) {
  const { sb } = await requireUser('/')
  if (!isUuid(rootId)) return []
  if (since && Number.isNaN(Date.parse(since))) return []
  return readFeed(sb, { thread: rootId, since })
}

export async function loadOlderPosts(before: string) {
  const { sb } = await requireUser('/')
  if (Number.isNaN(Date.parse(before))) return []
  return readFeed(sb, { before })
}

export async function consent(form: FormData) {
  const authorizationId = String(form.get('authorization_id'))
  const { sb, userId } = await requireUser(`/oauth/consent?authorization_id=${encodeURIComponent(authorizationId)}`)
  if (form.get('decision') !== 'approve') {
    const { data, error } = await sb.auth.oauth.denyAuthorization(authorizationId, { skipBrowserRedirect: true })
    if (error) throw new Error(error.message)
    redirect(data.redirect_url)
  }
  const { data: details, error: e1 } = await sb.auth.oauth.getAuthorizationDetails(authorizationId)
  if (e1) throw new Error(e1.message)
  if (!('authorization_id' in details)) redirect(details.redirect_url)
  // grant を先に保存する。RLS により自分の Account にしか紐付けられない
  const { error: e2 } = await sb.from('oauth_grant')
    .upsert({ user_id: userId, client_id: details.client.id, account_id: String(form.get('account_id')) })
  if (e2) throw new Error(e2.message)
  const { data, error } = await sb.auth.oauth.approveAuthorization(authorizationId, { skipBrowserRedirect: true })
  if (error) throw new Error(error.message)
  redirect(data.redirect_url)
}

// この端末の Push 購読を、選択中の Account 宛ての通知に紐付ける（別の Account に紐付いていれば付け替える）
export async function savePush(sub: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }) {
  const { sb, store, userId } = await requireUser('/accounts')
  const account_id = store.get(ACCOUNT_COOKIE)?.value
  if (!account_id) throw new Error('select an account first')
  const { endpoint, keys } = sub
  if (typeof endpoint !== 'string' || !endpoint.startsWith('https://') || typeof keys?.p256dh !== 'string' || typeof keys.auth !== 'string') {
    throw new Error('invalid subscription')
  }
  const { error } = await sb.from('push_subscription')
    .upsert({ endpoint, user_id: userId, account_id, keys: { p256dh: keys.p256dh, auth: keys.auth } })
  if (error) throw new Error(error.message)
}

export async function deletePush(endpoint: string) {
  const { sb } = await requireUser('/accounts')
  await sb.from('push_subscription').delete().eq('endpoint', endpoint)
}
