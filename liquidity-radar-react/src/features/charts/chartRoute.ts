// Opening the chart from its address, and keeping the address current.
//
// /c/BTC?tf=15m (or /chart/…, see ./chartUrl) opens the price-action chart on
// that coin and interval. The website reads it off `location` before the
// shell mounts, exactly as the popout does (./popout), so the engine's very
// first kline load is already the right pair; the Android app hands the same
// URL in as an App Link (native.ts → openChartUrl). Afterwards, while the
// Radar or Charts tab is up, the address follows the coin and interval with
// replaceState — one entry, never a reload — and goes back to / when the
// user leaves for another tab. A path that is not the chart's (the home page,
// a #track-record link) is never rewritten.
import { state } from '../../services/store'
import { isNativeApp } from '../../nativeDetect'
import { getActiveTab, setSymbol, subscribeActiveTab, subscribeSymbol, switchTab } from '../actions/userActions'
import { getTimeframe, setTimeframe, subscribeTimeframe } from './timeframes'
import { appKnown, chartUrlFor, isChartPath, parseChartUrl } from './chartUrl'
import type { ChartRoute } from './chartUrl'
import { isPopout } from './popout'
import { setChartStyle } from './chartStyle'
import type { ChartStyleId } from './chartStyle'

/** The tabs the price-action chart card lives on (features/charts/chartHost). */
const CHART_TABS = ['radar', 'multichart']

let booted = false
/** A route that arrived before the engine was up; applied in afterEngineBoot. */
let pending: ChartRoute | null = null

function applyRoute(r: ChartRoute): void {
  // A shared link's chart style (chartUrl ?style=): the picker's own setter,
  // so it is kept like a style chosen by hand. The address itself stays
  // coin + interval (startAddressSync): a style change is not a new address.
  if (r.style) setChartStyle(r.style as ChartStyleId)
  if (!booted) {
    // Before the engine's first fetch: write the state the way the popout
    // does, so nothing loads twice. The tab is switched once the engine is up.
    if (r.symbol) state.symbol = r.symbol
    if (r.tf) setTimeframe(r.tf, { reload: false })
    pending = r
    return
  }
  const newSymbol = !!r.symbol && r.symbol !== state.symbol
  // A coin change loads the new pair once at the new interval; on its own,
  // an interval change reloads through the picker's usual path.
  if (r.tf) setTimeframe(r.tf, { reload: !newSymbol })
  if (newSymbol) void setSymbol(r.symbol!) // brings up the Radar tab itself
  else switchTab('radar')
}

/** Before the shell mounts: a chart address in the location is applied. */
export function bootChartRoute(): void {
  if (typeof location === 'undefined' || isPopout()) return
  const r = parseChartUrl(location.pathname, location.search, appKnown)
  if (r) applyRoute(r)
}

/**
 * A chart URL handed to the app from outside (the Android App Link). True
 * when it was a chart address and has been applied or queued.
 */
export function openChartUrl(url: string): boolean {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return false
  }
  const r = parseChartUrl(u.pathname, u.search, appKnown)
  if (!r) return false
  applyRoute(r)
  return true
}

/** After the engine boots: show the chart a route asked for, then follow changes. */
export function afterEngineBoot(): void {
  booted = true
  if (pending) {
    const r = pending
    pending = null
    applyRoute(r)
  }
  startAddressSync()
}

function startAddressSync(): void {
  // The app's WebView has no address bar, and the popout's address is its own.
  if (isNativeApp || isPopout() || typeof history === 'undefined') return
  const sync = (): void => {
    const onChart = CHART_TABS.includes(getActiveTab())
    const target = onChart ? chartUrlFor(state.symbol, getTimeframe()) : '/'
    const current = location.pathname + location.search
    if (target === current) return
    // Leaving the chart only clears a chart address; any other path (the
    // home page, a hash link such as #track-record) is left exactly as it is.
    if (!onChart && !isChartPath(location.pathname)) return
    try {
      history.replaceState(history.state, '', target)
    } catch {
      /* a sandboxed or file: origin refuses: the address simply stays */
    }
  }
  subscribeActiveTab(sync)
  subscribeSymbol(sync)
  let tf = getTimeframe()
  subscribeTimeframe(() => {
    // Favourite edits emit too; only an interval change moves the address.
    if (getTimeframe() === tf) return
    tf = getTimeframe()
    sync()
  })
}
