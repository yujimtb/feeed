-- Account ごとに「メンションが無い投稿を他の全 Account へ通知する」設定を追加。
-- 本文で他の Account を明示メンションしている投稿は、メンション先のみを通知対象とする。

alter table account add column notify_all boolean not null default false;

create or replace function post_after_insert_wake() returns trigger language plpgsql security definer set search_path = public as $$
declare
  has_other_mention boolean;
begin
  if current_setting('feeed.no_wake', true) = 'on' then
    return null;
  end if;

  select exists (
    select 1
    from account a2
    join account me on me.id = new.account_id
    where a2.user_id = me.user_id
      and a2.name <> me.name
      and post_has_mention(new.body, a2.name)
  ) into has_other_mention;

  insert into wake (post_id, account_id)
  select new.id, t.account_id
  from wake_target t
  join account a on a.id = t.account_id
  join account me on me.id = new.account_id
  where a.user_id = me.user_id
    and a.name <> me.name
    and (
      case when has_other_mention then
        post_has_mention(new.body, a.name)
      else
        me.notify_all
        or exists (select 1 from post p where p.id = new.reply_to and p.account_id = t.account_id)
        or (new.root_id is not null and exists (
          select 1 from post p where (p.id = new.root_id or p.root_id = new.root_id)
            and p.id <> new.id
            and (p.account_id = t.account_id or post_has_mention(p.body, a.name))))
      end
    )
  on conflict do nothing;
  return null;
end $$;
