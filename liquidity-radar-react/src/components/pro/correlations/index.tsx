// Pro Desk section: Correlations. A Pearson matrix of log returns across the
// top Binance USDT perps (or a custom list), beta / correlation / annualised
// volatility per coin, a rolling 30-bar correlation of one coin against BTC
// and ETH, and an hour x weekday volatility seasonality grid.
//
// Data: Binance USDT-M futures public REST (features/pro/correlations/api).
// The sweep walks the coins one at a time at low priority, fills the views
// in as answers arrive and pauses while the page is hidden or another tab
// is open. Klines are cached 10 minutes app-wide.
import { useEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { getActiveTab, setSymbol, subscribeActiveTab, switchTab } from '../../../features/actions/userActions'
import {
  BTC,
  ETH,
  KLINE_TTL_MS,
  MAX_CUSTOM,
  TFS,
  UNIVERSE_N,
  loadKlines,
  loadSeasonKlines,
  loadUniverse,
  parseCustomList,
} from '../../../features/pro/correlations/api'
import type { Tf } from '../../../features/pro/correlations/api'
import {
  MIN_PAIRS,
  ROLL_WINDOW,
  WEEKDAYS,
  alignedReturns,
  callouts,
  clusterOrder,
  coinStats,
  corrMatrix,
  localOffsetHours,
  orderByRef,
  rollingCorr,
  seasonality,
  sessionSegments,
} from '../../../features/pro/correlations/corrMath'
import type { ClockMode, Matrix, Series } from '../../../features/pro/correlations/corrMath'
import { usePoll } from '../../../features/pro/derivatives/usePoll'
import { loadCryptoPerpSet } from '../../../features/pro/shared/binance'
import { useTick } from '../../useTick'
import './correlations.css'

const PRO_TAB = 'pro'
const RETRY_MS = 30_000
const KEY_MODE = 'lr.pro.corr.mode'
const KEY_CUSTOM = 'lr.pro.corr.custom'
const KEY_TF = 'lr.pro.corr.tf'

type Mode = 'top' | 'custom'
type Order = 'btc' | 'cluster'

const base = (sym: string) => sym.replace(/USDT$/, '')
const fmt2 = (v: number | null) => (v == null ? '—' : v.toFixed(2))
const fmtPct = (v: number | null) => (v == null ? '—' : (v * 100).toFixed(0) + '%')
const hh = (h: number) => String(h).padStart(2, '0')

function readLS(key: string, fallback: string): string {
  try {
    return localStorage.getItem(key) ?? fallback
  } catch {
    return fallback
  }
}
function writeLS(key: string, v: string): void {
  try {
    localStorage.setItem(key, v)
  } catch {
    /* storage blocked */
  }
}

function ago(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  return s < 60 ? s + 's ago' : Math.round(s / 60) + 'm ago'
}

function openChart(sym: string): void {
  // Same hand-off as the Heatmaps: the Charts tab, then the coin.
  switchTab('multichart')
  void setSymbol(sym, { keepTab: true })
}

/** Diverging fill: green = move together, red = move apart, transparent near 0. Theme vars keep it readable in both modes. */
function corrBg(v: number | null): string | undefined {
  if (v == null) return undefined
  const pct = Math.round(Math.min(1, Math.abs(v)) * 78)
  return `color-mix(in srgb, var(${v >= 0 ? '--green' : '--red'}) ${pct}%, transparent)`
}

/** Pixel width of the element behind `ref`; `ready` re-attaches once the element exists (it may mount after a loading state). */
function useWidth<T extends HTMLElement>(ready = true): [RefObject<T | null>, number] {
  const ref = useRef<T>(null)
  const [w, setW] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver((es) => setW(Math.floor(es[0].contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [ready])
  return [ref, w]
}

// --- universe ---------------------------------------------------------------

function useUniverse(mode: Mode, custom: string[]): { syms: string[] | null; err: string | null } {
  const [top, setTop] = useState<string[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    if (mode !== 'top' || top) return
    let alive = true
    let timer: ReturnType<typeof setTimeout> | null = null
    const run = () => {
      loadUniverse(UNIVERSE_N, () => !alive).then(
        (s) => {
          if (!alive) return
          setTop(s)
          setErr(null)
        },
        (e: unknown) => {
          if (!alive) return
          setErr(e instanceof Error ? e.message : 'network')
          timer = setTimeout(run, RETRY_MS)
        },
      )
    }
    run()
    return () => {
      alive = false
      if (timer) clearTimeout(timer)
    }
  }, [mode, top])
  return mode === 'top' ? { syms: top, err } : { syms: custom, err: null }
}

// --- klines sweep -----------------------------------------------------------

type Sweep = {
  series: Record<string, Series>
  failed: Record<string, true>
  progress: { done: number; total: number } | null
  lastDone: number | null
}

function useSweep(syms: string[] | null, tf: Tf): Sweep {
  const spec = TFS.find((t) => t.id === tf) ?? TFS[0]
  const key = (syms ?? []).join(',') + '|' + tf
  const [st, setSt] = useState<Sweep & { key: string }>({ key, series: {}, failed: {}, progress: null, lastDone: null })

  useEffect(() => {
    if (!syms || !syms.length) return
    let alive = true
    let running = false
    let timer: ReturnType<typeof setTimeout> | null = null
    let lastDone = 0
    const isStale = () => !alive
    // Work only for someone looking: page visible and the Pro Desk open.
    const seen = () => !document.hidden && getActiveTab() === PRO_TAB
    const list = syms
    const fresh = (): Sweep & { key: string } => ({ key, series: {}, failed: {}, progress: null, lastDone: null })
    // Every update starts from a clean slate when the universe or timeframe
    // changed, so nothing from the previous sweep leaks into this one.
    const upd = (f: (s: Sweep) => Sweep) => setSt((s) => ({ ...f(s.key === key ? s : fresh()), key }))

    const schedule = (ms: number) => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        void sweep()
      }, ms)
    }

    const sweep = async (): Promise<void> => {
      if (!alive || running || !seen()) return
      running = true
      try {
        let done = 0
        upd((s) => ({ ...s, progress: { done, total: list.length } }))
        // Sequential on purpose: 21 klines pages at a steady pace, never a burst.
        for (const sym of list) {
          if (!alive) return
          if (!seen()) {
            // Paused: onWake restarts, and the cache makes the done part free.
            upd((s) => ({ ...s, progress: null }))
            return
          }
          try {
            const s = await loadKlines(sym, tf, spec.limit, isStale)
            if (!alive) return
            upd((prev) => {
              const failed = { ...prev.failed }
              delete failed[sym]
              return { ...prev, series: { ...prev.series, [sym]: s }, failed }
            })
          } catch {
            if (!alive) return
            upd((prev) => ({ ...prev, failed: { ...prev.failed, [sym]: true } }))
          }
          done++
          upd((s) => ({ ...s, progress: { done, total: list.length } }))
        }
        lastDone = Date.now()
        upd((s) => ({ ...s, progress: null, lastDone }))
        schedule(KLINE_TTL_MS)
      } finally {
        running = false
      }
    }

    const onWake = () => {
      if (!seen() || running) return
      if (Date.now() - lastDone >= KLINE_TTL_MS) {
        if (timer) clearTimeout(timer)
        timer = null
        void sweep()
      }
    }

    void sweep()
    document.addEventListener('visibilitychange', onWake)
    const offTab = subscribeActiveTab(onWake)
    return () => {
      alive = false
      if (timer) clearTimeout(timer)
      document.removeEventListener('visibilitychange', onWake)
      offTab()
    }
    // `syms` is captured by `key`; the spec follows `tf`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  // A key change means the new universe is still loading: show nothing stale.
  if (st.key !== key) return { series: {}, failed: {}, progress: null, lastDone: null }
  return st
}

// --- matrix -----------------------------------------------------------------

function MatrixView({
  syms,
  m,
  order,
  compact,
  bars,
}: {
  syms: string[]
  m: Matrix
  order: number[]
  compact: boolean
  bars: number
}) {
  const [raw, setPick] = useState<[number, number] | null>(null)
  // A pick outlives a universe change; drop it once it points past the coins.
  const pick = raw && raw[0] < syms.length && raw[1] < syms.length ? raw : null
  const pair = pick ? m[pick[0]][pick[1]] : null
  return (
    <>
      <div className="table-scroll">
        <table className={'cx-matrix' + (compact ? ' compact' : '')} aria-label="Correlation matrix">
          <thead>
            <tr>
              <th />
              {order.map((j) => (
                <th key={syms[j]} scope="col">
                  <span>{base(syms[j])}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {order.map((i) => (
              <tr key={syms[i]}>
                <th scope="row">
                  <button type="button" className="cx-coin" onClick={() => openChart(syms[i])} title="Open on the chart">
                    {base(syms[i])}
                  </button>
                </th>
                {order.map((j) => {
                  const v = m[i][j]
                  const on = pick && pick[0] === i && pick[1] === j
                  const label = base(syms[i]) + ' × ' + base(syms[j]) + ' ρ ' + fmt2(v)
                  return (
                    <td
                      key={syms[j]}
                      className={'cx-cell' + (i === j ? ' diag' : '') + (on ? ' on' : '') + (v == null ? ' na' : '')}
                      style={{ background: i === j ? undefined : corrBg(v) }}
                      title={label}
                      aria-label={label}
                      onPointerEnter={(e) => e.pointerType === 'mouse' && setPick([i, j])}
                      onClick={() => setPick([i, j])}
                    >
                      {i === j ? '' : v == null ? '·' : compact ? '' : v.toFixed(2).replace(/^(-?)0\./, '$1.')}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="cx-detail">
        {pick ? (
          <>
            <strong>
              {base(syms[pick[0]])} × {base(syms[pick[1]])}
            </strong>
            <span>ρ {pair == null ? 'n/a (too few bars)' : pair.toFixed(3)}</span>
          </>
        ) : (
          <span className="cx-muted">Hover or tap a cell for the pair's correlation.</span>
        )}
        <span className="cx-muted">{bars} bars</span>
      </div>
    </>
  )
}

// --- rolling correlation ----------------------------------------------------

function RollingChart({ times, vsBtc, vsEth, sym }: { times: number[]; vsBtc: Array<number | null>; vsEth: Array<number | null> | null; sym: string }) {
  const [ref, width] = useWidth<HTMLDivElement>()
  const H = 200
  const pad = { l: 34, r: 8, t: 8, b: 20 }
  const W = Math.max(width, 0)
  const pw = W - pad.l - pad.r
  const ph = H - pad.t - pad.b
  const n = vsBtc.length
  const xOf = (i: number) => pad.l + (n > 1 ? (i / (n - 1)) * pw : pw / 2)
  const yOf = (v: number) => pad.t + ((1 - v) / 2) * ph
  const path = (s: Array<number | null>) => {
    let d = ''
    let pen = false
    s.forEach((v, i) => {
      if (v == null) {
        pen = false
        return
      }
      d += (pen ? 'L' : 'M') + xOf(i).toFixed(1) + ' ' + yOf(v).toFixed(1)
      pen = true
    })
    return d
  }
  const ticks = [0, Math.floor(n / 3), Math.floor((2 * n) / 3), n - 1].filter((i, k, a) => i >= 0 && a.indexOf(i) === k)
  const dateOf = (i: number) => (times[i] ? new Date(times[i]).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '')
  const last = (s: Array<number | null> | null) => {
    if (!s) return null
    for (let i = s.length - 1; i >= 0; i--) if (s[i] != null) return s[i]
    return null
  }
  return (
    <div ref={ref} className="cx-chart">
      {W > 0 && n > 0 && (
        <svg width={W} height={H} role="img" aria-label={'Rolling ' + ROLL_WINDOW + '-bar correlation of ' + base(sym) + ' to BTC and ETH'}>
          {[-1, -0.5, 0, 0.5, 1].map((v) => (
            <g key={v}>
              <line className={v === 0 ? 'cx-axis-mid' : 'cx-axis'} x1={pad.l} x2={pad.l + pw} y1={yOf(v)} y2={yOf(v)} />
              <text className="cx-tick" x={pad.l - 4} y={yOf(v) + 3} textAnchor="end">
                {v}
              </text>
            </g>
          ))}
          {ticks.map((i) => (
            <text key={i} className="cx-tick" x={xOf(i)} y={H - 6} textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}>
              {dateOf(i)}
            </text>
          ))}
          <path className="cx-line-btc" d={path(vsBtc)} />
          {vsEth && <path className="cx-line-eth" d={path(vsEth)} />}
        </svg>
      )}
      <div className="cx-legend">
        <span className="cx-line-btc-sw">vs BTC {fmt2(last(vsBtc))}</span>
        {vsEth && <span className="cx-line-eth-sw">vs ETH {fmt2(last(vsEth))}</span>}
      </div>
    </div>
  )
}

// --- seasonality ------------------------------------------------------------

function SeasonGrid({ s, clock }: { s: ReturnType<typeof seasonality>; clock: ClockMode }) {
  const max = Math.max(0, ...s.grid.flat().map((v) => v ?? 0))
  const offset = clock === 'utc' ? 0 : localOffsetHours()
  const segs = sessionSegments(offset)
  const hours = Array.from({ length: 24 }, (_, h) => h)
  const isMax = (d: number, h: number) => s.maxCell && s.maxCell[0] === d && s.maxCell[1] === h
  const isMin = (d: number, h: number) => s.minCell && s.minCell[0] === d && s.minCell[1] === h
  return (
    <div className="cx-season-wrap">
      <div className="cx-season" role="img" aria-label="Average absolute hourly return by weekday and hour">
        <div className="cx-s-corner" />
        {hours.map((h) => (
          <div key={'h' + h} className={'cx-s-hour' + (h === s.maxHour ? ' hot' : h === s.minHour ? ' cold' : '')} title={hh(h) + ':00'}>
            {h % 3 === 0 ? hh(h) : ''}
          </div>
        ))}
        {s.grid.map((row, d) => (
          <div key={'r' + d} className="cx-s-row">
            <div className="cx-s-day">{WEEKDAYS[d]}</div>
            {row.map((v, h) => (
              <div
                key={h}
                className={'cx-s-cell' + (isMax(d, h) ? ' max' : isMin(d, h) ? ' min' : '')}
                style={{ background: v == null || !max ? undefined : `color-mix(in srgb, var(--amber) ${Math.round((v / max) * 88)}%, transparent)` }}
                title={WEEKDAYS[d] + ' ' + hh(h) + ':00 · ' + (v == null ? 'no bars' : v.toFixed(2) + '% avg |move| (' + s.counts[d][h] + ' bars)')}
              />
            ))}
          </div>
        ))}
        <div className="cx-s-row all">
          <div className="cx-s-day">All</div>
          {s.byHour.map((v, h) => (
            <div
              key={h}
              className={'cx-s-cell' + (h === s.maxHour ? ' max' : h === s.minHour ? ' min' : '')}
              style={{ background: v == null || !max ? undefined : `color-mix(in srgb, var(--amber) ${Math.round((v / max) * 88)}%, transparent)` }}
              title={hh(h) + ':00 every day · ' + (v == null ? 'no bars' : v.toFixed(2) + '% avg |move|')}
            />
          ))}
        </div>
        {[0, 1].map((row) => (
          <div key={'s' + row} className="cx-s-sessions">
            <div className="cx-s-day" />
            {segs
              .filter((x) => x.row === row)
              .map((x, k) => (
                <div key={k} className={'cx-s-band ' + x.label.replace(/\s/g, '').toLowerCase()} style={{ gridColumn: x.from + 2 + ' / ' + (x.to + 2) }}>
                  {x.to - x.from >= 3 ? x.label : ''}
                </div>
              ))}
          </div>
        ))}
      </div>
    </div>
  )
}

// --- panel ------------------------------------------------------------------

export function CorrelationsPanel() {
  const [mode, setMode] = useState<Mode>(() => (readLS(KEY_MODE, 'top') === 'custom' ? 'custom' : 'top'))
  const [tf, setTf] = useState<Tf>(() => {
    const v = readLS(KEY_TF, '1h')
    return TFS.some((t) => t.id === v) ? (v as Tf) : '1h'
  })
  const [customText, setCustomText] = useState(() => readLS(KEY_CUSTOM, 'ETH, SOL, BNB, XRP, DOGE'))
  const [custom, setCustom] = useState<string[]>(() => parseCustomList(readLS(KEY_CUSTOM, 'ETH, SOL, BNB, XRP, DOGE')).syms)
  const [unknown, setUnknown] = useState<string[]>([])
  const [order, setOrder] = useState<Order>('btc')
  const [sel, setSel] = useState<string>(ETH)
  const [clock, setClock] = useState<ClockMode>('utc')
  const { syms, err: uniErr } = useUniverse(mode, custom)
  // The matrix card mounts only once the universe is known.
  const [gridRef, gridW] = useWidth<HTMLDivElement>(syms != null)
  const { series, failed, progress, lastDone } = useSweep(syms, tf)
  const now = useTick(15_000, [PRO_TAB])
  const spec = TFS.find((t) => t.id === tf) ?? TFS[0]

  const pickMode = (m: Mode) => {
    setMode(m)
    writeLS(KEY_MODE, m)
  }
  const pickTf = (t: Tf) => {
    setTf(t)
    writeLS(KEY_TF, t)
  }
  const applyCustom = async () => {
    const allow = await loadCryptoPerpSet()
    const r = parseCustomList(customText, allow)
    setCustom(r.syms)
    setUnknown(r.unknown)
    writeLS(KEY_CUSTOM, customText)
  }

  // Everything hangs off BTC's clock: it is the first coin fetched.
  const btc = series[BTC]
  const loaded = useMemo(() => (syms ?? []).filter((s) => series[s] && btc), [syms, series, btc])
  const rets = useMemo(() => {
    const out: Record<string, number[]> = {}
    if (!btc) return out
    for (const s of loaded) out[s] = alignedReturns(btc.times, series[s])
    return out
  }, [loaded, series, btc])
  const matrix = useMemo(() => corrMatrix(loaded.map((s) => rets[s])), [loaded, rets])
  const ordered = useMemo(
    () => (order === 'btc' ? orderByRef(matrix, Math.max(0, loaded.indexOf(BTC))) : clusterOrder(matrix)),
    [order, matrix, loaded],
  )
  const stats = useMemo(() => loaded.map((s) => coinStats(s, rets[s], rets[BTC] ?? [], spec.barsPerYear, s === BTC)), [loaded, rets, spec])
  const sortedStats = useMemo(
    () => [...stats].sort((a, b) => (a.sym === BTC ? -1 : b.sym === BTC ? 1 : (b.corr ?? -2) - (a.corr ?? -2))),
    [stats],
  )
  const { btcLike, independent } = useMemo(() => callouts(stats), [stats])

  // The coin under study must be in the universe; fall back to the first alt.
  const selSym = !syms || syms.includes(sel) ? sel : (syms.find((s) => s !== BTC) ?? BTC)
  const rolling = useMemo(() => {
    const a = rets[selSym]
    const b = rets[BTC]
    if (!a || !b || !btc) return null
    const e = selSym !== ETH && rets[ETH] ? rollingCorr(a, rets[ETH]) : null
    return { times: btc.times.slice(1), vsBtc: rollingCorr(a, b), vsEth: e }
  }, [rets, selSym, btc])

  const season = usePoll(() => loadSeasonKlines(selSym), KLINE_TTL_MS, 'season:' + selSym)
  const seasonStats = useMemo(() => (season.data ? seasonality(season.data.times, season.data.closes, clock) : null), [season.data, clock])

  if (!syms) {
    return (
      <div className="card pro-empty">
        {uniErr ? "Couldn't load Binance futures tickers — retrying" : 'Loading the top ' + UNIVERSE_N + ' Binance USDT perps…'}
      </div>
    )
  }

  const nFailed = Object.keys(failed).length
  const stale = lastDone != null && now - lastDone > KLINE_TTL_MS * 2
  const bars = btc ? btc.times.length - 1 : 0
  const offsetLabel = clock === 'utc' ? 'UTC' : 'local (UTC' + (localOffsetHours() >= 0 ? '+' : '') + localOffsetHours() + ')'

  return (
    <div className="cx">
      <div className="card cx-status">
        <div className="cx-controls">
          <div className="cx-seg" role="group" aria-label="Universe">
            <button type="button" className={mode === 'top' ? 'on' : ''} onClick={() => pickMode('top')}>
              Top {UNIVERSE_N} by volume
            </button>
            <button type="button" className={mode === 'custom' ? 'on' : ''} onClick={() => pickMode('custom')}>
              Custom
            </button>
          </div>
          <div className="cx-seg" role="group" aria-label="Timeframe">
            {TFS.map((t) => (
              <button key={t.id} type="button" className={t.id === tf ? 'on' : ''} onClick={() => pickTf(t.id)}>
                {t.label}
              </button>
            ))}
          </div>
          <span className="cx-badges">
            {progress && (
              <span className="cx-badge">
                Loading {progress.done}/{progress.total}
              </span>
            )}
            {lastDone != null && !progress && <span className="cx-badge">Updated {ago(now - lastDone)}</span>}
            {stale && <span className="cx-badge cx-badge-warn">Stale</span>}
            {nFailed > 0 && !progress && (
              <span className="cx-badge cx-badge-warn" title="Those coins are retried on the next sweep">
                {nFailed} coins failed — retrying
              </span>
            )}
          </span>
        </div>
        {mode === 'custom' && (
          <form
            className="cx-custom"
            onSubmit={(e) => {
              e.preventDefault()
              void applyCustom()
            }}
          >
            <input
              type="text"
              value={customText}
              onChange={(e) => setCustomText(e.target.value)}
              aria-label={'Coins, comma separated, up to ' + MAX_CUSTOM}
              placeholder="ETH, SOL, BNB, XRP…"
              spellCheck={false}
            />
            <button type="submit">Apply</button>
            <span className="cx-muted">
              Up to {MAX_CUSTOM} Binance USDT perps; BTC is always included.
              {unknown.length > 0 && <> Not found: {unknown.join(', ')}.</>}
            </span>
          </form>
        )}
        <div className="pro-note">
          Binance USDT-M perps · {syms.length} coins · {spec.label}: Pearson correlation of log returns over the last {spec.limit} bars.
          Pairs need {MIN_PAIRS}+ shared bars; a coin listed mid-window counts from its first bar.
        </div>
      </div>

      <div className="card" ref={gridRef}>
        <div className="cx-head">
          <h3 className="cx-title">Correlation matrix · {spec.label}</h3>
          <div className="cx-seg" role="group" aria-label="Order">
            <button type="button" className={order === 'btc' ? 'on' : ''} onClick={() => setOrder('btc')}>
              By ρ to BTC
            </button>
            <button type="button" className={order === 'cluster' ? 'on' : ''} onClick={() => setOrder('cluster')}>
              Clustered
            </button>
          </div>
        </div>
        {loaded.length < 2 ? (
          <div className="pro-empty">{btc ? 'Loading the other coins…' : failed[BTC] ? "Couldn't load BTC klines — retrying" : 'Loading BTC klines…'}</div>
        ) : (
          <MatrixView syms={loaded} m={matrix} order={ordered} compact={gridW < 40 + loaded.length * 34} bars={bars} />
        )}
        <div className="pro-note">
          Green = move together, red = move opposite, faint = unrelated. Clustered order groups coins by average
          correlation (average-linkage), so blocks that trade as one show up. Source: Binance futures klines, close to close.
        </div>
      </div>

      <div className="card">
        <div className="cx-head">
          <h3 className="cx-title">Beta, correlation and volatility vs BTC</h3>
          <div className="cx-callouts">
            {btcLike && (
              <span className="cx-callout">
                Most BTC-like: <strong>{base(btcLike.sym)}</strong> ρ {fmt2(btcLike.corr)}
              </span>
            )}
            {independent && (
              <span className="cx-callout">
                Most independent: <strong>{base(independent.sym)}</strong> ρ {fmt2(independent.corr)}
              </span>
            )}
          </div>
        </div>
        {stats.length === 0 ? (
          <div className="pro-empty">Waiting for klines…</div>
        ) : (
          <div className="table-scroll cx-stats">
            <table className="pro-table">
              <thead>
                <tr>
                  <th>Coin</th>
                  <th title="Pearson correlation of log returns with BTC">ρ BTC</th>
                  <th title="OLS slope of the coin's returns on BTC's: 1.5 = moves 1.5× BTC on average">β BTC</th>
                  <th title={'Sample stdev of ' + tf + ' log returns × √' + spec.barsPerYear + ' bars/year'}>Ann. vol</th>
                  <th title="Bars with a return in this window">Bars</th>
                </tr>
              </thead>
              <tbody>
                {sortedStats.map((r) => (
                  <tr key={r.sym} className={r.sym === selSym ? 'on' : ''}>
                    <td>
                      <button type="button" className="cx-coin" onClick={() => setSel(r.sym)} title="Study this coin below">
                        {base(r.sym)}
                      </button>
                    </td>
                    <td className={r.corr == null ? '' : r.corr >= 0.7 ? 'pro-up' : r.corr < 0.3 ? 'pro-down' : ''}>{fmt2(r.corr)}</td>
                    <td>{fmt2(r.beta)}</td>
                    <td>{fmtPct(r.vol)}</td>
                    <td className="cx-muted">{r.bars}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="pro-note">
          Annualised volatility = sample stdev of {tf} log returns × √{spec.barsPerYear}. ρ coloured green ≥ 0.70, red &lt; 0.30. Click a coin to
          study it in the two panels below.
        </div>
      </div>

      <div className="card">
        <div className="cx-head">
          <h3 className="cx-title">
            Rolling {ROLL_WINDOW}-bar correlation · {base(selSym)} · {tf}
          </h3>
          <label className="cx-pick">
            Coin
            <select value={selSym} onChange={(e) => setSel(e.target.value)} aria-label="Coin to study">
              {syms
                .filter((s) => s !== BTC)
                .map((s) => (
                  <option key={s} value={s}>
                    {base(s)}
                  </option>
                ))}
            </select>
          </label>
        </div>
        {selSym === BTC ? (
          <div className="pro-empty">Add a second coin to compare with BTC.</div>
        ) : !rolling ? (
          <div className="pro-empty">{failed[selSym] ? "Couldn't load " + base(selSym) + ' klines — retrying' : 'Loading ' + base(selSym) + '…'}</div>
        ) : (
          <RollingChart times={rolling.times} vsBtc={rolling.vsBtc} vsEth={rolling.vsEth} sym={selSym} />
        )}
        <div className="pro-note">
          Pearson over the trailing {ROLL_WINDOW} {tf} bars at each point, −1 to +1. A drop toward 0 means the coin is trading on its own
          story; a rise toward 1 means it is just following BTC.
        </div>
      </div>

      <div className="card">
        <div className="cx-head">
          <h3 className="cx-title">When {base(selSym)} moves · hour × weekday</h3>
          <div className="cx-seg" role="group" aria-label="Clock">
            <button type="button" className={clock === 'utc' ? 'on' : ''} onClick={() => setClock('utc')}>
              UTC
            </button>
            <button type="button" className={clock === 'local' ? 'on' : ''} onClick={() => setClock('local')}>
              Local
            </button>
          </div>
        </div>
        {seasonStats && seasonStats.bars > 0 ? (
          <>
            <SeasonGrid s={seasonStats} clock={clock} />
            <div className="cx-detail">
              {seasonStats.maxHour != null && (
                <span>
                  Most volatile hour: <strong className="cx-hot">{hh(seasonStats.maxHour)}:00</strong> {offsetLabel}, avg |move|{' '}
                  {seasonStats.byHour[seasonStats.maxHour]?.toFixed(2)}%
                </span>
              )}
              {seasonStats.minHour != null && (
                <span>
                  Quietest: <strong className="cx-cold">{hh(seasonStats.minHour)}:00</strong>, {seasonStats.byHour[seasonStats.minHour]?.toFixed(2)}%
                </span>
              )}
              {season.error && <span className="cx-badge cx-badge-warn">Couldn't refresh</span>}
            </div>
          </>
        ) : (
          <div className="pro-empty">{season.error ? "Couldn't load 1h klines for " + base(selSym) + ' — retrying' : 'Loading 90 days of 1h klines for ' + base(selSym) + '…'}</div>
        )}
        <div className="pro-note">
          Average absolute 1h log return (%) by the bar's open hour, {seasonStats ? seasonStats.bars : 0} bars ≈ 90 days, {offsetLabel}.
          Darker = bigger typical move; red outline = busiest cell / hour, blue = quietest. Sessions: Asia 00–08, London 08–16, New York
          13–21 UTC, shifted to the chosen clock. Past behaviour, not a forecast.
        </div>
      </div>
    </div>
  )
}
