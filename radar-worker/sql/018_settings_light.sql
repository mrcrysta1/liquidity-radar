-- Settings sync, light reads and merged writes (free-tier egress).
--
-- user_settings.data (003_user_settings.sql) holds every synced key of a user
-- in one jsonb: the theme and chart preferences (a few KB) next to drawings,
-- Pine scripts, self-learning models and paper-trade records (tens of KB to
-- 1 MB). The website pulled the whole row at every boot and sign-in, which is
-- part of what spent the project's 5 GB/month data-out quota (HTTP 402).
--
-- Two helpers let the client (liquidity-radar-react/src/features/auth/sync.ts)
-- read only the keys it needs and write without clobbering the rest:
--
--   user_settings_light(keys)              the caller's row reduced to `keys`
--   user_settings_merge(patch, drop_keys, at)  upsert: data = (data - drop_keys) || patch
--
-- Both run as the caller (security invoker) under the existing row-level
-- security, so a user still reaches only their own row; anon gets nothing.
-- The client falls back to the whole-row select / upsert when these are not
-- installed (PostgREST "function not found"), so applying this file is a
-- saving, not a requirement. Safe to run again.
--
-- Run in the Supabase SQL editor (or with scripts/apply-sql.mjs).

create or replace function user_settings_light(keys text[])
returns table (data jsonb, updated_at timestamptz)
language sql
stable
security invoker
set search_path = public
as $$
  select
    coalesce(
      (select jsonb_object_agg(e.key, e.value) from jsonb_each(s.data) e where e.key = any (keys)),
      '{}'::jsonb
    ) as data,
    s.updated_at
  from user_settings s
  where s.user_id = auth.uid();
$$;

create or replace function user_settings_merge(patch jsonb, drop_keys text[] default '{}', at timestamptz default now())
returns void
language sql
security invoker
set search_path = public
as $$
  insert into user_settings (user_id, data, updated_at)
  values (auth.uid(), coalesce(patch, '{}'::jsonb), coalesce(at, now()))
  on conflict (user_id) do update
    set data = (user_settings.data - coalesce(drop_keys, '{}'::text[])) || coalesce(excluded.data, '{}'::jsonb),
        updated_at = excluded.updated_at;
$$;

revoke all on function user_settings_light(text[]) from public, anon;
revoke all on function user_settings_merge(jsonb, text[], timestamptz) from public, anon;
grant execute on function user_settings_light(text[]) to authenticated;
grant execute on function user_settings_merge(jsonb, text[], timestamptz) to authenticated;

-- Let PostgREST pick the new functions up at once.
notify pgrst, 'reload schema';
