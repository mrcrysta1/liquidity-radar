// REST market-data polling loops. Faithful extraction of the engine's
// fetchTickers / fetchKlines / fetchOB / fetchFR / fetchOI / fetchFG /
// fetchWhales: endpoint calls, response parsing, market-state writes and
// cache/store updates live here. Every rendering/UI side effect is
// delegated through the hooks wired by the engine via wireMarketHooks()
// (the same pattern as userActions), so the engine stays pure orchestration.
import { binancePerpOf, isInstrument } from '../constants/instruments'
import { candlesTag, futuresSymbolOf, perUnitOi, perUnitPremium, symbolScoped } from './symbolScope'
import { perpKlines } from './perpData'
import { refreshSpotBasis, spotBasis } from './spotGold'
import { yahooCandles } from './yahoo'
import { isSynthetic, parseSynthetic, synthesize } from './syntheticSymbol'
import { jget } from '../api/client'
import { cooldownLeft } from '../api/rateLimit'
import { fearGreed } from './fearGreed'
import { tradeTape } from './tradeTape'
import { state } from './store'
import {
  md,
  mdCache,
  mdCacheGet,
  mdCachePut,
  mdDebug,
  mdStoreCandles,
  mdStoreOB,
  mdSym,
  mdTf,
  mdTradeAge,
} from './market'
import type { CandleFlat } from './market'
import { DEFAULT_TF, createFolder, mainFolder, mergeOlderPage, mergeReload, resample, tfDef } from './timeframe'
import type { Folder } from './timeframe'
import {
  fetchKlinesChain,
  fetchPerpKlinesChain,
  klineStreamLive,
  setKlineFeed,
  tickerChain,
  tickerFeed,
} from './failover'
import type { KlineReq } from './failover'
import type { ChainResult } from './providerChain'
import { candleStoreGet, candleStoreKey, candleStorePut } from './candleStore'
import { chartRoute, routeOf } from './priceSource'
import type { PriceRoute } from './priceRoute'

/**
 * The main chart's series key: SYMBOL|tf, plus |perp while it shows the
 * perpetual (services/priceSource) — every cache, stored copy, dedupe and
 * retry keyed on it keeps spot and perp bars apart.
 */
function seriesKey(sym: string, tf: string, route: PriceRoute = routeOf(sym, tf)): string {
  return candleStoreKey(String(mdSym(sym)), tf, route.source)
}

export interface MarketHooks {
  onTickers(): void
  /** Every ticker source failed; the last good set is still on screen. */
  onTickersStale?(): void
  onKlines(): void
  onKlineCache(): void
  onKlineFail(): void
  onFR(): void
  onFRfail(): void
  onOI(): void
  onOIfail(): void
  onFG(): void
  onFGfail(): void
  onWhales(): void
}

let hooks: MarketHooks | null = null

export function wireMarketHooks(h: MarketHooks): void {
  hooks = h
}

export async function fetchTickers(): Promise<void> {
  try {
    // Binance first, as always; Bybit then OKX only if it fails.
    const r = await tickerChain.get()
    if (r.freshness === 'STALE' || r.freshness === 'OFFLINE') {
      // Every venue failed. What is on screen is the last good set — keep it
      // (the live stream may be updating the focused coin) and say so.
      tickerFeed.freshness = r.freshness
      tickerFeed.name = r.name
      tickerFeed.ts = r.ts
      hooks!.onTickersStale?.()
      console.warn('tickers', r.error)
      return
    }
    // The focused coin's row is live from the trade tape; a snapshot that is
    // already seconds old must not step its price back (nor drop the 24h
    // `open` the tape recomputes the change from). Merge stats, keep the price.
    const live = mdTradeAge() < 15_000 ? state.symbol : null
    // On the perpetual (services/priceSource) the focused coin's row is the
    // perp's own ticker stream; a spot snapshot would step it onto spot.
    const perpSym = chartRoute().source === 'perp' ? state.symbol : null
    Object.keys(r.data).forEach((sym) => {
      if (sym === perpSym && state.tickers[sym]) return
      const cur = state.tickers[sym] as (Record<string, number> & { open?: number }) | undefined
      if (sym === live && cur && cur.last > 0) {
        const d = r.data[sym] as unknown as Record<string, number | undefined>
        const merged: Record<string, number | undefined> = {
          ...cur,
          high: Math.max(d.high ?? cur.high ?? 0, cur.last),
          low: Math.min(d.low ?? cur.low ?? cur.last, cur.last),
          qvol: d.qvol ?? cur.qvol,
          trades: d.trades ?? cur.trades,
        }
        state.tickers[sym] = merged as unknown as (typeof state.tickers)[string]
        return
      }
      state.tickers[sym] = r.data[sym]
    })
    tickerFeed.freshness = r.freshness
    tickerFeed.name = r.name
    tickerFeed.ts = r.ts
    hooks!.onTickers()
  } catch (e) {
    console.warn('tickers', e)
  }
}

// Enough on first load to fill a wide screen with room to pan, then more is
// paged in as the user drags back (fetchOlderKlines).
const TARGET_CANDLES = 500
/** Older pages stop here so memory and redraw cost stay bounded. */
const MAX_KEEP = 5000
/** Aggregated candles per lazy page. */
const PAGE_CANDLES = 500
/** Where a load's candles came from; null for Yahoo-priced instruments. */
export type KlineSource = Omit<ChainResult<unknown>, 'data'> | null

async function fetchBase(
  sym: string,
  base: string,
  need: number,
  before = 0,
  req?: KlineReq,
  route?: PriceRoute,
): Promise<{ rows: CandleFlat[]; source: KlineSource }> {
  // The main chart on "Price source: Perp": the coin's perpetual, through a
  // failover chain of its own (services/failover perpKlineChain).
  if (route?.source === 'perp') {
    const { data, ...source } = await fetchPerpKlinesChain(route.sym, base, need, before, req)
    return { rows: data, source }
  }
  // Metals, energy, FX, indices and equities are priced by Yahoo, not
  // Binance. Dispatching here — the one place candles enter the app — means
  // the chart, the indicators, the ML model and the scanner all work on a
  // non-crypto instrument without any of them knowing where the bars came
  // from. Yahoo has no endTime paging, so a history request past the first
  // page simply ends; the chart stops at the loaded range instead of looping.
  // A ratio / spread (BTCUSDT/ETHUSDT) is its legs, fetched alike and joined
  // on time (services/syntheticSymbol) — so paging, resampling and the
  // compare lines all work on one without knowing.
  const synth = parseSynthetic(sym, isInstrument)
  if (synth) {
    const [a, b] = await Promise.all([
      fetchBase(synth.a, base, need, before, req),
      synth.b ? fetchBase(synth.b, base, need, before, req) : Promise.resolve(null),
    ])
    return { rows: synthesize(synth, a.rows, b ? b.rows : null), source: null }
  }
  if (isInstrument(sym)) {
    // Gold: Binance's gold perpetual (pages back like any Binance pair),
    // shifted onto the spot price (services/spotGold); Yahoo only if Binance
    // futures cannot be reached.
    const perp = binancePerpOf(sym)
    if (perp) {
      try {
        const [rows] = await Promise.all([perpKlines(perp, base, need, before), refreshSpotBasis(perp)])
        const b = spotBasis(perp)
        if (b)
          for (const r of rows) {
            r.o += b
            r.h += b
            r.l += b
            r.c += b
          }
        if (rows.length || before) return { rows, source: null }
      } catch {
        if (before) return { rows: [], source: null }
      }
    }
    if (before) return { rows: [], source: null }
    return { rows: await yahooCandles(sym, base, need), source: null }
  }
  // Binance → Bybit → OKX → last good copy (see services/failover).
  const { data, ...source } = await fetchKlinesChain(sym, base, need, before, req)
  return { rows: data, source }
}

/**
 * Load candles for any symbol/interval, resampled if the interval is not one
 * Binance serves natively, plus a folder seeded for the live socket. Shared by
 * the price-action chart and every companion chart in a multi-chart layout.
 */
/**
 * Load an explicit number of candles for a symbol/interval. Used by views that
 * need a fixed window (the liquidation heatmap asks for 720 × 1m, and so on)
 * rather than the chart's default depth.
 */
export async function loadCandleWindow(
  sym: string,
  tf: string,
  bars: number,
): Promise<CandleFlat[]> {
  const def = tfDef(tf)
  const { rows } = await fetchBase(sym, def.base, Math.max(10, bars) * def.factor)
  return resample(rows, def).slice(-bars)
}

/**
 * Up to `bars` candles of `tf` opening strictly before `before` (ms) — a
 * window anywhere in history, e.g. bar replay's lower-interval sub-bars.
 */
export async function fetchKlineRows(
  sym: string,
  tf: string,
  bars: number,
  before: number,
): Promise<CandleFlat[]> {
  const def = tfDef(tf)
  // Bar replay's sub-bars of the charted coin come from the market it charts.
  const route = sym === state.symbol ? routeOf(sym, tf) : undefined
  const { rows } = await fetchBase(sym, def.base, Math.max(1, bars) * def.factor, before - 1, undefined, route)
  return resample(rows, def).filter((r) => r.t < before)
}

export async function loadCandles(
  sym: string,
  tf: string,
  req?: KlineReq,
  route?: PriceRoute,
): Promise<{ candles: CandleFlat[]; folder: Folder; source: KlineSource }> {
  const def = tfDef(tf)
  const { rows, source } = await fetchBase(sym, def.base, TARGET_CANDLES * def.factor, 0, req, route)
  const folder = createFolder(def)
  folder.seed(rows)
  return { candles: resample(rows, def).slice(-MAX_KEEP), folder, source }
}

// ---- Lazy history ----------------------------------------------------
// Dragging the chart back past the loaded range pages in older candles, so the
// history keeps going instead of ending at a wall of empty space.
let historyKey = ''
let historyBusy = false
let historyDone = false
/**
 * Bumped by every reset, so a page started before a symbol/interval change
 * cannot, on landing, clear the busy flag of a page started after it.
 */
let historyRun = 0

function historyIdent(): string {
  return seriesKey(state.symbol, mdTf(state.tf || DEFAULT_TF))
}
/** True when there is nothing more to fetch for the current symbol/interval. */
export function historyExhausted(): boolean {
  return historyKey === historyIdent() && historyDone
}
export function resetHistory(): void {
  historyKey = historyIdent()
  historyBusy = false
  historyDone = false
  historyRun++
}

/**
 * Fetch the page of candles immediately older than the ones already loaded and
 * prepend them. Returns how many were added (0 when there are no more, the cap
 * is reached, or a fetch is already running).
 */
export async function fetchOlderKlines(): Promise<number> {
  const ident = historyIdent()
  if (ident !== historyKey) resetHistory()
  if (historyBusy || historyDone) return 0
  const oldest = state.candles[0]
  if (!oldest) return 0
  if (state.candles.length >= MAX_KEEP) {
    historyDone = true
    return 0
  }
  historyBusy = true
  const run = historyRun
  try {
    const tf = mdTf(state.tf || DEFAULT_TF)
    const def = tfDef(tf)
    // Strictly before the oldest candle we hold. On a resampled interval that
    // candle usually opens mid-bucket, so the page's last bucket is the rest
    // of it — mergeOlderPage folds the two rather than drawing it twice.
    const { rows, source } = await fetchBase(
      state.symbol,
      def.base,
      PAGE_CANDLES * def.factor,
      oldest.t - 1,
      // The user is dragging this chart back: ahead of background work, and
      // dropped unsent if the symbol/interval changes first.
      { priority: 'high', isStale: () => ident !== historyIdent() },
      routeOf(state.symbol, tf),
    )
    // Symbol/interval changed mid-flight, or the candles were reloaded (a reset)
    // and this page no longer abuts the oldest one held.
    if (ident !== historyIdent() || run !== historyRun) return 0
    // Every provider failed and this is a cached copy: not proof the history
    // has ended, so leave it retryable rather than marking it done.
    if (source && (source.freshness === 'STALE' || source.freshness === 'OFFLINE')) return 0
    // The page is trimmed rather than the array, so the count reported back is
    // exactly what was prepended and the viewport shift stays correct.
    const room = MAX_KEEP - state.candles.length
    const { candles, added, merged } = mergeOlderPage(resample(rows, def), state.candles, def, room)
    if (!added && !merged) {
      historyDone = true
      return 0
    }
    // A page holding only the rest of our oldest bucket still merges, and
    // leaves history open so the next drag keeps paging.
    state.candles = candles
    mdStoreCandles(state.symbol, tf, state.candles)
    return added
  } catch (e) {
    mdDebug.log('klines', 'older page failed')
    return 0
  } finally {
    if (run === historyRun) historyBusy = false
  }
}

let klineRetry: ReturnType<typeof setTimeout> | null = null
let klineAttempt = 0
const RETRY_MAX = 30000

function scheduleKlineRetry(): void {
  if (klineRetry) clearTimeout(klineRetry)
  // Binance answers 418 when it has banned the IP, and every request made
  // during a ban extends it. Sit out the cooldown before trying again — this
  // retry loop is exactly what turns a momentary 429 into a long outage.
  const cool = cooldownLeft()
  const delay =
    cool > 0 ? cool + 1000 : Math.min(RETRY_MAX, 2000 * Math.pow(2, klineAttempt++))
  mdDebug.log('klines', 'retry in ' + delay + 'ms')
  klineRetry = setTimeout(() => {
    klineRetry = null
    fetchKlines(state.symbol)
  }, delay)
}

/** While candles come from a fallback, look for Binance again this often. */
const PRIMARY_PROBE_MS = 60_000

function schedulePrimaryProbe(key: string): void {
  if (klineRetry) clearTimeout(klineRetry)
  klineRetry = setTimeout(() => {
    klineRetry = null
    // Only while the chart is otherwise frozen: with the live stream ticking
    // the chart is current, and a reload would reset the user's viewport.
    const tf = mdTf(state.tf || DEFAULT_TF)
    if (seriesKey(state.symbol, tf) !== key) return
    if (klineStreamLive()) schedulePrimaryProbe(key)
    else fetchKlines(state.symbol)
  }, PRIMARY_PROBE_MS)
}

/**
 * A ratio / spread has no live socket (services/streams skips it), so its bars
 * are reloaded this often instead. The reload merges into the same dataset, so
 * the viewport stays put; two legs of REST history is the price of each one.
 */
const SYNTH_POLL_MS = 20_000

function scheduleSynthPoll(key: string): void {
  if (klineRetry) clearTimeout(klineRetry)
  klineRetry = setTimeout(() => {
    klineRetry = null
    const tf = mdTf(state.tf || DEFAULT_TF)
    if (seriesKey(state.symbol, tf) !== key) return
    // A hidden tab has nobody watching; check again later instead.
    if (typeof document !== 'undefined' && document.hidden) scheduleSynthPoll(key)
    else fetchKlines(state.symbol)
  }, SYNTH_POLL_MS)
}

// Bumped by every load: a response that a newer load (another coin or
// timeframe picked meanwhile) has superseded is dropped, never drawn.
let klineSeq = 0

// Bars handed over by a layout cell that becomes the main chart
// (companionCharts.activateCell): drawn at once, so the swap does not sit on
// the previous coin while the fresh load runs. One-shot and short-lived.
const HANDOFF_MS = 5000
let handoff: { key: string; at: number; candles: CandleFlat[]; folder: Folder | null } | null = null
export function handOffCandles(sym: string, tf: string, candles: CandleFlat[], folder: Folder | null): void {
  handoff = candles.length
    ? { key: mdSym(sym) + '|' + mdTf(tf), at: Date.now(), candles: candles.slice(), folder }
    : null
}

// The series (SYMBOL|tf) whose bars on screen are the device's stored copy
// (services/candleStore), drawn while its live load runs; '' once that load
// lands or the series is reset. Shown as cached, and never written back to
// the store as if they were fresh (snapshot.ts's saver asks klinesFromStore).
let storeShown = ''
/** True while the main chart shows the stored copy of its series, not a live load. */
export function klinesFromStore(): boolean {
  return storeShown !== '' && storeShown === seriesKey(state.symbol, mdTf(state.tf || DEFAULT_TF))
}

// The load in flight: a refill asked for the same series while it runs (the
// live socket's first frame landing after stored bars, a resume) must not
// supersede the very load that is about to deliver those bars.
let loading: { key: string; at: number } | null = null
const LOADING_DEDUPE_MS = 15_000

export async function fetchKlines(sym: string): Promise<void> {
  const tf = mdTf(state.tf || DEFAULT_TF)
  // Spot or the perpetual (services/priceSource), fixed for this load.
  const route = routeOf(sym, tf)
  const perp = route.source === 'perp'
  const key = seriesKey(sym, tf, route)
  if (
    loading &&
    loading.key === key &&
    Date.now() - loading.at < LOADING_DEDUPE_MS &&
    state.candles.length > 0 &&
    state.candlesKey === candlesTag(sym, tf)
  )
    return
  // A newer request supersedes any pending retry.
  if (klineRetry) {
    clearTimeout(klineRetry)
    klineRetry = null
  }
  const seq = ++klineSeq
  const h = handoff
  handoff = null
  if (h && h.key === key && Date.now() - h.at < HANDOFF_MS && !state.candles.length) {
    state.candles = h.candles
    state.candlesKey = candlesTag(sym, tf)
    mainFolder.key = key
    mainFolder.folder = h.folder
    resetHistory()
    hooks!.onKlines()
  }
  // Nothing on screen yet (an open, a coin or interval switch): the stored
  // copy of this series — the last ~300 bars from an earlier visit — paints
  // now, badged as cached; the live load below merges over it. Read by the
  // exact key, so another coin's bars never appear under this title.
  if (!state.candles.length) {
    const stored = candleStoreGet(key)
    if (stored) {
      state.candles = stored.bars
      state.candlesKey = candlesTag(sym, tf)
      mainFolder.key = key
      mainFolder.folder = null
      storeShown = key
      resetHistory()
      if (!isInstrument(sym))
        setKlineFeed(key, { freshness: 'STALE', ts: stored.at, name: 'saved', primary: false })
      mdDebug.log('klines', 'painting stored ' + key)
      hooks!.onKlines()
    }
  }
  loading = { key, at: Date.now() }
  try {
    // The visible chart's history jumps the Binance queue; once a newer load
    // supersedes this one, its still-queued pages are dropped unsent (and the
    // StaleRequestError lands in the seq check below).
    const { candles, folder, source } = await loadCandles(
      sym,
      tf,
      {
        priority: 'high',
        isStale: () => seq !== klineSeq,
      },
      route,
    )
    if (seq !== klineSeq) return
    if (!candles.length) throw new Error('empty')
    // Same symbol and interval as on screen, and the fresh bars overlap what
    // is shown: merge, keeping paged-in history. A series that ends before
    // the fresh window starts (a stored copy from days ago, a long sleep) is
    // replaced instead — merging would leave a hole in the time axis.
    const same = state.candlesKey === candlesTag(sym, tf) && state.candles.length > 0
    const reload = same && state.candles[state.candles.length - 1].t >= candles[0].t
    state.candles = reload ? mergeReload(state.candles, candles, MAX_KEEP) : candles
    state.candlesKey = candlesTag(sym, tf)
    mainFolder.key = key
    mainFolder.folder = folder
    mdStoreCandles(state.symbol, tf, state.candles)
    if (storeShown === key) storeShown = ''
    if (!reload) resetHistory()
    if (source) setKlineFeed(key, source)
    if (source && (source.freshness === 'STALE' || source.freshness === 'OFFLINE')) {
      // Every provider failed; this is the last good copy. Show it as such
      // and keep retrying exactly as a failed load does.
      mdDebug.log('klines', 'serving last good ' + key + ' from ' + source.name)
      hooks!.onKlineCache()
      scheduleKlineRetry()
      return
    }
    // The short-lived cache is keyed SYMBOL|tf and read by layout cells,
    // which stream spot: perp bars stay out of it.
    if (!perp) mdCachePut(state.symbol, tf, candles)
    candleStorePut(key, state.candles)
    klineAttempt = 0
    hooks!.onKlines()
    if (source && !source.primary) schedulePrimaryProbe(key)
    else if (isSynthetic(sym)) scheduleSynthPoll(key)
  } catch (e) {
    if (seq !== klineSeq) return
    console.warn('klines', e)
    // REST fallback: recent cached candles — or the stored copy already on
    // screen — so the chart isn't left blank
    const shown = state.candlesKey === candlesTag(sym, tf) && state.candles.length ? state.candles : null
    // The in-memory copies are keyed SYMBOL|tf whatever the source, so on
    // the perpetual only the bars already on screen (this load's own) count.
    const cached = perp
      ? shown
      : mdCacheGet(state.symbol, tf) || md.candles[mdSym(state.symbol) + '|' + tf] || shown
    if (cached && cached.length) {
      state.candles = cached
      state.candlesKey = candlesTag(state.symbol, tf)
      mdDebug.log('klines', 'serving cached ' + state.symbol + ' ' + tf)
      if (!isInstrument(sym))
        setKlineFeed(key, { freshness: 'STALE', ts: Date.now(), name: 'cache', primary: false })
      hooks!.onKlineCache()
    } else {
      if (!isInstrument(sym))
        setKlineFeed(key, {
          freshness: 'OFFLINE',
          ts: 0,
          name: 'none',
          primary: false,
          error: e instanceof Error ? e.message : String(e),
        })
      hooks!.onKlineFail()
    }
    scheduleKlineRetry()
  } finally {
    // Only this load's own marker: a newer load for the key owns it now.
    if (seq === klineSeq && loading && loading.key === key) loading = null
  }
}

export async function fetchOB(): Promise<void> {
  // Order books, funding, open interest and the trade tape are Binance
  // derivatives concepts. A Yahoo-priced instrument has none of them, so
  // asking would just be a guaranteed 400 every poll — and whatever the
  // previous crypto symbol left in state has to go, or gold ends up skewed
  // by Bitcoin's funding rate.
  // A ratio / spread has no book or tape of its own either.
  if (isInstrument(state.symbol) || isSynthetic(state.symbol)) {
    state.ob = { bids: [], asks: [] }
    return
  }
  // Scoped to the symbol asked for: a late book for the previous coin must
  // not land in this coin's slot (or under its md.ob key).
  // On the perpetual (services/priceSource) the book is the perp's, as its
  // depth stream is; fapi serves 20 levels, not 15 (the ladder shows 15).
  const route = chartRoute()
  await symbolScoped(
    () => state.symbol,
    (sym) =>
      jget(
        route.source === 'perp'
          ? 'https://fapi.binance.com/fapi/v1/depth?symbol=' + route.sym + '&limit=20'
          : 'https://api.binance.com/api/v3/depth?symbol=' + mdSym(sym) + '&limit=15',
      ) as Promise<{
        bids: Array<Array<string | number>>
        asks: Array<Array<string | number>>
      }>,
    (d, sym) => {
      const ob = {
        bids: d.bids.slice(0, 15).map((b) => [+b[0], +b[1]]),
        asks: d.asks.slice(0, 15).map((a) => [+a[0], +a[1]]),
      }
      if (!mdStoreOB(sym, ob)) return
      state.ob = ob
    },
    (e) => {
      console.warn('depth', e)
      state.ob = { bids: [], asks: [] }
    },
  )
}

export async function fetchFR(): Promise<void> {
  // Order books, funding, open interest and the trade tape are Binance
  // derivatives concepts. A Yahoo-priced instrument has none of them, so
  // asking would just be a guaranteed 400 every poll — and whatever the
  // previous crypto symbol left in state has to go, or gold ends up skewed
  // by Bitcoin's funding rate.
  // Gold is the exception: its perpetual (XAUUSDT) has real funding.
  // PEPE/SHIB/BONK… trade on futures as 1000-unit contracts (symbolScope).
  const fut = futuresSymbolOf(state.symbol)
  if (!fut) {
    state.fr = null
    frSnap = null
    return
  }
  await symbolScoped(
    () => state.symbol,
    () => jget('https://fapi.binance.com/fapi/v1/premiumIndex?symbol=' + fut.sym),
    (d) => {
      state.fr = perUnitPremium(d as object, fut.mult)
      frSnap = { sym: fut.sym, at: Date.now(), row: state.fr }
      hooks!.onFR()
    },
    (e) => {
      // Clear rather than keep: what is in state.fr may be the previous
      // coin's funding, and analytics would go on reading it as this one's.
      console.warn('premiumIndex', e)
      state.fr = null
      frSnap = null
      hooks!.onFRfail()
    },
  )
}

/** The premiumIndex row fetchFR last stored, tagged with its contract and time. */
let frSnap: { sym: string; at: number; row: unknown } | null = null

/**
 * The funding row already polled for futures contract `futSym` (fetchFR, every
 * 30 s), when it is that contract's and younger than `maxAge`; undefined
 * otherwise. Lets the venue table reuse it instead of asking Binance again.
 * The rate itself is a ratio, so the per-unit rescale does not touch it.
 */
export function cachedFunding(futSym: string, maxAge = 60_000): unknown | undefined {
  return frSnap && frSnap.sym === futSym && Date.now() - frSnap.at < maxAge ? frSnap.row : undefined
}

export async function fetchOI(): Promise<void> {
  // Order books, funding, open interest and the trade tape are Binance
  // derivatives concepts. A Yahoo-priced instrument has none of them, so
  // asking would just be a guaranteed 400 every poll — and whatever the
  // previous crypto symbol left in state has to go, or gold ends up skewed
  // by Bitcoin's funding rate.
  const fut = futuresSymbolOf(state.symbol)
  if (!fut) {
    state.oi = null
    return
  }
  await symbolScoped(
    () => state.symbol,
    () => jget('https://fapi.binance.com/fapi/v1/openInterest?symbol=' + fut.sym),
    (d) => {
      state.oi = perUnitOi(d as object, fut.mult)
      hooks!.onOI()
    },
    (e) => {
      console.warn('openInterest', e)
      state.oi = null
      hooks!.onOIfail()
    },
  )
}

export async function fetchFG(): Promise<void> {
  try {
    // One ?limit=30 download shared with the Home dashboard's history
    // (services/fearGreed); today is the newest row.
    const rows = await fearGreed()
    if (rows[0]) {
      state.fg = rows[0]
      hooks!.onFG()
    }
  } catch (e) {
    console.warn('fng', e)
    hooks!.onFGfail()
  }
}

interface WhaleTape {
  id: unknown
  time: number
  price: number
  qty: number
  usd: number
  maker: unknown
}

export async function fetchWhales(): Promise<void> {
  // Order books, funding, open interest and the trade tape are Binance
  // derivatives concepts. A Yahoo-priced instrument has none of them, so
  // asking would just be a guaranteed 400 every poll — and whatever the
  // previous crypto symbol left in state has to go, or gold ends up skewed
  // by Bitcoin's funding rate.
  if (isInstrument(state.symbol) || isSynthetic(state.symbol)) {
    state.whales = []
    return
  }
  // A failure keeps the tape (it is this coin's — setSymbol clears it on a
  // switch); a late tape for a coin the user has left is dropped.
  // The shared tape (services/tradeTape): the Order Flow card and the signal
  // scanner read this same download instead of making their own.
  await symbolScoped(
    () => state.symbol,
    (sym) => tradeTape(sym, 1000),
    (trades) => {
      const big: WhaleTape[] = trades
        .map((t) => ({
          id: t.id,
          time: t.time,
          price: t.price,
          qty: t.qty,
          usd: t.price * t.qty,
          maker: t.isBuyerMaker,
        }))
        .filter((t) => t.usd >= 50000)
        .sort((a, b) => b.time - a.time)
        .slice(0, 40)
      state.whales = big
      hooks!.onWhales()
    },
    (e) => {
      console.warn('trades', e)
    },
  )
}

/**
 * Drop the charted candles before loading another symbol or interval, so
 * nothing (technical alerts, analytics, the scanner) reads the previous
 * market's bars as this one's while the new ones are in flight. The live
 * kline socket only patches a non-empty array, and every reader already
 * copes with the empty array the app boots with.
 */
export function resetCandles(): void {
  state.candles = []
  state.candlesKey = ''
  mainFolder.key = ''
  mainFolder.folder = null
  storeShown = ''
}

/**
 * The price source changed (services/priceSource): drop the charted coin's
 * in-memory series, which are keyed SYMBOL|tf whatever their source, so no
 * fallback path can serve the other market's bars under this one.
 */
export function forgetSeries(sym: string): void {
  const prefix = String(mdSym(sym)) + '|'
  for (const k of Object.keys(md.candles)) if (k.startsWith(prefix)) delete md.candles[k]
  for (const k of Object.keys(mdCache.data)) if (k.startsWith(prefix)) delete mdCache.data[k]
}
