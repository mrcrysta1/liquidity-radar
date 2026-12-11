// Instant start. The last prices and the chart on screen are saved on the
// device and drawn the moment the app opens, the way messaging apps show the
// last chats before they reconnect. The live loads that follow replace them
// within a second or two; until then the ticker feed reads "STALE · saved",
// so nothing claims to be live. Pure parts: ./snapshotMath.
//
// The chart's bars are no longer part of the snapshot: every series the user
// looked at lately is kept by services/candleStore (written from here every
// ten seconds and on every live load), and marketData.fetchKlines paints the
// stored copy on every open and every switch, not only for the one chart
// that was on screen when the app closed.
import { state } from './store'
import { md, mdSym, mdTf } from './market'
import { tickerFeed } from './failover'
import { candlesMatch } from './symbolScope'
import { klinesFromStore } from './marketData'
import { candleStoreKey, startCandleStoreSaver } from './candleStore'
import { storageGet, storageSetRaw } from './storage'
import { parseSnapshot, pickTickers } from './snapshotMath'
import type { Snapshot } from './snapshotMath'

const KEY = 'lr-snapshot-v1'
const SAVE_MS = 30_000
let restoredAt = 0

function take(): Snapshot | null {
  const tickers = pickTickers(state.tickers, undefined, [state.symbol])
  if (!Object.keys(tickers).length) return null
  return {
    v: 1,
    at: Date.now(),
    tickers,
    chart: null,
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
 * Puts the saved prices and fear & greed into state before the first network
 * request. Returns true when anything was restored, so the caller can draw it
 * at once. (The chart's bars come from services/candleStore, inside the
 * first fetchKlines.)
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
  if (s.fg && !state.fg) state.fg = s.fg
  return true
}

/**
 * The main chart's own live series, for the candle store: null while the
 * chart holds nothing of its own (mid-switch) or still shows the stored
 * copy (which must not be re-stamped as fresh). `at` is when a bar last
 * changed, so a series the socket stopped feeding keeps its true age.
 */
function liveSeries(): { key: string; bars: typeof state.candles; at: number } | null {
  const tf = mdTf(state.tf)
  const sym = mdSym(state.symbol)
  if (!sym || !candlesMatch(state.candlesKey, state.symbol, tf)) return null
  if (klinesFromStore() || state.candles.length < 2) return null
  const now = Date.now()
  const at = md.lastUpdate.candles ? Math.min(now, md.lastUpdate.candles) : now
  return { key: candleStoreKey(sym, tf), bars: state.candles, at }
}

/** Saves every half minute and whenever the app goes to the background. */
export function startSnapshots(): void {
  setInterval(save, SAVE_MS)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') save()
  })
  window.addEventListener('pagehide', save)
  startCandleStoreSaver(liveSeries)
}
