// Instant start. The last prices and the chart on screen are saved on the
// device and drawn the moment the app opens, the way messaging apps show the
// last chats before they reconnect. The live loads that follow replace them
// within a second or two; until then the ticker feed reads "STALE · saved",
// so nothing claims to be live. Pure parts: ./snapshotMath.
import { state } from './store'
import { mdTf } from './market'
import { tickerFeed } from './failover'
import { candlesMatch } from './symbolScope'
import { handOffCandles } from './marketData'
import { storageGet, storageSetRaw } from './storage'
import { SNAP_MAX_BARS, parseSnapshot, pickTickers } from './snapshotMath'
import type { Snapshot } from './snapshotMath'

const KEY = 'lr-snapshot-v1'
const SAVE_MS = 30_000
let restoredAt = 0

function take(): Snapshot | null {
  const tickers = pickTickers(state.tickers, undefined, [state.symbol])
  const bars = state.candles.slice(-SNAP_MAX_BARS)
  const tf = mdTf(state.tf)
  // Only bars that are the main chart's own (not mid-switch leftovers).
  const own = candlesMatch(state.candlesKey, state.symbol, tf) && bars.length >= 2
  if (!Object.keys(tickers).length && !own) return null
  return {
    v: 1,
    at: Date.now(),
    tickers,
    chart: own ? { sym: state.symbol, tf, bars } : null,
    fg: state.fg ?? null,
  }
}

function save(): void {
  // Nothing new since the saved copy was shown: keep that copy.
  if (restoredAt && tickerFeed.ts <= restoredAt) return
  const s = take()
  if (s) storageSetRaw(KEY, JSON.stringify(s))
}

/**
 * Puts the saved prices, chart bars and fear & greed into state before the
 * first network request. Returns true when anything was restored, so the
 * caller can draw it at once. The chart bars are handed to the first
 * fetchKlines (marketData.handOffCandles) only when the saved chart is the
 * one opening.
 */
export function restoreSnapshot(): boolean {
  const s = parseSnapshot(storageGet<unknown>(KEY, null), Date.now())
  if (!s) return false
  restoredAt = s.at
  if (Object.keys(s.tickers).length && !Object.keys(state.tickers).length) {
    Object.assign(state.tickers, s.tickers)
    tickerFeed.freshness = 'STALE'
    tickerFeed.name = 'saved'
    tickerFeed.ts = s.at
  }
  if (s.chart && s.chart.sym === state.symbol && s.chart.tf === mdTf(state.tf)) {
    handOffCandles(s.chart.sym, s.chart.tf, s.chart.bars, null)
  }
  if (s.fg && !state.fg) state.fg = s.fg
  return true
}

/** Saves every half minute and whenever the app goes to the background. */
export function startSnapshots(): void {
  setInterval(save, SAVE_MS)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') save()
  })
  window.addEventListener('pagehide', save)
}
