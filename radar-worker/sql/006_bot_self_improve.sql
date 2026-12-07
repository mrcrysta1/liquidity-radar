-- Trading bot self-improvement: every champion/challenger comparison with its
-- significance test, the live-performance guard per symbol and side, per-run
-- summaries, and why each shadow trade was not taken.
-- Run after 005_bot_learning.sql (the bot workflow applies it before every
-- run). Safe to run again: everything is IF NOT EXISTS.

-- Which predictor implementation a stored model is (src/bot/predictor.ts).
alter table bot_models add column if not exists predictor text not null default 'mlp';

-- Shadow trades now also cover setups blocked by risk limits, cooldown or caps,
-- not only by the model's verdict. reject_kind says which:
--   model — EV below the bar / no proven edge;  risk — the account or a limit
--   said no (the strategy would have traded it);  setup — R:R or cost rule.
alter table bot_shadow_trades add column if not exists reject_kind text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'bot_shadow_reject_kind_check') then
    alter table bot_shadow_trades add constraint bot_shadow_reject_kind_check check (reject_kind in ('model', 'risk', 'setup'));
  end if;
end $$;
create index if not exists bot_shadow_closed on bot_shadow_trades (symbol, side, closed_at) where status = 'closed';
create index if not exists bot_trades_closed on bot_trades (symbol, side, closed_at) where status = 'closed';

-- How the calibration row was fitted ('sgd' = one online step per trade,
-- 'platt' = batch refit on recent outcomes), and on which model's outcomes.
alter table bot_calibration add column if not exists method   text not null default 'sgd';
alter table bot_calibration add column if not exists model_id bigint;

-- One row per challenger trained: both scores on the same held-out rows and
-- the paired block-bootstrap verdict.
create table if not exists bot_model_evals (
  id             bigserial primary key,
  t              timestamptz not null default now(),
  symbol         text        not null,
  interval       text        not null,
  challenger_id  bigint      references bot_models (id),
  champion_id    bigint      references bot_models (id),
  trigger        text,
  promoted       boolean     not null,
  reason         text,
  n_rows         integer,
  fair           boolean,                 -- scored only on rows the champion never trained on
  challenger     jsonb,                   -- Score: n, logLoss, trades, expectancyR, winRate
  champion       jsonb,
  test           jsonb                    -- PairedTest: meanDiff, pBetter, lo, hi, dm, block
);
create index if not exists bot_model_evals_symbol on bot_model_evals (symbol, interval, t desc);

-- Live-performance guard per symbol and side: active, reduced size or paused.
create table if not exists bot_guard (
  symbol          text     not null,
  side            smallint not null check (side in (-1, 1)),
  mode            text     not null check (mode in ('active', 'reduced', 'paused')),
  size_mult       double precision not null,
  n               integer  not null default 0,
  live_exp_r      double precision,
  backtest_exp_r  double precision,
  drift_z         double precision,
  reason          text,
  since           timestamptz not null,
  eval_from       timestamptz not null,
  updated         timestamptz not null default now(),
  primary key (symbol, side)
);

-- One row per bot run (a GitHub Actions job), updated hourly and at the end.
create table if not exists bot_run_summaries (
  run_id      text primary key,
  started_at  timestamptz not null,
  updated_at  timestamptz not null default now(),
  ended_at    timestamptz,
  summary     jsonb not null
);
create index if not exists bot_run_summaries_t on bot_run_summaries (started_at desc);

-- Same access as 002/005: the Neural Net page reads with the anon key.
do $$
declare t text;
begin
  foreach t in array array['bot_model_evals', 'bot_guard', 'bot_run_summaries'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists "public read" on %I', t);
    execute format('create policy "public read" on %I for select to anon using (true)', t);
  end loop;
end $$;
