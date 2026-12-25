// Strategy Tester: the results of a Pine strategy() on the chart — overview,
// performance summary (all / long / short), the list of trades with a CSV
// export, and the strategy's properties — in a panel docked to the bottom of
// the window, like TradingView's tester. Opened from the Pine editor
// (PinePanel) through mountStrategyTester, in a React root of its own so it
// stays open when the indicator menu that opened it closes. It follows the
// script's live runs (every new bar re-runs the backtest in the worker).
import { useEffect, useMemo, useRef, useState } from 'react'
import { onPineResult, pineStatus, subscribePine } from '../../features/charts/pine/indicator'
import type { IndicatorStore } from '../../features/charts/indicators/store'
import type { StrategyReport } from '../../features/charts/pine/runtime'
import { performance, tfLabel, tradeRows, tradesCsv } from '../../features/charts/pine/strategyMetrics'
import type { PerfSide } from '../../features/charts/pine/strategyMetrics'

/** Rows drawn in the trade list; a long backtest keeps the newest. */
const MAX_ROWS = 500

const fmt = (v: number | null | undefined, d = 2) =>
  v != null && isFinite(v) ? v.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d }) : '—'
const fmtQty = (v: number) => (Math.abs(v) >= 100 ? fmt(v, 0) : fmt(v, v % 1 ? 4 : 0))
const fmtPrice = (v?: number) => (v == null ? '—' : fmt(v, Math.abs(v) < 1 ? 6 : 2))
const fmtTime = (t?: number) => {
  if (t == null) return '—'
  const d = new Date(t)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}
const sign = (v: number | null | undefined) => (v == null ? '' : v > 0 ? 'up' : v < 0 ? 'down' : '')

function EquityCurve({ equity, base }: { equity: Array<number | null>; base: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const cv = ref.current
    if (!cv) return
    const draw = () => {
      const w = cv.clientWidth
      const h = cv.clientHeight
      if (!w || !h) return
      const dpr = window.devicePixelRatio || 1
      cv.width = Math.round(w * dpr)
      cv.height = Math.round(h * dpr)
      const ctx = cv.getContext('2d')
      if (!ctx) return
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      const pts: Array<[number, number]> = []
      equity.forEach((v, i) => {
        if (v != null && isFinite(v)) pts.push([i, v])
      })
      if (pts.length < 2) return
      let lo = base
      let hi = base
      for (const [, v] of pts) {
        lo = Math.min(lo, v)
        hi = Math.max(hi, v)
      }
      if (hi === lo) hi = lo + 1
      const pad = 6
      const x0 = pts[0][0]
      const xs = (i: number) => pad + ((i - x0) / (pts[pts.length - 1][0] - x0 || 1)) * (w - pad * 2)
      const ys = (v: number) => pad + (1 - (v - lo) / (hi - lo)) * (h - pad * 2)
      const css = getComputedStyle(cv)
      const up = css.getPropertyValue('--green').trim() || '#089981'
      const down = css.getPropertyValue('--red').trim() || '#f23645'
      const dim = css.getPropertyValue('--dim').trim() || '#787b86'
      // The starting capital, as the line the curve is judged against.
      ctx.strokeStyle = dim
      ctx.setLineDash([3, 3])
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(pad, ys(base))
      ctx.lineTo(w - pad, ys(base))
      ctx.stroke()
      ctx.setLineDash([])
      const last = pts[pts.length - 1][1]
      const col = last >= base ? up : down
      ctx.beginPath()
      pts.forEach(([i, v], k) => (k ? ctx.lineTo(xs(i), ys(v)) : ctx.moveTo(xs(i), ys(v))))
      ctx.strokeStyle = col
      ctx.lineWidth = 1.5
      ctx.stroke()
      ctx.lineTo(xs(pts[pts.length - 1][0]), ys(base))
      ctx.lineTo(xs(pts[0][0]), ys(base))
      ctx.closePath()
      ctx.globalAlpha = 0.12
      ctx.fillStyle = col
      ctx.fill()
      ctx.globalAlpha = 1
    }
    draw()
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(draw) : null
    ro?.observe(cv)
    return () => ro?.disconnect()
  }, [equity, base])
  return <canvas ref={ref} className="st-equity" aria-label="Equity curve" role="img" />
}

function Summary({ rep }: { rep: StrategyReport }) {
  const s = rep.summary
  const cells: Array<[string, string, string?, string?]> = [
    ['Net profit', fmt(s.netProfit), fmt(s.netProfitPct) + '%', sign(s.netProfit)],
    ['Total trades', String(s.totalTrades), s.wins + ' W / ' + s.losses + ' L'],
    ['Win rate', fmt(s.winRate) + '%'],
    ['Profit factor', s.profitFactor == null ? (s.grossProfit > 0 ? '∞' : '—') : fmt(s.profitFactor, 3)],
    ['Max drawdown', fmt(s.maxDrawdown), fmt(s.maxDrawdownPct) + '%', s.maxDrawdown ? 'down' : ''],
    ['Max run-up', fmt(s.maxRunup), fmt(s.maxRunupPct) + '%', s.maxRunup ? 'up' : ''],
    ['Avg trade', fmt(s.avgTrade), fmt(s.avgTradePct) + '%', sign(s.avgTrade)],
    ['Open P&L', fmt(s.openPL), undefined, sign(s.openPL)],
    ['Commission', fmt(s.commission)],
    ['Buy & hold', fmt(s.buyHoldPct) + '%', undefined, sign(s.buyHoldPct)],
  ]
  return (
    <div className="st-summary">
      {cells.map(([k, v, sub, cls]) => (
        <div className="st-cell" key={k}>
          <span className="st-k">{k}</span>
          <b className={'st-v ' + (cls || '')}>{v}</b>
          {sub ? <span className={'st-sub ' + (cls || '')}>{sub}</span> : null}
        </div>
      ))}
    </div>
  )
}

type Row = [string, (p: PerfSide) => string, ((p: PerfSide) => string)?, ((p: PerfSide) => string)?]
const money = (v: number | null) => fmt(v)
const pctOf = (v: number | null) => (v == null ? undefined : fmt(v) + '%')
const PERF_ROWS: Row[] = [
  ['Net profit', (p) => money(p.netProfit), (p) => pctOf(p.netProfitPct) ?? '', (p) => sign(p.netProfit)],
  ['Gross profit', (p) => money(p.grossProfit), (p) => pctOf(p.grossProfitPct) ?? ''],
  ['Gross loss', (p) => money(p.grossLoss), (p) => pctOf(p.grossLossPct) ?? ''],
  ['Commission paid', (p) => money(p.commission)],
  ['Buy & hold return', (p) => (p.buyHoldPct == null ? '—' : fmt(p.buyHoldPct) + '%'), undefined, (p) => sign(p.buyHoldPct)],
  ['Max drawdown', (p) => money(p.maxDrawdown), (p) => pctOf(p.maxDrawdownPct) ?? '', (p) => (p.maxDrawdown ? 'down' : '')],
  ['Max run-up', (p) => money(p.maxRunup), (p) => pctOf(p.maxRunupPct) ?? '', (p) => (p.maxRunup ? 'up' : '')],
  ['Sharpe ratio', (p) => fmt(p.sharpe, 3)],
  ['Sortino ratio', (p) => fmt(p.sortino, 3)],
  ['Profit factor', (p) => (p.profitFactor == null ? (p.grossProfit > 0 ? '∞' : '—') : fmt(p.profitFactor, 3))],
  ['Margin calls', (p) => String(p.marginCalls)],
  ['Total closed trades', (p) => String(p.totalTrades)],
  ['Open trades', (p) => String(p.openTrades)],
  ['Winning trades', (p) => String(p.wins)],
  ['Losing trades', (p) => String(p.losses)],
  ['Percent profitable', (p) => fmt(p.winRate) + '%'],
  ['Avg trade', (p) => money(p.avgTrade), (p) => pctOf(p.avgTradePct) ?? '', (p) => sign(p.avgTrade)],
  ['Avg winning trade', (p) => money(p.avgWin), (p) => pctOf(p.avgWinPct) ?? ''],
  ['Avg losing trade', (p) => money(p.avgLoss), (p) => pctOf(p.avgLossPct) ?? ''],
  ['Ratio avg win / avg loss', (p) => fmt(p.ratioWinLoss, 3)],
  ['Largest winning trade', (p) => money(p.largestWin), (p) => pctOf(p.largestWinPct) ?? ''],
  ['Largest losing trade', (p) => money(p.largestLoss), (p) => pctOf(p.largestLossPct) ?? ''],
  ['Avg # bars in trades', (p) => fmt(p.avgBars, 1)],
  ['Avg # bars in winning trades', (p) => fmt(p.avgBarsWin, 1)],
  ['Avg # bars in losing trades', (p) => fmt(p.avgBarsLoss, 1)],
]

function Performance({ rep }: { rep: StrategyReport }) {
  const perf = useMemo(() => performance(rep), [rep])
  const sides = [perf.all, perf.long, perf.short]
  return (
    <>
      <div className="st-trades st-perf" role="region" aria-label="Performance summary" tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th>Metric</th>
              <th className="num">All</th>
              <th className="num">Long</th>
              <th className="num">Short</th>
            </tr>
          </thead>
          <tbody>
            {PERF_ROWS.map(([label, main, sub, cls]) => (
              <tr key={label}>
                <td>{label}</td>
                {sides.map((p, i) => (
                  <td className={'num ' + (cls ? cls(p) : '')} key={i}>
                    {main(p)}
                    {sub && sub(p) ? <small>{sub(p)}</small> : null}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="st-note">
        Sharpe and Sortino: per-bar returns of the equity curve less the risk-free rate ({fmt(rep.cfg.riskFreeRate, 1)}
        %/yr), annualised by √{fmt(perf.barsPerYear, 0)} bars per year on this {tfLabel(rep.barMs)} chart (365-day year).
        Long / Short columns use that side&apos;s trades alone. Percentages are of the initial capital.
      </div>
    </>
  )
}

function downloadCsv(rep: StrategyReport, title: string) {
  const blob = new Blob([tradesCsv(rep)], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = (title.replace(/[^\w.-]+/g, '_') || 'strategy') + '-trades.csv'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function Trades({ rep, title }: { rep: StrategyReport; title: string }) {
  const rows = useMemo(() => tradeRows(rep).reverse().slice(0, MAX_ROWS), [rep])
  if (!rows.length) return <div className="st-empty">No trades on these bars yet.</div>
  return (
    <>
      <div className="st-bar">
        <span className="st-note">
          {rep.trades.length} trades{rep.trades.length > MAX_ROWS ? ', newest ' + MAX_ROWS + ' shown' : ''}
        </span>
        <button type="button" className="st-btn" onClick={() => downloadCsv(rep, title)}>
          Export CSV
        </button>
      </div>
      <div className="st-trades" role="region" aria-label="List of trades" tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>Type</th>
              <th>Signal</th>
              <th>Date / time</th>
              <th className="num">Price</th>
              <th className="num">Contracts</th>
              <th className="num">Profit</th>
              <th className="num">Cum. profit</th>
              <th className="num">Run-up</th>
              <th className="num">Drawdown</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.n}>
                <td>{t.n}</td>
                <td className={t.dir === 'long' ? 'up' : 'down'}>
                  {t.dir === 'long' ? 'Long' : 'Short'}
                  {t.open ? <em> open</em> : null}
                </td>
                <td>
                  <span className="st-id">{t.entryId}</span>
                  <br />
                  {t.open ? <em>—</em> : <span className="st-id">{t.exitId}</span>}
                </td>
                <td>
                  {fmtTime(t.entryTime)}
                  <br />
                  {t.open ? <em>open</em> : fmtTime(t.exitTime)}
                </td>
                <td className="num">
                  {fmtPrice(t.entryPrice)}
                  <br />
                  {t.open ? <em>—</em> : fmtPrice(t.exitPrice)}
                </td>
                <td className="num">{fmtQty(t.qty)}</td>
                <td className={'num ' + sign(t.profit)}>
                  {fmt(t.profit)}
                  <small>{fmt(t.profitPct)}%</small>
                </td>
                <td className={'num ' + sign(t.cum)}>{fmt(t.cum)}</td>
                <td className="num up">
                  {fmt(t.runup)}
                  <small>{fmt(t.runupPct)}%</small>
                </td>
                <td className="num down">
                  {fmt(t.drawdown)}
                  <small>{fmt(t.drawdownPct)}%</small>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

function Properties({ rep }: { rep: StrategyReport }) {
  const c = rep.cfg
  const qty =
    c.qtyType === 'fixed'
      ? fmtQty(c.qtyValue) + ' contracts'
      : c.qtyType === 'cash'
        ? fmt(c.qtyValue) + ' ' + c.currency
        : fmt(c.qtyValue) + '% of equity'
  const commission =
    c.commissionType === 'percent'
      ? fmt(c.commissionValue, 3) + '%'
      : fmt(c.commissionValue, 3) + ' ' + c.currency + (c.commissionType === 'cash_per_order' ? ' per order' : ' per contract')
  const rows: Array<[string, string]> = [
    ['Initial capital', fmt(c.initialCapital) + ' ' + c.currency],
    ['Order size', qty],
    ['Pyramiding', (Math.max(1, Math.floor(c.pyramiding) || 0)) + ' orders'],
    ['Commission', commission],
    ['Slippage', c.slippage + ' ticks (' + fmt(c.slippage * c.mintick, c.mintick < 1 ? 4 : 2) + ')'],
    ['Margin long / short', (c.marginLong || 0) + '% / ' + (c.marginShort || 0) + '%' + (c.marginLong || c.marginShort ? ' (stepwise margin calls, 4× the shortfall)' : '')],
    ['Margin calls', String(rep.summary.marginCalls)],
    ['Recalculate', [c.calcOnEveryTick ? 'on every tick' : '', c.calcOnOrderFills ? 'after order is filled' : ''].filter(Boolean).join(', ') || 'once per bar close'],
    ['Fill orders', c.processOnClose ? 'on bar close' : 'at the next bar open'],
    ['Close entries', c.closeEntriesRule],
    ['Date range', fmtTime(rep.range[0]) + ' → ' + fmtTime(rep.range[1])],
    ['Bars', rep.bars + ' × ' + tfLabel(rep.barMs)],
  ]
  return (
    <>
      <div className="st-trades st-perf" role="region" aria-label="Properties" tabIndex={0}>
        <table>
          <tbody>
            {rows.map(([k, v]) => (
              <tr key={k}>
                <td>{k}</td>
                <td className="num">{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="st-note">
        Orders placed on the forming bar wait for its close, as on TradingView; with calc_on_every_tick they are placed
        on every tick instead. calc_on_order_fills is accepted but bars are the only fill points. A margin call closes
        four times the contracts the shortfall needs (TradingView&apos;s rule). Date range is the history the chart has
        fetched; scroll back for more.
      </div>
    </>
  )
}

const TABS = [
  ['overview', 'Overview'],
  ['perf', 'Performance'],
  ['trades', 'List of trades'],
  ['props', 'Properties'],
] as const
type Tab = (typeof TABS)[number][0]

export function StrategyTester({
  store,
  uid,
  onClose,
}: {
  store: IndicatorStore
  uid: string
  onClose: () => void
}) {
  const [, force] = useState(0)
  const [tab, setTab] = useState<Tab>('overview')
  useEffect(() => {
    const bump = () => force((n) => n + 1)
    const offs = [subscribePine(bump), onPineResult(bump), store.subscribe(bump)]
    return () => offs.forEach((off) => off())
  }, [store])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const inst = store.getIndicators().find((i) => i.uid === uid)
  const status = inst ? pineStatus(inst) : null
  const rep = status?.strategy
  const title = status?.title ?? ''

  return (
    <section className="st-panel" role="dialog" aria-label="Strategy Tester">
      <header className="st-head">
        <b>Strategy Tester</b>
        <span className="st-title">{title}</span>
        <div className="st-tabs" role="tablist">
          {TABS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={tab === id ? 'on' : ''}
              onClick={() => setTab(id)}
            >
              {label}
              {id === 'trades' && rep ? ' (' + rep.trades.length + ')' : ''}
            </button>
          ))}
        </div>
        <button type="button" className="st-close" aria-label="Close Strategy Tester" onClick={onClose}>
          <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
            <path d="M6 6 18 18M18 6 6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>
      </header>
      <div className="st-body">
        {!inst ? (
          <div className="st-empty">The strategy was removed from the chart.</div>
        ) : status?.error ? (
          <div className="st-empty err">{status.error}</div>
        ) : !rep ? (
          <div className="st-empty">
            This script is not a strategy — declare it with strategy() to backtest it.
          </div>
        ) : tab === 'overview' ? (
          <>
            <Summary rep={rep} />
            <EquityCurve equity={rep.equity} base={rep.summary.initialCapital} />
            <div className="st-note">
              Market orders fill at the next bar&apos;s open; stops and limits where the bar first
              reaches them (open → nearer extreme → farther extreme → close).
            </div>
          </>
        ) : tab === 'perf' ? (
          <Performance rep={rep} />
        ) : tab === 'trades' ? (
          <Trades rep={rep} title={title} />
        ) : (
          <Properties rep={rep} />
        )}
      </div>
    </section>
  )
}
