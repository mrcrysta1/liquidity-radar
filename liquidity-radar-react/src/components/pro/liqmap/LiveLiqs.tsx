// Live liquidations across Binance, Bybit and OKX: rolling totals by venue
// and side with a stacked bar each, the session's biggest print, and a tape.
import { useMemo, useState } from 'react'
import { fmtUsd } from '../../../features/pro/derivatives/derivMath'
import { useLiveLiqs } from '../../../features/pro/liqmap/liveFeed'
import { EXCHANGES, EX_LABEL, filterTape, sumTotals, totalsSince } from '../../../features/pro/liqmap/liveMath'
import { fmtPx } from '../../../features/pro/liqmap/mapMath'

const WINDOWS = [
  { id: '1h', label: '1h', ms: 3600_000 },
  { id: '4h', label: '4h', ms: 4 * 3600_000 },
  { id: 'all', label: 'Session', ms: 24 * 3600_000 },
] as const

const MIN_SIZES = [0, 1_000, 10_000, 100_000, 1_000_000]

const hms = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
const hhmm = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

export function LiveLiqs() {
  const live = useLiveLiqs()
  const [win, setWin] = useState<(typeof WINDOWS)[number]['id']>('1h')
  const [minUsd, setMinUsd] = useState(10_000)

  const w = WINDOWS.find((x) => x.id === win) ?? WINDOWS[0]
  // Session is capped at the 24h the minute buckets keep.
  const from = Math.max(live.since, live.now - w.ms)
  const { by, all, maxTotal } = useMemo(() => {
    const by = totalsSince(live.book, from)
    const all = sumTotals(by)
    const maxTotal = Math.max(1, ...EXCHANGES.map((ex) => by[ex].long + by[ex].short))
    return { by, all, maxTotal }
    // live.version changes whenever the book does (it is mutated in place).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live.version, from])
  const tape = useMemo(() => filterTape(live.tape, minUsd, 50), [live.tape, minUsd])
  const covered = live.now - live.since < w.ms

  return (
    <section className="card lm-card">
      <header className="lm-head">
        <h3>Live liquidations</h3>
        <span className="lm-src">Binance !forceOrder@arr · Bybit allLiquidation (majors + top by turnover, {live.bybitSyms.length || 12} symbols) · OKX liquidation-orders (SWAP) · USD</span>
      </header>
      <div className="lm-chips">
        {EXCHANGES.map((ex) => (
          <span key={ex} className={'lm-chip ' + live.status[ex]}>
            {EX_LABEL[ex]}: {live.status[ex]}
          </span>
        ))}
      </div>
      <div className="lm-toolbar">
        <div className="lm-seg" role="group" aria-label="Window">
          {WINDOWS.map((x) => (
            <button key={x.id} type="button" className={x.id === win ? 'on' : ''} onClick={() => setWin(x.id)}>
              {x.label}
            </button>
          ))}
        </div>
        <span className="lm-status">
          Since {hhmm(live.since)}
          {covered && w.id !== 'all' ? ` — window not yet full` : ''}
        </span>
      </div>
      <div className="table-scroll">
        <table className="pro-table">
          <thead>
            <tr>
              <th scope="col">Exchange</th>
              <th scope="col">Long liq</th>
              <th scope="col">Short liq</th>
              <th scope="col">Total</th>
              <th scope="col">#</th>
              <th scope="col" className="lm-bar-cell">Long / short</th>
            </tr>
          </thead>
          <tbody>
            {EXCHANGES.map((ex) => {
              const t = by[ex]
              const tot = t.long + t.short
              return (
                <tr key={ex}>
                  <td>{EX_LABEL[ex]}</td>
                  <td className="pro-down">{fmtUsd(t.long)}</td>
                  <td className="pro-up">{fmtUsd(t.short)}</td>
                  <td>{fmtUsd(tot)}</td>
                  <td>{t.n}</td>
                  <td className="lm-bar-cell">
                    <div className="lm-stack" title={`${fmtUsd(t.long)} long / ${fmtUsd(t.short)} short`}>
                      <span className="l" style={{ width: `${(t.long / maxTotal) * 100}%` }} />
                      <span className="s" style={{ width: `${(t.short / maxTotal) * 100}%` }} />
                    </div>
                  </td>
                </tr>
              )
            })}
            <tr>
              <td><b>All</b></td>
              <td className="pro-down"><b>{fmtUsd(all.long)}</b></td>
              <td className="pro-up"><b>{fmtUsd(all.short)}</b></td>
              <td><b>{fmtUsd(all.long + all.short)}</b></td>
              <td>{all.n}</td>
              <td className="lm-bar-cell lm-dim">
                {all.long + all.short > 0 ? `${((all.long / (all.long + all.short)) * 100).toFixed(0)}% longs` : '—'}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div className="lm-big">
        Biggest this session:{' '}
        {live.big ? (
          <>
            <b>{fmtUsd(live.big.usd)}</b> {live.big.side} · {live.big.sym} on {EX_LABEL[live.big.ex]} @ {fmtPx(live.big.price)} · {hms(live.big.t)}
          </>
        ) : (
          <span className="lm-dim">none yet</span>
        )}
      </div>
      <div className="lm-toolbar">
        <span className="lm-label">Tape (last 50)</span>
        <label className="lm-label">
          Min size{' '}
          <select className="lm-tape-sel" value={minUsd} onChange={(e) => setMinUsd(Number(e.target.value))}>
            {MIN_SIZES.map((v) => (
              <option key={v} value={v}>{v ? fmtUsd(v) : 'All'}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="table-scroll lm-tape">
        <table className="pro-table">
          <thead>
            <tr>
              <th scope="col">Time</th>
              <th scope="col">Exchange</th>
              <th scope="col">Symbol</th>
              <th scope="col">Side</th>
              <th scope="col">Size</th>
              <th scope="col">Price</th>
            </tr>
          </thead>
          <tbody>
            {tape.length === 0 && (
              <tr>
                <td colSpan={6} className="lm-dim">Waiting for liquidations{minUsd ? ` of ${fmtUsd(minUsd)} or more` : ''}…</td>
              </tr>
            )}
            {tape.map((e, i) => (
              <tr key={`${e.ex}-${e.t}-${e.sym}-${i}`} className={e.usd >= 1_000_000 ? 'lm-huge' : ''}>
                <td>{hms(e.t)}</td>
                <td>{EX_LABEL[e.ex]}</td>
                <td>{e.sym}</td>
                <td className={e.side === 'long' ? 'pro-down' : 'pro-up'}>{e.side === 'long' ? 'Long liq' : 'Short liq'}</td>
                <td>{fmtUsd(e.usd)}</td>
                <td>{fmtPx(e.price)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="pro-note">
        Long liq = a long position force-closed (price fell); short liq = a short force-closed. Binance and OKX publish at
        most the latest liquidation per contract per second, and Bybit is followed for its top {live.bybitSyms.length || 12}{' '}
        symbols only, so totals are a lower bound. Counting starts when this panel opens; there is no free history to backfill.
      </p>
    </section>
  )
}
