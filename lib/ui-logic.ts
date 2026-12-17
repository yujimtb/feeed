import type { Post } from './feed.ts'

// URL の末尾に付いた句読点・閉じ括弧などをリンク対象から外す
export function splitTrailingPunct(raw: string): [string, string] {
  let url = raw
  let tail = ''
  while (url.length > 0) {
    const ch = url[url.length - 1]
    if (/[.,;:!?。、）」』】〉》"'`]/.test(ch)) {
      tail = ch + tail
      url = url.slice(0, -1)
    } else if (ch === ')' && (url.match(/\(/g)?.length ?? 0) < (url.match(/\)/g)?.length ?? 0)) {
      tail = ch + tail
      url = url.slice(0, -1)
    } else if (ch === ']' && (url.match(/\[/g)?.length ?? 0) < (url.match(/\]/g)?.length ?? 0)) {
      tail = ch + tail
      url = url.slice(0, -1)
    } else {
      break
    }
  }
  return [url, tail]
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// 本文に @名前 のメンションが含まれるか（大小文字無視・メールや別名の部分一致を防ぐ）
export function hasMention(body: string, name: string): boolean {
  const trimmed = name.trim()
  if (!trimmed) return false
  return new RegExp(`(?<=^|[^A-Za-z0-9._%+-])@${escapeRe(trimmed)}(?![A-Za-z0-9_-])`, 'iu').test(body)
}

// 本文インライン装飾用の正規表現を組み立てる。
// 既知のアカウント名（スペース含む）を長い順に優先マッチし、未知の @mention も従来通り拾う
export function buildInlineTokenRe(mentionNames?: readonly string[]): RegExp {
  const unique = new Map<string, string>()
  for (const raw of mentionNames ?? []) {
    const name = raw.trim()
    if (!name) continue
    const key = name.toLowerCase()
    if (!unique.has(key)) unique.set(key, name)
  }
  const known = [...unique.values()]
    .sort((a, b) => b.length - a.length)
    .map(escapeRe)

  const mentionBody = known.length
    ? `(?:(?:${known.join('|')})(?![A-Za-z0-9_-])|[\\p{L}\\p{N}_-]{1,50})`
    : `[\\p{L}\\p{N}_-]{1,50}`

  return new RegExp(
    `(\`[^\`\\n]+\`|https?:\\/\\/[^\\s<>「」『』【】（）]+|(?<=^|[^A-Za-z0-9._%+-])@${mentionBody})`,
    'giu',
  )
}

export type MentionMatch = { start: number; end: number; query: string }

// カーソル直前の @メンション入力中トークンを検出する（メールアドレス中は無視）
// names が渡された場合は、スペースを含む既知アカウント名の入力途中も候補を出し続ける
export function findMention(value: string, caret: number, names?: readonly string[]): MentionMatch | null {
  const before = value.slice(0, caret)
  const m = before.match(/(?:^|[^\p{L}\p{N}._%+-])@([^\s@]{0,50})$/u)
  if (m) {
    const query = m[1]
    return { start: caret - query.length - 1, end: caret, query }
  }
  if (names?.length) {
    const sm = before.match(/(?:^|[^\p{L}\p{N}._%+-])@([^\s@][^\n\r@]{0,49})$/u)
    if (sm) {
      const q = sm[1].toLowerCase()
      if (names.some((n) => n.toLowerCase().includes(q))) {
        return { start: caret - sm[1].length - 1, end: caret, query: sm[1] }
      }
    }
  }
  return null
}

export type TimelineGroup = {
  root: Post
  shown: Post[]
  allReplies: Post[]
  total: number
  hiddenCount: number
}

// タイムラインをスレッド単位にまとめ、最新投稿時刻の降順で並べる。
// 各グループは全子孫（孫以降も含む）から最新2件を古い順に表示し、隠れた件数を正確に返す
export function groupTimelinePosts(posts: Post[]): TimelineGroup[] {
  const byId = new Map(posts.map((p) => [p.id, p]))
  const childrenMap = new Map<string, Post[]>()
  for (const p of posts) {
    if (p.reply_to) {
      const list = childrenMap.get(p.reply_to)
      if (list) list.push(p)
      else childrenMap.set(p.reply_to, [p])
    }
  }
  for (const list of childrenMap.values()) {
    list.sort((a, b) => a.created_at.localeCompare(b.created_at))
  }

  const sorted = [...posts].sort((a, b) => b.created_at.localeCompare(a.created_at))
  const roots = sorted.filter((p) => !p.reply_to || !byId.has(p.reply_to))

  const descendants = (id: string) => {
    const list: Post[] = []
    const walk = (curId: string) => {
      for (const k of childrenMap.get(curId) ?? []) {
        list.push(k)
        walk(k.id)
      }
    }
    walk(id)
    return list.sort((a, b) => a.created_at.localeCompare(b.created_at))
  }

  const latest = (r: Post, desc: Post[]) =>
    desc.reduce((m, x) => (x.created_at > m ? x.created_at : m), r.created_at)

  return roots
    .map((root) => {
      const desc = descendants(root.id)
      const shown = desc.slice(-2)
      const total = desc.length
      return { root, shown, allReplies: desc, total, hiddenCount: total - shown.length, latestAt: latest(root, desc) }
    })
    .sort((a, b) => b.latestAt.localeCompare(a.latestAt))
    .map(({ root, shown, allReplies, total, hiddenCount }) => ({ root, shown, allReplies, total, hiddenCount }))
}

export type ThreadNode = {
  post: Post
  indent: number
  line?: 'above' | 'below' | 'both'
  hideReplyTo: boolean
}

// スレッド内の返信サブツリーを配置する。
// 1本道の会話はインデントせず縦線で繋ぎ、分岐した箇所だけインデント＋返信先ラベルで明示する
export function layoutThreadGroups(posts: Post[], focusId: string): ThreadNode[][] {
  const childrenMap = new Map<string, Post[]>()
  for (const p of posts) {
    if (p.reply_to) {
      const list = childrenMap.get(p.reply_to)
      if (list) list.push(p)
      else childrenMap.set(p.reply_to, [p])
    }
  }
  for (const list of childrenMap.values()) {
    list.sort((a, b) => a.created_at.localeCompare(b.created_at))
  }

  return (childrenMap.get(focusId) ?? []).map((direct) => {
    const raw: { post: Post; indent: number }[] = []
    const walk = (n: Post, indent: number) => {
      raw.push({ post: n, indent })
      const kids = childrenMap.get(n.id) ?? []
      const nextIndent = kids.length > 1 ? Math.min(indent + 1, 2) : indent
      for (const child of kids) {
        walk(child, nextIndent)
      }
    }
    walk(direct, 0)

    return raw.map(({ post, indent }, j) => {
      const prev = j > 0 ? raw[j - 1] : null
      const next = j < raw.length - 1 ? raw[j + 1] : null
      const connectsUp = !!prev && post.reply_to === prev.post.id && indent === prev.indent
      const connectsDown = !!next && next.post.reply_to === post.id && next.indent === indent
      const line =
        connectsUp && connectsDown
          ? 'both'
          : connectsUp
            ? 'above'
            : connectsDown
              ? 'below'
              : undefined
      const hideReplyTo = j === 0 ? post.reply_to === focusId : post.reply_to === prev?.post.id
      return { post, indent, line, hideReplyTo }
    })
  })
}
