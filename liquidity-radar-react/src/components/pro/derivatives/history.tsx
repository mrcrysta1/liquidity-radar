// Derivatives history cards: a CoinGlass-style funding heatmap (top 25 coins
// × last 30 settlements), stacked open interest by exchange with price, and
// long/short ratio history. Pure maths lives in features/pro/derivatives/
// historyMath.ts; the fetchers in history.ts.
import { useEffect, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { fmtPct, fmtUsd, toAprPct, to8hPct } from '../../../features/pro/derivatives/derivMath'
import {
  HEAT_COLS,
  HEAT_ROWS,
  HEAT_TTL_MS,
  fetchLsHistory,
  fetchOiHistory,
  loadHeatRow,
  loadHeatTargets,
  loadIntervals,
} from '../../../features/pro/derivatives/history'
import type { HeatVenue, OiTf } from '../../../features/pro/derivatives/history'
import { alignSeries, domain, fmtWhen, heatTint, indexAt, linePath, oiStack, yOf } from '../../../features/pro/derivatives/historyMath'
import type { FundingHeatRow, Settlement } from '../../../features/pro/derivatives/historyMath'
import { fmtPrice } from '../../../features/pro/derivatives/symbols'
import { usePoll } from '../../../features/pro/derivatives/usePoll'
import { Card, Status } from './bits'
import { hhmm, signCls } from './fmt'

const SLOW_MS = 300_000

// ---------------------------------------------------------------------------
// Funding heatmap

type HeatState = {
  /** venue + refresh tick the rows belong to; a different key means "starting over". */
  key: string
  rows: FundingHeatRow[]
  /** Symbols attempted so far, of `total`. */
  done: number
  total: number
  /** The universe or every row failed. */
  error: boolean
  at: number
}

const waitVisible = (): Promise<void> =>
  new Promise((res) => {
    if (!document.hidden) return res()
    const on = () => {
      if (document.hidden) return
      document.removeEventListener('visibilitychange', on)
      res()
    }
    document.addEventListener('visibilitychange', on)
  })

/**
 * Loads the heatmap one symbol at a time (low priority, 15-min cache), filling
 * rows in as they land; pauses while the tab is hidden and starts over when
 * the venue changes or the 15-minute refresh ticks.
 */
function useFundingHeat(venue: HeatVenue): HeatState {
  const [tick, setTick] = useState(0)
  const key = venue + ':' + tick
  const empty: HeatState = { key, rows: [], done: 0, total: 0, error: false, at: 0 }
  const [st, setSt] = useState<HeatState>(empty)
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), HEAT_TTL_MS)
    return () => clearInterval(id)
  }, [])
  useEffect(() => {
    let alive = true
    const isStale = () => !alive
    // Only this run's answers may land: the key check below drops a stale run's.
    const put = (f: (s: HeatState) => HeatState) => setSt((s) => f(s.key === key ? s : empty))
    ;(async () => {
      try {
        await waitVisible()
        const [targets, intervals] = await Promise.all([loadHeatTargets(venue, isStale), loadIntervals(venue)])
        if (!alive) return
        put((s) => ({ ...s, total: targets.length }))
        const rows: FundingHeatRow[] = []
        for (const tg of targets) {
          await waitVisible()
          if (!alive) return
          try {
            const row = await loadHeatRow(venue, tg, intervals, isStale)
            if (row) rows.push(row)
          } catch {
            /* that coin stays out; the others still show */
          }
          if (!alive) return
          put(() => ({ key, rows: [...rows], done: rows.length, total: targets.length, error: false, at: Date.now() }))
        }
        if (!rows.length) put((s) => ({ ...s, error: true }))
      } catch {
        if (alive) put((s) => ({ ...s, error: true }))
      }
    })()
    return () => {
      alive = false
    }
    // `empty` and `put` derive from `key`, which is venue + tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  // Answers for another key are the previous run's: show "starting over".
  return st.key === key ? st : empty
}

type Pick = { row: FundingHeatRow; cell: Settlement }

function cellStyle(cell: Settlement, intervalH: number): { background?: string } {
  const { sign, strength } = heatTint(cell.rate, intervalH)
  if (!sign) return {}
  // Up to 60 % of the theme green/red over the card: legible text in light and dark.
  const pct = Math.round(8 + strength * 52)
  return { background: `color-mix(in srgb, var(${sign > 0 ? '--green' : '--red'}) ${pct}%, transparent)` }
}

const cellTitle = (coin: string, c: Settlement, h: number) =>
  `${coin} · ${fmtWhen(c.t)} · ${fmtPct(c.rate * 100, 4)} per ${h}h · ${fmtPct(toAprPct(c.rate, h), 1)} APR`

export function FundingHeatmap() {
  const [venue, setVenue] = useState<HeatVenue>('binance')
  const st = useFundingHeat(venue)
  const [pick, setPick] = useState<Pick | null>(null)
  const loading = st.rows.length === 0 && !st.error
  const src = venue === 'binance' ? 'Binance /fapi/v1/fundingRate + fundingInfo' : 'Bybit /v5/market/funding/history + tickers'
  return (
    <Card title={`Funding heatmap · top ${HEAT_ROWS} by volume`} src={src} wide>
      <div className="deriv-toolbar">
        <div className={'deriv-status' + (st.error && !st.rows.length ? ' deriv-err' : '')}>
          {st.error && !st.rows.length
            ? "Couldn't load funding history — retrying in 15 min"
            : loading
              ? `Loading funding history… ${st.done}/${st.total || HEAT_ROWS}`
              : st.done < st.total
                ? `Loading ${st.done}/${st.total} · updated ${hhmm(st.at)}`
                : `Updated ${hhmm(st.at)} · ${st.rows.length} coins`}
        </div>
        <div className="deriv-seg" role="group" aria-label="Funding history venue">
          <button type="button" className={venue === 'binance' ? 'on' : ''} onClick={() => setVenue('binance')}>Binance</button>
          <button type="button" className={venue === 'bybit' ? 'on' : ''} onClick={() => setVenue('bybit')}>Bybit</button>
        </div>
      </div>
      {st.rows.length > 0 && (
        <div className="table-scroll">
          <table className="pro-table deriv-heat" aria-label={`Funding rate per settlement, last ${HEAT_COLS}`}>
            <thead>
              <tr>
                <th>Coin</th>
                <th colSpan={HEAT_COLS} className="deriv-heat-axis">← older · last {HEAT_COLS} settlements · newest →</th>
                <th>Avg APR</th>
              </tr>
            </thead>
            <tbody>
              {st.rows.map((r) => (
                <tr key={r.sym}>
                  <td>
                    <b>{r.coin}</b> <span className="deriv-dim">{r.intervalH}h</span>
                  </td>
                  {Array.from({ length: HEAT_COLS }, (_, i) => {
                    // Right-align: fewer than 30 settlements (new listing) leave the left blank.
                    const c = r.cells[r.cells.length - HEAT_COLS + i]
                    if (!c) return <td key={i} className="deriv-heat-cell deriv-heat-none" />
                    const on = pick?.row === r && pick.cell === c
                    return (
                      <td
                        key={c.t}
                        className={'deriv-heat-cell' + (on ? ' on' : '')}
                        style={cellStyle(c, r.intervalH)}
                        title={cellTitle(r.coin, c, r.intervalH)}
                        onPointerEnter={() => setPick({ row: r, cell: c })}
                        onClick={() => setPick({ row: r, cell: c })}
                      />
                    )
                  })}
                  <td className={signCls(r.avgApr)}>{fmtPct(r.avgApr, 1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="deriv-legend deriv-heat-detail" aria-live="polite">
        {pick ? (
          <span>
            <b>{pick.row.coin}</b> {fmtWhen(pick.cell.t)} ·{' '}
            <b className={signCls(pick.cell.rate)}>{fmtPct(pick.cell.rate * 100, 4)}</b> per {pick.row.intervalH}h ·{' '}
            {fmtPct(to8hPct(pick.cell.rate, pick.row.intervalH), 4)}/8h · {fmtPct(toAprPct(pick.cell.rate, pick.row.intervalH), 1)} APR
          </span>
        ) : (
          <span className="deriv-dim">Hover or tap a cell for its time, rate and APR.</span>
        )}
        <span>
          <i className="deriv-key deriv-key-neg" /> negative (shorts pay) <i className="deriv-key deriv-key-pos" /> positive (longs pay)
        </span>
      </div>
      <p className="pro-note">
        Settled rates, one cell per payment (newest right); colour saturates at ±0.1 % per 8h. Rows with a 1h or 4h interval cover
        less time than 8h rows. Avg APR = mean rate × payments per year, simple. Ranked by Binance 24h volume.
      </p>
    </Card>
  )
}

// ---------------------------------------------------------------------------
// Shared hover plumbing for the two SVG charts

function useHover(w: number, n: number): { i: number | null; onMove: (e: ReactPointerEvent<SVGSVGElement>) => void; onLeave: () => void } {
  const [i, setI] = useState<number | null>(null)
  return {
    i: i != null && i < n ? i : null,
    onMove: (e) => {
      const r = e.currentTarget.getBoundingClientRect()
      if (r.width <= 0) return
      setI(indexAt(((e.clientX - r.left) / r.width) * w, w, n))
    },
    onLeave: () => setI(null),
  }
}

const W = 320

// ---------------------------------------------------------------------------
// Open interest history

export function OiHistoryCard({ coin }: { coin: string }) {
  const [tf, setTf] = useState<OiTf>('1h')
  const st = usePoll(() => fetchOiHistory(coin, tf), SLOW_MS, coin + ':' + tf)
  const h = st.data
  const rows = h?.rows ?? []
  const hov = useHover(W, rows.length)
  // Two panes on one time axis: price above (its own scale), stacked OI below.
  const PH = 40
  const GAP = 10
  const OH = 100
  const H = PH + GAP + OH
  const prices = rows.map((r) => r.price)
  const ps = domain(prices, 0.1)
  const stack = oiStack(rows, W, PH + GAP, OH)
  const x = hov.i != null && rows.length > 1 ? (hov.i / (rows.length - 1)) * W : null
  const cur = hov.i != null ? rows[hov.i] : rows[rows.length - 1]
  const hasBybit = rows.some((r) => r.bybit > 0)
  return (
    <Card title={`OI history · ${coin}`} src={`Binance openInterestHist · Bybit open-interest × kline close · ${tf} × ${rows.length || 200}`}>
      <div className="deriv-toolbar">
        <Status st={st} what="OI history by exchange" />
        <div className="deriv-seg" role="group" aria-label="Open interest interval">
          <button type="button" className={tf === '1h' ? 'on' : ''} onClick={() => setTf('1h')}>1h</button>
          <button type="button" className={tf === '4h' ? 'on' : ''} onClick={() => setTf('4h')}>4h</button>
        </div>
      </div>
      {h && rows.length > 1 && (
        <>
          <svg
            className="deriv-hist"
            viewBox={`0 0 ${W} ${H}`}
            preserveAspectRatio="none"
            role="img"
            aria-label={`Open interest by exchange and price, ${rows.length} ${tf} points`}
            onPointerMove={hov.onMove}
            onPointerLeave={hov.onLeave}
          >
            <path d={linePath(prices, ps, W, 0, PH)} className="deriv-price" />
            <line x1="0" x2={W} y1={PH + GAP / 2} y2={PH + GAP / 2} className="deriv-sep" />
            <path d={stack.binance} className="deriv-area deriv-area-bin" />
            {stack.bybit && <path d={stack.bybit} className="deriv-area deriv-area-by" />}
            <path d={stack.total} className="deriv-total-line" />
            {x != null && cur && (
              <g className="deriv-cross">
                <line x1={x} x2={x} y1="0" y2={H} />
                <circle cx={x} cy={yOf(cur.price, ps, 0, PH)} r="2.5" />
                <circle cx={x} cy={yOf(cur.binance + cur.bybit, stack.scale, PH + GAP, OH)} r="2.5" />
              </g>
            )}
          </svg>
          <div className="deriv-legend">
            <span className="deriv-dim">{cur ? fmtWhen(cur.t) : ''}{hov.i == null && ' (latest)'}</span>
            <span>Price <b>{cur ? fmtPrice(cur.price) : '—'}</b> {h.chg.price != null && <b className={signCls(h.chg.price)}>{fmtPct(h.chg.price, 1)}</b>}</span>
          </div>
          <div className="deriv-legend">
            <span><i className="deriv-key deriv-key-bin" /> Binance <b>{cur ? fmtUsd(cur.binance) : '—'}</b> {h.chg.binance != null && <b className={signCls(h.chg.binance)}>{fmtPct(h.chg.binance, 1)}</b>}</span>
            <span>
              <i className="deriv-key deriv-key2" /> Bybit{' '}
              {hasBybit ? (
                <>
                  <b>{cur ? fmtUsd(cur.bybit) : '—'}</b> {h.chg.bybit != null && <b className={signCls(h.chg.bybit)}>{fmtPct(h.chg.bybit, 1)}</b>}
                </>
              ) : (
                <span className="deriv-dim">n/a</span>
              )}
            </span>
            <span>
              Both venues <b>{cur ? fmtUsd(cur.binance + cur.bybit) : '—'}</b> {h.chg.total != null && <b className={signCls(h.chg.total)}>{fmtPct(h.chg.total, 1)}</b>}
            </span>
            <span className="deriv-dim">
              Hyperliquid now {Number.isFinite(h.hlNowUsd) ? fmtUsd(h.hlNowUsd) : 'n/a'} (no free history)
            </span>
          </div>
          {h.failed.length > 0 && <p className="deriv-status deriv-stale">{h.failed.join(' and ')} history failed this round; shown without it.</p>}
        </>
      )}
      <p className="pro-note">
        USD notional, one side. Top pane: Binance mark price (Bybit close where Binance is missing), scaled to the window. Bottom:
        Binance stacked under Bybit, from zero. Changes are first → last point of the window. Hyperliquid publishes no OI history
        without a key, so only its live value is shown.
      </p>
    </Card>
  )
}

// ---------------------------------------------------------------------------
// Long / short history

export function LsHistoryCard({ coin }: { coin: string }) {
  const st = usePoll(() => fetchLsHistory(coin), SLOW_MS, coin)
  const d = st.data
  const al = d ? alignSeries([d.accounts, d.positions], 3_600_000) : { t: [], vals: [[], []] }
  const n = al.t.length
  const hov = useHover(W, n)
  const H = 110
  const sc = domain([...al.vals[0], ...al.vals[1], 1], 0.08)
  const i = hov.i ?? n - 1
  const x = hov.i != null && n > 1 ? (hov.i / (n - 1)) * W : null
  const one = yOf(1, sc, 0, H)
  return (
    <Card title={`Long / short history · ${coin}`} src={`Binance globalLongShortAccountRatio · topLongShortPositionRatio · 1h × ${n || 200}`}>
      <Status st={st} what="long/short history" />
      {d && n > 1 && (
        <>
          <svg
            className="deriv-hist deriv-ls"
            viewBox={`0 0 ${W} ${H}`}
            preserveAspectRatio="none"
            role="img"
            aria-label={`Long/short ratios, ${n} hourly points`}
            onPointerMove={hov.onMove}
            onPointerLeave={hov.onLeave}
          >
            <line x1="0" x2={W} y1={one} y2={one} className="deriv-one" />
            {al.vals[0].length > 1 && !Number.isNaN(al.vals[0][0]) && <path d={linePath(al.vals[0], sc, W, 0, H)} className="deriv-line" />}
            {al.vals[1].length > 1 && !Number.isNaN(al.vals[1][0]) && <path d={linePath(al.vals[1], sc, W, 0, H)} className="deriv-line2" />}
            {x != null && (
              <g className="deriv-cross">
                <line x1={x} x2={x} y1="0" y2={H} />
              </g>
            )}
          </svg>
          <div className="deriv-legend">
            <span className="deriv-dim">{fmtWhen(al.t[i])}{hov.i == null && ' (latest)'}</span>
            <span><i className="deriv-key" /> All accounts <b>{Number.isFinite(al.vals[0][i]) ? al.vals[0][i].toFixed(2) : 'n/a'}</b></span>
            <span><i className="deriv-key deriv-key2" /> Top-trader positions <b>{Number.isFinite(al.vals[1][i]) ? al.vals[1][i].toFixed(2) : 'n/a'}</b></span>
            <span className="deriv-dim">1.00 = balanced</span>
          </div>
        </>
      )}
      <p className="pro-note">
        Longs ÷ shorts, hourly, about 8 days. "All accounts" counts every Binance futures account; "top-trader positions" weighs
        the top 20 % of accounts by their position size. Retail crowded one way while top traders lean the other is the classic tell.
      </p>
    </Card>
  )
}
