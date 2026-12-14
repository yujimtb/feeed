import { isWakeSecret, runWakes } from '@/lib/wake'

// pg_cron が1分おきに呼ぶ、起床の送り直し（supabase/migrations/20261214000001_wake_cron.sql）
export const maxDuration = 60

export async function POST(req: Request) {
  if (!isWakeSecret(req.headers.get('authorization'))) return new Response('forbidden', { status: 403 })
  try {
    return Response.json(await runWakes())
  } catch (e) {
    console.error('wake run failed', (e as Error).message)
    return Response.json({ error: (e as Error).message }, { status: 500 })
  }
}
