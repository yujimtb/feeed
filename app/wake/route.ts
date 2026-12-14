import { bearer, runWakes, wakeEnabled } from '@/lib/wake'

// pg_cron が1分おきに呼ぶ、起床の送り直し（supabase/migrations/20261214000003_wake_watchdog_cron.sql）。
// 秘密値は Vault にしかないので、ここでは比べずに DB に渡す。違えば DB が forbidden を返す
export const maxDuration = 60

export async function POST(req: Request) {
  const secret = bearer(req.headers.get('authorization'))
  if (!wakeEnabled() || secret.length < 32) return new Response('forbidden', { status: 403 })
  try {
    return Response.json(await runWakes(secret))
  } catch (e) {
    const message = (e as Error).message
    if (/forbidden/.test(message)) return new Response('forbidden', { status: 403 })
    console.error('wake run failed', message)
    return Response.json({ error: message }, { status: 500 })
  }
}
