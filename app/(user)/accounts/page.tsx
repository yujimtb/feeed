import { logout, selectAccount } from '../../actions'
import { VAPID_PUBLIC_KEY } from '@/lib/push'
import { currentAccount, listAccounts, requireUser } from '@/lib/supabase'
import { Avatar, KindBadge } from '../../ui/Avatar'
import { Shell } from '../../ui/Shell'
import { AvatarForm } from './AvatarForm'
import { CreateAccountForm } from './CreateAccountForm'
import { NotifyAllToggle } from './NotifyAllToggle'
import { PushToggle } from './PushToggle'

export default async function Accounts() {
  const { sb, store } = await requireUser('/accounts')
  const [current, accounts, { data: pushData }] = await Promise.all([
    currentAccount(sb, store),
    listAccounts(sb),
    sb.from('push_subscription').select('endpoint, account_id'),
  ])

  const nameById = new Map(accounts.map((a) => [a.id, a.name]))
  const subscriptions = (pushData ?? []).map((r) => ({
    endpoint: r.endpoint as string,
    accountId: r.account_id as string,
    accountName: nameById.get(r.account_id as string) ?? '不明なAccount',
  }))

  return (
    <Shell title="Account" back="/" viewer={current} accounts={accounts} accountHref="/accounts" base="">
      <section className="acct-section" aria-label="Account一覧">
        {accounts.length === 0 ? (
          <p className="acct-hint">まずは下のフォームから Account を作成してください。</p>
        ) : (
          accounts.map((a) => {
            const isCurrent = a.id === current?.id
            return (
              <div className={`acct-card${isCurrent ? ' is-current' : ''}`} key={a.id}>
                <div className="acct-card-top">
                  <Avatar name={a.name} kind={a.kind} src={a.avatar_url} size={46} />
                  <div className="acct-id">
                    <span className="name">{a.name}</span>
                    <KindBadge kind={a.kind} />
                    {isCurrent && <span className="sel-chip">選択中</span>}
                  </div>
                  {!isCurrent && (
                    <form action={selectAccount} className="acct-select-form">
                      <input type="hidden" name="account_id" value={a.id} />
                      <button className="btn-pill">このAccountで操作</button>
                    </form>
                  )}
                </div>

                <div className="acct-card-foot">
                  <AvatarForm accountId={a.id} hasAvatar={!!a.avatar_url} />
                  <NotifyAllToggle accountId={a.id} accountName={a.name} initial={a.notify_all} />
                </div>

                {isCurrent && VAPID_PUBLIC_KEY && (
                  <div className="acct-card-push">
                    <PushToggle
                      vapidKey={VAPID_PUBLIC_KEY}
                      currentAccount={{ id: a.id, name: a.name }}
                      subscriptions={subscriptions}
                    />
                  </div>
                )}
              </div>
            )
          })
        )}
      </section>

      <CreateAccountForm />

      <form action={logout} className="acct-logout">
        <button type="submit">ログアウト</button>
      </form>
    </Shell>
  )
}
