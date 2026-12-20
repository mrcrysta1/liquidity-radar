-- Order-flow recorder (src/bot/orderflow.ts): one narrow row per market per
-- 4h bar with the order-flow features Binance does NOT keep a history of, so a
-- model can learn from them later. Recorded from 2026-12-20 on; data
-- collection only, nothing trades on it. Safe to run again (IF NOT EXISTS).
--
-- What is NOT here, because it can be downloaded for any past bar: OHLCV,
-- taker buy/sell volume and CVD (klines), funding (fundingRate), premium-index
-- klines. Averages are over the samples taken in the bar (n_spot / n_fut);
-- a band whose depth the REST book did not reach is left out of its average.
-- A null means the source was not reachable, never zero.
--
--   bar_open      the 4h bar's open time (as the kline's open time)
--   n_spot/n_fut  spot / futures samples taken in the bar (8 when complete)
--   sb_bid05 .. sb_ask2   spot resting USD within ±0.5 / 1 / 2 % of mid (avg)
--   sb_spread_bp  spot best bid-ask spread, basis points (avg)
--   sb_imb1_last  spot (bid - ask) / (bid + ask) within ±1 % at the last sample
--   tr_usd, tr_span_s     spot aggTrades seen by the samples (each sample reads
--                 the latest 1000, deduplicated): notional and seconds covered
--   wh_buy_usd, wh_sell_usd, wh_n   of those, trades at or above the market's
--                 fixed whale size (orderflow.ts WHALE_USD), by taker side
--   fb_bid01 .. fb_ask025 USD-M perp resting USD within ±0.1 / 0.25 % (avg)
--   fb_spread_bp  perp spread, bp (avg)
--   oi_usd        perp open interest × mark price at the last sample
--   premium_bp    (mark - index) / index, bp (avg)
--   ls_ratio      global long/short account ratio, 5m (avg; Binance keeps 30 days)
--   liq_long_usd, liq_short_usd, liq_n   forced orders on !forceOrder@arr (long =
--                 a long liquidated, a SELL order); the stream sends at most one
--                 per market per second, so a floor, not a total
--   liq_cover     fraction of the bar the liquidation stream was connected
--
-- Size: 24 markets × 6 bars a day = 144 rows a day, ~200 bytes each with the
-- primary key → ~30 KB a day, ~10 MB a year.
--
-- PRIVATE: row level security on and NO policy, and the anon / authenticated
-- roles lose select (013_bot_private.sql style). The website never reads it
-- (Supabase egress); the bot writes as the table owner, research reads with
-- DATABASE_URL. ROLLBACK: drop table if exists orderflow_bars;

create table if not exists orderflow_bars (
  symbol        text        not null,
  bar_open      timestamptz not null,
  n_spot        smallint    not null default 0,
  n_fut         smallint    not null default 0,
  sb_bid05      real,
  sb_ask05      real,
  sb_bid1       real,
  sb_ask1       real,
  sb_bid2       real,
  sb_ask2       real,
  sb_spread_bp  real,
  sb_imb1_last  real,
  tr_usd        real,
  tr_span_s     real,
  wh_buy_usd    real,
  wh_sell_usd   real,
  wh_n          integer,
  fb_bid01      real,
  fb_ask01      real,
  fb_bid025     real,
  fb_ask025     real,
  fb_spread_bp  real,
  oi_usd        real,
  premium_bp    real,
  ls_ratio      real,
  liq_long_usd  real,
  liq_short_usd real,
  liq_n         integer,
  liq_cover     real,
  primary key (symbol, bar_open)
);

alter table orderflow_bars enable row level security;
drop policy if exists "public read" on orderflow_bars;

do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on orderflow_bars from %I', r);
    end if;
  end loop;
end $$;
