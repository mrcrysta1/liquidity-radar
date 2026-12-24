// Data behind the Pro-Desk-fed chart overlays: the Binance liquidation-map
// estimate (features/pro/liqmap) and the Deribit option book
// (features/pro/options), each polled every five minutes for the charted
// coin while its overlay is on and the tab is visible. Plain TS (no React):
// the overlay lives in the chart's canvas, the Panes menu only reads state.
//
// The last good answer is kept across a failed refresh, so the chart shows
// stale levels (the panel says so) rather than none when offline.
import { state } from '../../../services/store'
import { fetchMapData, type MapData } from '../../pro/liqmap/api'
import { DEFAULT_TIERS, bucketize, buildLevels, type MapView } from '../../pro/liqmap/mapMath'
import { fetchOptionsSnapshot, type OptionsSnapshot } from '../../pro/options/deribit'
import { chartLiqSymbol } from '../liqOverlay'
import { liqClusters, liqCoinOf, optionsCoinOf, optionsLevels, type LiqCluster, type OptLevels } from './proLevelsMath'
import { getLiqLevelsTop, getOptLevelsMode, getShowLiqLevels, getShowOptLevels, onProLevelsSettingsChange } from './proLevelsSettings'

export const REFRESH_MS = 5 * 60_000
const RETRY_MS = 60_000
/** Past this the panel calls the levels stale (two refreshes missed). */
export const STALE_MS = 2 * REFRESH_MS + 30_000

/** Same bucketing as the Pro Desk map: ±10 % of price in 80 buckets (0.25 % each). */
const RANGE_PCT = 10
const BUCKETS = 80
export const TIER_LEVS = DEFAULT_TIERS.map((t) => t.lev)

export type FeedState<T> = {
  /** What the data is for (coin, or coin + mode); '' when nothing applies. */
  key: string
  data: T | null
  error: string | null
  updatedAt: number | null
  loading: boolean
}

type LiqData = { view: MapView; split: MapData['split']; oiUsd: number; coin: string }
type OptData = { snap: OptionsSnapshot }

const empty = <T,>(): FeedState<T> => ({ key: '', data: null, error: null, updatedAt: null, loading: false })

const listeners = new Set<() => void>()
const emit = (): void => listeners.forEach((fn) => fn())
/** Fires whenever either feed's state changes (new data, error, key switch). */
export function onProLevelsData(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

// One poller per feed: fetch on key change, then every REFRESH_MS; a failure
// retries sooner. `want()` is re-read on every tick so a toggle or symbol
// change takes effect without a separate wiring.
class Feed<T> {
  st: FeedState<T> = empty<T>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private inflight: string | null = null
  private want: () => string
  private load: (key: string) => Promise<T>
  constructor(want: () => string, load: (key: string) => Promise<T>) {
    this.want = want
    this.load = load
  }

  sync(): void {
    const key = this.want()
    if (key !== this.st.key) {
      this.st = { ...empty<T>(), key }
      emit()
    }
    if (!key || document.hidden) {
      this.stop()
      return
    }
    const age = this.st.updatedAt ? Date.now() - this.st.updatedAt : Infinity
    if (age >= REFRESH_MS) void this.run(key)
    else this.schedule(REFRESH_MS - age)
  }

  private schedule(ms: number): void {
    this.stop()
    this.timer = setTimeout(() => {
      this.timer = undefined
      this.sync()
    }, ms)
  }
  private stop(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
  }

  private async run(key: string): Promise<void> {
    if (this.inflight === key) return
    this.inflight = key
    this.st = { ...this.st, loading: true }
    emit()
    let next: FeedState<T>
    try {
      const data = await this.load(key)
      next = { key, data, error: null, updatedAt: Date.now(), loading: false }
    } catch (e) {
      // Keep the last good data; only the error changes.
      next = { ...this.st, key, error: String((e as Error)?.message || e), loading: false }
    }
    this.inflight = null
    // The chart moved on while we were fetching: that key's own sync runs it.
    if (this.want() !== key) return
    this.st = next
    emit()
    this.schedule(next.error ? RETRY_MS : REFRESH_MS)
  }
}

const liqFeed = new Feed<LiqData>(
  () => (getShowLiqLevels() && chartLiqSymbol() ? liqCoinOf(state.symbol) : ''),
  async (coin) => {
    // 15m × 500 periods (~5 days) — the longer of the two Pro Desk windows.
    const d = await fetchMapData(coin, '15m')
    const view = bucketize(buildLevels({ ...d, tiers: DEFAULT_TIERS }), d.price, RANGE_PCT, BUCKETS, TIER_LEVS)
    return { view, split: d.split, oiUsd: d.oiUsd, coin }
  },
)

const optFeed = new Feed<OptData>(
  () => (getShowOptLevels() ? (optionsCoinOf(state.symbol) ?? '') : ''),
  async (coin) => ({ snap: await fetchOptionsSnapshot(coin as 'BTC' | 'ETH') }),
)

/** Re-check both feeds against the toggles and the charted symbol. Cheap when nothing changed. */
export function syncProLevels(): void {
  liqFeed.sync()
  optFeed.sync()
}

export const getLiqLevelsState = (): FeedState<LiqData> => liqFeed.st
export const getOptLevelsState = (): FeedState<OptData> => optFeed.st

/** The clusters to draw for the current settings, or [] (off, unsupported, not loaded). */
export function currentLiqClusters(): LiqCluster[] {
  const d = liqFeed.st.data
  if (!d || !getShowLiqLevels()) return []
  return liqClusters(d.view, getLiqLevelsTop(), TIER_LEVS)
}

/** The option levels for the current mode, or null. Recomputed per call (cheap: one book pass). */
export function currentOptLevels(): OptLevels | null {
  const d = optFeed.st.data
  if (!d || !getShowOptLevels()) return null
  return optionsLevels(d.snap.rows, d.snap.spot, Date.now(), getOptLevelsMode())
}

if (typeof document !== 'undefined') {
  onProLevelsSettingsChange(syncProLevels)
  document.addEventListener('visibilitychange', syncProLevels)
}
