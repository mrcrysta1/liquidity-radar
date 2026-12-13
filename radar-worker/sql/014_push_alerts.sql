-- Background push alerts (radar-worker/src/push.ts, `npm run push`): the
-- alerts a signed-in user sets in the app reach their phone as a push
-- notification while the app is closed.
-- Run once in the Supabase SQL editor (after 003_user_settings.sql). Safe to
-- run again: tables are created if missing, policies dropped and re-created.
--
-- The alert rules themselves are NOT copied here: the account sync already
-- saves them in user_settings.data->>'lr_alerts_v1' (003), and the evaluator
-- reads that key with the service-role key. These tables hold only:
--   push_devices      each phone's Firebase Cloud Messaging token, per user
--   push_alert_state  what the evaluator remembers per rule (last price and
--                     state for crossings/edges, last fire for cooldowns)
--   push_meta         the always-on evaluator's heartbeat
--
-- Row-level security: a signed-in user can add, see, update and remove only
-- their own devices, and read (not write) their own alert state (the app
-- marks alerts the server fired). The anon key reads nothing. The evaluator
-- uses the service-role key, which RLS does not apply to.
--
-- ROLLBACK: drop function if exists register_push_device(text, text, text);
--           drop table if exists push_meta, push_alert_state, push_devices;

create table if not exists push_devices (
  fcm_token    text primary key,
  user_id      uuid        not null references auth.users (id) on delete cascade,
  platform     text        not null default 'android',
  app_version  text,
  enabled      boolean     not null default true,
  created_at   timestamptz not null default now(),
  last_seen    timestamptz not null default now()
);
create index if not exists push_devices_user on push_devices (user_id);

alter table push_devices enable row level security;

drop policy if exists "own devices: read" on push_devices;
drop policy if exists "own devices: insert" on push_devices;
drop policy if exists "own devices: update" on push_devices;
drop policy if exists "own devices: delete" on push_devices;

create policy "own devices: read" on push_devices
  for select to authenticated using (auth.uid() = user_id);
create policy "own devices: insert" on push_devices
  for insert to authenticated with check (auth.uid() = user_id);
create policy "own devices: update" on push_devices
  for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own devices: delete" on push_devices
  for delete to authenticated using (auth.uid() = user_id);

grant select, insert, update, delete on push_devices to authenticated;
revoke all on push_devices from anon;

-- A phone's token belongs to whoever signed in on it last. A plain upsert
-- cannot move a token from another account (RLS hides that row), so the app
-- registers through this function: it removes the token from any other
-- account and saves it for the caller.
create or replace function register_push_device(p_token text, p_platform text default 'android', p_app_version text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'sign in first';
  end if;
  if p_token is null or length(p_token) < 20 or length(p_token) > 4096 then
    raise exception 'bad token';
  end if;
  delete from push_devices where fcm_token = p_token and user_id <> auth.uid();
  insert into push_devices (fcm_token, user_id, platform, app_version, enabled, last_seen)
  values (p_token, auth.uid(), coalesce(left(p_platform, 20), 'android'), left(p_app_version, 40), true, now())
  on conflict (fcm_token) do update
    set platform = excluded.platform, app_version = excluded.app_version, enabled = true, last_seen = now();
end;
$$;

revoke all on function register_push_device(text, text, text) from public;
revoke all on function register_push_device(text, text, text) from anon;
grant execute on function register_push_device(text, text, text) to authenticated;

create table if not exists push_alert_state (
  user_id          uuid        not null references auth.users (id) on delete cascade,
  alert_id         text        not null,
  sym              text,
  last_price       double precision,
  last_state       boolean,
  last_bar         bigint,
  last_checked_at  timestamptz,
  last_fired_at    timestamptz,
  last_message     text,
  fire_count       integer     not null default 0,
  ack_count        integer,
  updated_at       timestamptz not null default now(),
  primary key (user_id, alert_id)
);

alter table push_alert_state enable row level security;

drop policy if exists "own alert state: read" on push_alert_state;
create policy "own alert state: read" on push_alert_state
  for select to authenticated using (auth.uid() = user_id);

grant select on push_alert_state to authenticated;
revoke insert, update, delete on push_alert_state from authenticated;
revoke all on push_alert_state from anon;

create table if not exists push_meta (
  key         text primary key,
  value       jsonb,
  updated_at  timestamptz not null default now()
);

alter table push_meta enable row level security;
revoke all on push_meta from anon, authenticated;
