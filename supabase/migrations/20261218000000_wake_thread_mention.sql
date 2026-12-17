-- Slack のメンション仕様に合わせ、メンション付きの投稿を含むスレッドへの返信でも
-- メンションされていた Account に起床待ち（wake）を作る。
-- 併せて @Muse が @Museum に誤一致しないよう名前の境界も判定する。

create or replace function post_has_mention(p_body text, p_name text) returns boolean
language sql immutable as $$
  select length(trim(p_name)) > 0
    and p_body ~* (
      '(^|[^A-Za-z0-9._%+-])@'
      || regexp_replace(trim(p_name), '([.^$*+?()\[\]{}|\\-])', '\\\1', 'g')
      || '($|[^A-Za-z0-9_-])'
    )
$$;

create or replace function post_after_insert_wake() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if current_setting('feeed.no_wake', true) = 'on' then
    return null;
  end if;
  insert into wake (post_id, account_id)
  select new.id, t.account_id
  from wake_target t
  join account a on a.id = t.account_id
  join account me on me.id = new.account_id
  where a.user_id = me.user_id and a.name <> me.name
    and (post_has_mention(new.body, a.name)
      or exists (select 1 from post p where p.id = new.reply_to and p.account_id = t.account_id)
      or (new.root_id is not null and exists (
        select 1 from post p where (p.id = new.root_id or p.root_id = new.root_id)
          and p.id <> new.id
          and (p.account_id = t.account_id or post_has_mention(p.body, a.name)))))
  on conflict do nothing;
  return null;
end $$;
