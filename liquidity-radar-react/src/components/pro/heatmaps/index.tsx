// Pro Desk section: Heatmaps. A CoinGlass-style RSI heatmap (scatter of the
// top Binance USDT perps by RSI), a coin x timeframe RSI grid, overbought /
// oversold counts per timeframe and an RSI divergence scanner.
//
// Data: Binance USDT-M futures public REST (see features/pro/heatmaps/rsiScan).
// The scan walks the coins in small batches and fills the views in as answers
// arrive; it pauses while the page is hidden or another tab is open.
import { useEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { getActiveTab, setSymbol, subscribeActiveTab, switchTab } from '../../../features/actions/userActions'
import { CACHE_MS, DIV_LOOKBACK, TFS, UNIVERSE_SIZE, loadTf, loadUniverse } from '../../../features/pro/heatmaps/rsiScan'
import type { Tf, TfResult } from '../../../features/pro/heatmaps/rsiScan'
import { OVERBOUGHT, OVERSOLD, countZones, rsiZone } from '../../../features/pro/heatmaps/rsiMath'
import type { DivType, TickerRow } from '../../../features/pro/heatmaps/rsiMath'
import { useTick } from '../../useTick'
import './heatmaps.css'

const BATCH = 4 // coins per batch: 4 coins x 4 timeframes = 16 klines calls
const RETRY_MS = 30_000
const PRO_TAB = 'pro'

type Results = Record<string, TfResult>
const key = (sym: string, tf: Tf) => sym + '|' + tf
const base = (sym: string) => sym.replace(/USDT$/, '')
const fmt = (v: number, d = 1) => v.toFixed(d)
const pct = (v: number) => (v > 0 ? '+' : '') + v.toFixed(2) + '%'

const DIV_LABEL: Record<DivType, string> = {
  bull: 'Bullish',
  bear: 'Bearish',
  hbull: 'Hidden bull',
  hbear: 'Hidden bear',
}

function openChart(sym: string): void {
  // Same hand-off as the Screener: the Charts tab, then the coin.
  switchTab('multichart')
  void setSymbol(sym, { keepTab: true })
}

function rsiCellClass(v: number | undefined): string {
  if (v == null) return 'hm-cell'
  if (v >= 80) return 'hm-cell hm-ob2'
  if (v >= OVERBOUGHT) return 'hm-cell hm-ob'
  if (v >= 60) return 'hm-cell hm-warm'
  if (v <= 20) return 'hm-cell hm-os2'
  if (v <= OVERSOLD) return 'hm-cell hm-os'
  if (v <= 40) return 'hm-cell hm-cool'
  return 'hm-cell'
}

function ago(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  return s < 60 ? s + 's ago' : Math.round(s / 60) + 'm ago'
}

// --- data hook --------------------------------------------------------------

function useRsiScan() {
  const [universe, setUniverse] = useState<TickerRow[] | null>(null)
  const [uniErr, setUniErr] = useState<string | null>(null)
  const [results, setResults] = useState<Results>({})
  const [failed, setFailed] = useState<Record<string, true>>({})
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [lastSweep, setLastSweep] = useState<number | null>(null)

  useEffect(() => {
    let alive = true
    let running = false
    let timer: ReturnType<typeof setTimeout> | null = null
    let lastDone = 0
    const isStale = () => !alive
    // Work only for someone looking: page visible and the Pro Desk tab open
    // (WhenTab keeps this panel mounted after the first visit).
    const seen = () => !document.hidden && getActiveTab() === PRO_TAB

    const schedule = (ms: number) => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        void sweep()
      }, ms)
    }

    const sweep = async (): Promise<void> => {
      if (!alive || running) return
      if (!seen()) return // resumed by onWake
      running = true
      try {
        let rows: TickerRow[]
        try {
          rows = (await loadUniverse(isStale)).rows
          if (!alive) return
          setUniverse(rows)
          setUniErr(null)
        } catch (e) {
          if (!alive) return
          setUniErr(e instanceof Error ? e.message : 'network')
          schedule(RETRY_MS)
          return
        }
        const total = rows.length * TFS.length
        let done = 0
        setProgress({ done, total })
        for (let i = 0; i < rows.length; i += BATCH) {
          if (!alive) return
          if (!seen()) {
            // Paused mid-sweep: onWake starts a fresh one, and the 3-minute
            // cache makes the part already done free.
            setProgress(null)
            return
          }
          const jobs = rows.slice(i, i + BATCH).flatMap((r) => TFS.map((tf) => ({ sym: r.symbol, tf })))
          const settled = await Promise.allSettled(jobs.map((j) => loadTf(j.sym, j.tf, isStale)))
          if (!alive) return
          const ok: Results = {}
          const bad: string[] = []
          settled.forEach((s, k) => {
            const id = key(jobs[k].sym, jobs[k].tf)
            if (s.status === 'fulfilled') ok[id] = s.value
            else bad.push(id)
          })
          setResults((prev) => ({ ...prev, ...ok }))
          setFailed((prev) => {
            const next = { ...prev }
            Object.keys(ok).forEach((id) => delete next[id])
            bad.forEach((id) => (next[id] = true))
            return next
          })
          done += jobs.length
          setProgress({ done, total })
        }
        lastDone = Date.now()
        setLastSweep(lastDone)
        setProgress(null)
        schedule(CACHE_MS)
      } finally {
        running = false
      }
    }

    const onWake = () => {
      if (!seen() || running) return
      // Back on the tab: refresh now if the last full sweep is due.
      if (Date.now() - lastDone >= CACHE_MS) {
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
  }, [])

  return { universe, uniErr, results, failed, progress, lastSweep }
}

// --- scatter ----------------------------------------------------------------

type XMode = 'rank' | 'change'

function useWidth<T extends HTMLElement>(): [RefObject<T | null>, number] {
  const ref = useRef<T>(null)
  const [w, setW] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver((es) => setW(Math.floor(es[0].contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, w]
}

function Scatter({
  rows,
  results,
  tf,
  xMode,
  sel,
  onSel,
}: {
  rows: TickerRow[]
  results: Results
  tf: Tf
  xMode: XMode
  sel: string | null
  onSel: (sym: string) => void
}) {
  const [ref, width] = useWidth<HTMLDivElement>()
  const H = 280
  const pad = { l: 30, r: 10, t: 10, b: 24 }
  const W = Math.max(width, 0)
  const pw = W - pad.l - pad.r
  const ph = H - pad.t - pad.b

  const pts = rows
    .map((r, i) => ({ r, i, v: results[key(r.symbol, tf)]?.rsi }))
    .filter((p): p is { r: TickerRow; i: number; v: number } => p.v != null)

  // 24h change axis: symmetric around 0 so up and down read the same way.
  const maxAbs = Math.max(1, ...rows.map((r) => Math.abs(r.changePct)))
  const span = Math.ceil(maxAbs)
  const xOf = (r: TickerRow, i: number) =>
    xMode === 'rank'
      ? pad.l + (rows.length > 1 ? (i / (rows.length - 1)) * pw : pw / 2)
      : pad.l + ((r.changePct + span) / (2 * span)) * pw
  const yOf = (v: number) => pad.t + (1 - v / 100) * ph
  const showLabels = W >= 520

  return (
    <div ref={ref} className="hm-scatter">
      {W > 0 && (
        <svg width={W} height={H} role="img" aria-label={'RSI(14) ' + tf + ' by coin'}>
          <rect className="hm-zone-ob" x={pad.l} y={yOf(100)} width={pw} height={yOf(OVERBOUGHT) - yOf(100)} />
          <rect className="hm-zone-os" x={pad.l} y={yOf(OVERSOLD)} width={pw} height={yOf(0) - yOf(OVERSOLD)} />
          {[0, 30, 50, 70, 100].map((v) => (
            <g key={v}>
              <line className={v === 50 ? 'hm-axis-mid' : 'hm-axis'} x1={pad.l} x2={pad.l + pw} y1={yOf(v)} y2={yOf(v)} />
              <text className="hm-tick" x={pad.l - 4} y={yOf(v) + 3} textAnchor="end">
                {v}
              </text>
            </g>
          ))}
          {xMode === 'change' && (
            <>
              <line className="hm-axis-mid" x1={pad.l + pw / 2} x2={pad.l + pw / 2} y1={pad.t} y2={pad.t + ph} />
              {[-span, 0, span].map((v) => (
                <text key={v} className="hm-tick" x={pad.l + ((v + span) / (2 * span)) * pw} y={H - 8} textAnchor="middle">
                  {(v > 0 ? '+' : '') + v + '%'}
                </text>
              ))}
            </>
          )}
          {xMode === 'rank' && (
            <text className="hm-tick" x={pad.l + pw / 2} y={H - 8} textAnchor="middle">
              coins by 24h volume (left = largest)
            </text>
          )}
          {pts.map(({ r, i, v }) => {
            const x = xOf(r, i)
            const y = yOf(v)
            const z = rsiZone(v)
            const on = sel === r.symbol
            return (
              <g
                key={r.symbol}
                className={'hm-dot hm-dot-' + z + (on ? ' on' : '')}
                onPointerEnter={(e) => e.pointerType === 'mouse' && onSel(r.symbol)}
                onClick={() => onSel(r.symbol)}
              >
                <title>{base(r.symbol) + ' RSI ' + fmt(v) + ' · 24h ' + pct(r.changePct)}</title>
                <circle cx={x} cy={y} r={on ? 7 : 5} />
                {(showLabels || on) && (
                  <text x={x} y={y - 9} textAnchor="middle">
                    {base(r.symbol)}
                  </text>
                )}
              </g>
            )
          })}
        </svg>
      )}
    </div>
  )
}

// --- grid -------------------------------------------------------------------

type SortCol = 'vol' | 'coin' | 'chg' | Tf
type Sort = { col: SortCol; dir: 1 | -1 }

function Grid({
  rows,
  results,
  failed,
  showHidden,
}: {
  rows: TickerRow[]
  results: Results
  failed: Record<string, true>
  showHidden: boolean
}) {
  const [sort, setSort] = useState<Sort>({ col: 'vol', dir: -1 })
  const order = useMemo(() => {
    const val = (r: TickerRow, i: number): number | string => {
      if (sort.col === 'vol') return -i // rows arrive largest volume first
      if (sort.col === 'coin') return r.symbol
      if (sort.col === 'chg') return r.changePct
      return results[key(r.symbol, sort.col)]?.rsi ?? Number.NaN
    }
    return rows
      .map((r, i) => ({ r, v: val(r, i) }))
      .sort((a, b) => {
        // Not-yet-loaded cells sink to the bottom whichever way you sort.
        const an = typeof a.v === 'number' && Number.isNaN(a.v)
        const bn = typeof b.v === 'number' && Number.isNaN(b.v)
        if (an !== bn) return an ? 1 : -1
        if (a.v < b.v) return -sort.dir
        if (a.v > b.v) return sort.dir
        return 0
      })
      .map((x) => x.r)
  }, [rows, results, sort])

  const head = (col: SortCol, label: string) => (
    <th scope="col" key={col} aria-sort={sort.col === col ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
      <button
        type="button"
        className="hm-sort"
        onClick={() => setSort((s) => (s.col === col ? { col, dir: s.dir === 1 ? -1 : 1 } : { col, dir: col === 'coin' ? 1 : -1 }))}
      >
        {label}
        {sort.col === col ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}
      </button>
    </th>
  )

  return (
    <div className="table-scroll">
      <table className="pro-table hm-grid">
        <thead>
          <tr>
            {head('coin', 'Coin')}
            {head('chg', '24h %')}
            {TFS.map((tf) => head(tf, tf))}
            <th scope="col" title="Divergences found on the closed bars, all timeframes">Div</th>
          </tr>
        </thead>
        <tbody>
          {order.map((r) => {
            let divs = 0
            TFS.forEach((tf) => {
              const d = results[key(r.symbol, tf)]?.divs ?? []
              divs += d.filter((x) => showHidden || x.type === 'bull' || x.type === 'bear').length
            })
            return (
              <tr key={r.symbol}>
                <td>
                  <button type="button" className="hm-coin" onClick={() => openChart(r.symbol)} title="Open on the chart">
                    {base(r.symbol)}
                  </button>
                </td>
                <td className={r.changePct >= 0 ? 'pro-up' : 'pro-down'}>{pct(r.changePct)}</td>
                {TFS.map((tf) => {
                  const id = key(r.symbol, tf)
                  const v = results[id]?.rsi
                  return (
                    <td key={tf} className={rsiCellClass(v)} title={failed[id] ? "Couldn't load — retrying next scan" : undefined}>
                      {v != null ? fmt(v) : failed[id] ? '!' : '·'}
                    </td>
                  )
                })}
                <td className="hm-divn">{divs || ''}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

// --- divergences ------------------------------------------------------------

function Divergences({ rows, results, showHidden }: { rows: TickerRow[]; results: Results; showHidden: boolean }) {
  const [tfFilter, setTfFilter] = useState<Tf | 'all'>('all')
  const list = useMemo(() => {
    const out: Array<{ sym: string; tf: Tf } & TfResult['divs'][number]> = []
    rows.forEach((r) =>
      TFS.forEach((tf) => {
        if (tfFilter !== 'all' && tf !== tfFilter) return
        ;(results[key(r.symbol, tf)]?.divs ?? []).forEach((d) => {
          if (!showHidden && (d.type === 'hbull' || d.type === 'hbear')) return
          out.push({ sym: r.symbol, tf, ...d })
        })
      }),
    )
    // Freshest first, then the strongest disagreement.
    return out.sort((a, b) => a.barsAgo - b.barsAgo || Math.abs(b.rsiDelta) - Math.abs(a.rsiDelta))
  }, [rows, results, showHidden, tfFilter])

  return (
    <>
      <div className="hm-seg" role="group" aria-label="Divergence timeframe">
        {(['all', ...TFS] as const).map((t) => (
          <button key={t} type="button" className={tfFilter === t ? 'on' : ''} onClick={() => setTfFilter(t)}>
            {t === 'all' ? 'All TF' : t}
          </button>
        ))}
      </div>
      {list.length === 0 ? (
        <div className="pro-empty">No divergence on the latest swing pivot{tfFilter === 'all' ? '' : ' (' + tfFilter + ')'} yet.</div>
      ) : (
        <div className="table-scroll hm-divs">
          <table className="pro-table">
            <thead>
              <tr>
                <th scope="col">Coin</th>
                <th scope="col">TF</th>
                <th scope="col">Type</th>
                <th scope="col" title="Bars since the confirming pivot (closed bars)">Bars ago</th>
                <th scope="col" title="RSI points from the earlier pivot to the later one">ΔRSI</th>
                <th scope="col" title="Price move between the two pivots (lows for bullish, highs for bearish)">ΔPrice</th>
                <th scope="col">Strength</th>
              </tr>
            </thead>
            <tbody>
              {list.map((d) => (
                <tr key={d.sym + d.tf + d.type}>
                  <td>
                    <button type="button" className="hm-coin" onClick={() => openChart(d.sym)} title="Open on the chart">
                      {base(d.sym)}
                    </button>
                  </td>
                  <td>{d.tf}</td>
                  <td className={d.type === 'bull' || d.type === 'hbull' ? 'pro-up' : 'pro-down'}>{DIV_LABEL[d.type]}</td>
                  <td>{d.barsAgo}</td>
                  <td>{(d.rsiDelta > 0 ? '+' : '') + fmt(d.rsiDelta)}</td>
                  <td>{pct(d.pricePct)}</td>
                  <td className={'hm-str hm-str-' + d.strength}>{d.strength}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}

// --- panel ------------------------------------------------------------------

export function HeatmapsPanel() {
  const { universe, uniErr, results, failed, progress, lastSweep } = useRsiScan()
  const now = useTick(15_000, [PRO_TAB])
  const [tf, setTf] = useState<Tf>('1h')
  const [xMode, setXMode] = useState<XMode>('rank')
  const [showHidden, setShowHidden] = useState(false)
  const [sel, setSel] = useState<string | null>(null)

  if (!universe) {
    return (
      <div className="card pro-empty">
        {uniErr ? "Couldn't load Binance futures tickers — retrying" : 'Loading the top ' + UNIVERSE_SIZE + ' Binance USDT perps…'}
      </div>
    )
  }

  // Stale: no completed sweep in two refresh periods (rate limit, offline).
  const stale = lastSweep != null && now - lastSweep > CACHE_MS * 2
  const selRow = sel ? universe.find((r) => r.symbol === sel) : undefined
  const nFailed = Object.keys(failed).length

  return (
    <div className="hm">
      <div className="card hm-status">
        <span>
          Binance USDT-M perps · top {universe.length} by 24h quote volume · RSI(14) Wilder, {TFS.join(' / ')}
        </span>
        <span className="hm-badges">
          {progress && (
            <span className="hm-badge">
              Scanning {progress.done}/{progress.total}
            </span>
          )}
          {lastSweep != null && !progress && <span className="hm-badge">Updated {ago(now - lastSweep)}</span>}
          {stale && <span className="hm-badge hm-badge-warn">Stale</span>}
          {uniErr && <span className="hm-badge hm-badge-warn">Couldn't refresh tickers — retrying</span>}
          {nFailed > 0 && !progress && (
            <span className="hm-badge hm-badge-warn" title="Those cells are retried on the next scan">
              {nFailed} charts failed — retrying
            </span>
          )}
        </span>
      </div>

      <div className="hm-summary">
        {TFS.map((t) => {
          const c = countZones(universe.map((r) => results[key(r.symbol, t)]?.rsi))
          return (
            <button key={t} type="button" className={'card hm-sum' + (t === tf ? ' on' : '')} onClick={() => setTf(t)}>
              <div className="hm-sum-tf">{t}</div>
              <div className="hm-sum-row">
                <span className="pro-down" title={'RSI ≥ ' + OVERBOUGHT}>
                  OB {c.ob}
                </span>
                <span className="pro-up" title={'RSI ≤ ' + OVERSOLD}>
                  OS {c.os}
                </span>
              </div>
              <div className="hm-sum-n">
                {c.total}/{universe.length} coins
              </div>
            </button>
          )
        })}
      </div>

      <div className="card">
        <div className="hm-head">
          <h3 className="hm-title">RSI heatmap · {tf}</h3>
          <div className="hm-controls">
            <div className="hm-seg" role="group" aria-label="Timeframe">
              {TFS.map((t) => (
                <button key={t} type="button" className={t === tf ? 'on' : ''} onClick={() => setTf(t)}>
                  {t}
                </button>
              ))}
            </div>
            <div className="hm-seg" role="group" aria-label="Horizontal axis">
              <button type="button" className={xMode === 'rank' ? 'on' : ''} onClick={() => setXMode('rank')}>
                By volume
              </button>
              <button type="button" className={xMode === 'change' ? 'on' : ''} onClick={() => setXMode('change')}>
                By 24h %
              </button>
            </div>
          </div>
        </div>
        <Scatter rows={universe} results={results} tf={tf} xMode={xMode} sel={sel} onSel={setSel} />
        <div className="hm-detail">
          {selRow ? (
            <>
              <strong>{base(selRow.symbol)}</strong>
              {TFS.map((t) => {
                const v = results[key(selRow.symbol, t)]?.rsi
                return (
                  <span key={t} className={v != null ? 'hm-z-' + rsiZone(v) : ''}>
                    {t} {v != null ? fmt(v) : '—'}
                  </span>
                )
              })}
              <span className={selRow.changePct >= 0 ? 'pro-up' : 'pro-down'}>24h {pct(selRow.changePct)}</span>
              <button type="button" className="hm-open" onClick={() => openChart(selRow.symbol)}>
                Open chart
              </button>
            </>
          ) : (
            <span className="hm-muted">Hover or tap a dot for its RSI on every timeframe.</span>
          )}
        </div>
        <div className="pro-note">
          Red band: RSI ≥ {OVERBOUGHT} (overbought). Green band: RSI ≤ {OVERSOLD} (oversold). RSI includes the
          still-forming candle, like a chart's RSI pane. Source: Binance futures klines, 150 bars per timeframe.
        </div>
      </div>

      <div className="card">
        <div className="hm-head">
          <h3 className="hm-title">RSI grid</h3>
          <label className="hm-toggle">
            <input type="checkbox" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} /> Hidden
            divergences
          </label>
        </div>
        <Grid rows={universe} results={results} failed={failed} showHidden={showHidden} />
        <div className="pro-note">Click a header to sort, a coin to open it on the chart. · = loading, ! = failed (retried next scan).</div>
      </div>

      <div className="card">
        <div className="hm-head">
          <h3 className="hm-title">Divergence scanner</h3>
          <label className="hm-toggle">
            <input type="checkbox" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} /> Show hidden
          </label>
        </div>
        <Divergences rows={universe} results={results} showHidden={showHidden} />
        <div className="pro-note">
          Latest swing pivot (3 bars each side, closed bars only) against an earlier one within the last {DIV_LOOKBACK}{' '}
          bars. Regular bullish = price lower low + RSI higher low; bearish = price higher high + RSI lower high. Hidden
          = the reverse (trend continuation). Strength by RSI gap: weak &lt; 3, moderate &lt; 8, strong ≥ 8 points. Not a
          trade signal on its own.
        </div>
      </div>
    </div>
  )
}
