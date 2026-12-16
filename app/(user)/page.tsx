import { readFeed } from '@/lib/feed'
import { currentAccount, listAccounts, requireUser } from '@/lib/supabase'
import { Feed } from './Feed'

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; search?: string }>
}) {
  const [{ tab, search }, { sb, store }] = await Promise.all([searchParams, requireUser('/')])
  const [account, accounts, posts] = await Promise.all([
    currentAccount(sb, store),
    listAccounts(sb),
    readFeed(sb),
  ])
  return (
    <Feed
      posts={posts}
      viewer={account}
      accounts={accounts}
      initialTab={tab === 'mentions' && account ? 'mentions' : 'all'}
      initialSearchOpen={search === '1'}
    />
  )
}
