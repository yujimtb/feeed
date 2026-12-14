-- 起床の見張りを1分おきに回す。DB の中だけで動き、Vercel は呼ばない
select cron.schedule('feeed-wake-watchdog', '* * * * *', $$ select public.wake_watchdog() $$);
