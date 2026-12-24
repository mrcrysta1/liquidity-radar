-- Background alerts for the website and desktop browsers (Web Push), next to
-- the Android phones in push_devices (014): each browser that turned
-- "Background alerts" on saves its push subscription here, and the evaluator
-- (radar-worker/src/push/webpush.ts) sends fired rules to it while no tab is
-- open.
-- Run once in the Supabase SQL editor (after 014_push_alerts.sql). Safe to
-- run again: the table is created if missing, policies dropped and re-created.
--
--   push_web_subscriptions  one row per browser subscription: the push
--                           service endpoint and the two keys the browser
--                           made (p256dh, auth), owned by the signed-in user
--
-- Row-level security: a signed-in user sees, updates and removes only their
-- own subscriptions (the app deletes its row when alerts are turned off). The
-- anon key reads nothing. The evaluator uses the service-role key, which RLS
-- does not apply to.
--
-- ROLLBACK: drop function if exists register_web_push(text, text, text, text);
--           drop table if exists push_web_subscriptions;

create table if not exists push_web_subscriptions (
  endpoint     text primary key,
  user_id      uuid        not null references auth.users (id) on delete cascade,
  p256dh       text        not null,
  auth         text        not null,
  ua           text,
  enabled      boolean     not null default true,
  created_at   timestamptz not null default now(),
  last_seen    timestamptz not null default now()
);
create index if not exists push_web_subscriptions_user on push_web_subscriptions (user_id);

alter table push_web_subscriptions enable row level security;

drop policy if exists "own web push: read" on push_web_subscriptions;
drop policy if exists "own web push: insert" on push_web_subscriptions;
drop policy if exists "own web push: update" on push_web_subscriptions;
drop policy if exists "own web push: delete" on push_web_subscriptions;

create policy "own web push: read" on push_web_subscriptions
  for select to authenticated using (auth.uid() = user_id);
create policy "own web push: insert" on push_web_subscriptions
  for insert to authenticated with check (auth.uid() = user_id);
create policy "own web push: update" on push_web_subscriptions
  for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own web push: delete" on push_web_subscriptions
  for delete to authenticated using (auth.uid() = user_id);

grant select, insert, update, delete on push_web_subscriptions to authenticated;
revoke all on push_web_subscriptions from anon;

-- A browser's subscription belongs to whoever signed in on it last. A plain
-- upsert cannot move it from another account (RLS hides that row), so the
-- app registers through this function, like register_push_device (014): it
-- removes the endpoint from any other account and saves it for the caller.
create or replace function register_web_push(p_endpoint text, p_p256dh text, p_auth text, p_ua text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'sign in first';
  end if;
  if p_endpoint is null or p_endpoint not like 'https://%' or length(p_endpoint) < 20 or length(p_endpoint) > 2048 then
    raise exception 'bad endpoint';
  end if;
  if p_p256dh is null or length(p_p256dh) < 60 or length(p_p256dh) > 200
     or p_auth is null or length(p_auth) < 10 or length(p_auth) > 100 then
    raise exception 'bad keys';
  end if;
  delete from push_web_subscriptions where endpoint = p_endpoint and user_id <> auth.uid();
  insert into push_web_subscriptions (endpoint, user_id, p256dh, auth, ua, enabled, last_seen)
  values (p_endpoint, auth.uid(), p_p256dh, p_auth, left(p_ua, 200), true, now())
  on conflict (endpoint) do update
    set p256dh = excluded.p256dh, auth = excluded.auth, ua = excluded.ua, enabled = true, last_seen = now();
end;
$$;

revoke all on function register_web_push(text, text, text, text) from public;
revoke all on function register_web_push(text, text, text, text) from anon;
grant execute on function register_web_push(text, text, text, text) to authenticated;
