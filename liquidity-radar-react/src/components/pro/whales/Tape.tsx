// Whale trades tape: live Hyperliquid prints above a size threshold for the
// user's coins, with who is known (leaderboard / watch list) and the trailing
// 1h buy-vs-sell whale flow per coin.
import { useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { fmtPx, fmtSize, fmtUsd, shortAddr } from '../../../features/pro/whales/math'
import { useWhaleTape } from '../../../features/pro/whales/tapeFeed'
import type { TapeStatus } from '../../../features/pro/whales/tapeFeed'
import {
  DEFAULT_COINS,
  MAX_COINS,
  TAPE_THRESHOLDS,
  addCoin,
  filterTape,
  flowByCoin,
  knownSides,
  readTapeSettings,
  removeCoin,
} from '../../../features/pro/whales/tapeMath'
import type { TapeThreshold } from '../../../features/pro/whales/tapeMath'

const SETTINGS_KEY = 'lr.pro.whales.tape'
const SHOW_MAX = 80

const STATUS_TEXT: Record<TapeStatus, string> = {
  connecting: 'Connecting…',
  open: 'Live',
  retrying: 'Reconnecting…',
  unavailable: 'Feed unavailable — still retrying',
}

const thLabel = (t: number) => (t >= 1e6 ? '$' + t / 1e6 + 'M' : '$' + t / 1e3 + 'K')

function loadSettings() {
  try {
    return readTapeSettings(JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null'))
  } catch {
    return readTapeSettings(null)
  }
}

const tTime = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })

type Props = {
  /** Lower-cased addresses that count as known whales (leaderboard + watch list). */
  known: ReadonlySet<string>
  /** Display name for a known address, when the leaderboard has one. */
  nameOf: (a: string) => string | null | undefined
  onPick: (address: string) => void
}

export function Tape({ known, nameOf, onPick }: Props) {
  const [settings, setSettings] = useState(loadSettings)
  const [coinInput, setCoinInput] = useState('')
  const { coins, threshold } = settings
  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
    } catch {
      /* storage blocked: settings just won't survive a reload */
    }
  }, [settings])

  const snap = useWhaleTape(coins)
  const rows = useMemo(() => filterTape(snap.tape, threshold, coins).slice(0, SHOW_MAX), [snap.tape, threshold, coins])
  const flow = useMemo(() => flowByCoin(snap.tape, coins, threshold, snap.now), [snap.tape, coins, threshold, snap.now])
  const maxGross = Math.max(1, ...flow.map((f) => f.buy + f.sell))

  const submitCoin = (e: FormEvent) => {
    e.preventDefault()
    const next = addCoin(coins, coinInput)
    if (next !== coins) setSettings({ ...settings, coins: next })
    setCoinInput('')
  }

  const whaleCell = (t: (typeof rows)[number]) => {
    const k = knownSides(t, known)
    if (!k.buyer && !k.seller) return <span className="wh-dim">—</span>
    const who = (a: string | null, role: string) =>
      a && (
        <button type="button" className="wh-link wh-known" title={a} onClick={() => onPick(a)}>
          ★ {nameOf(a) || shortAddr(a)} <i>{role}</i>
        </button>
      )
    return (
      <>
        {k.buyer && who(t.buyer, 'bought')}
        {k.buyer && k.seller && ' '}
        {k.seller && who(t.seller, 'sold')}
      </>
    )
  }

  const since = snap.since ? Math.round((snap.now - snap.since) / 60_000) : 0

  return (
    <div className="card wh-card">
      <div className="wh-head">
        <h3>
          Whale trades <span className={'wh-live wh-live-' + snap.status}>{STATUS_TEXT[snap.status]}</span>
        </h3>
        <label className="wh-roi">
          Min size{' '}
          <select value={threshold} onChange={(e) => setSettings({ ...settings, threshold: Number(e.target.value) as TapeThreshold })} aria-label="Minimum trade size">
            {TAPE_THRESHOLDS.map((t) => (
              <option key={t} value={t}>
                {thLabel(t)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="wh-watch wh-coins">
        <span className="wh-watch-label">Coins</span>
        {coins.map((c) => (
          <span key={c} className="wh-chip">
            <button type="button" tabIndex={-1}>
              {c}
            </button>
            <button type="button" onClick={() => setSettings({ ...settings, coins: removeCoin(coins, c) })} aria-label={'Stop following ' + c} disabled={coins.length <= 1}>
              ×
            </button>
          </span>
        ))}
        {coins.length < MAX_COINS ? (
          <form className="wh-coin-add" onSubmit={submitCoin}>
            <input
              value={coinInput}
              onChange={(e) => setCoinInput(e.target.value)}
              placeholder="+ coin"
              aria-label="Add a coin to the tape"
              maxLength={14}
              spellCheck={false}
              autoComplete="off"
            />
          </form>
        ) : (
          <span className="wh-dim">max {MAX_COINS}</span>
        )}
        {coins.join() !== DEFAULT_COINS.join() && (
          <button type="button" className="wh-link wh-reset" onClick={() => setSettings({ ...settings, coins: [...DEFAULT_COINS] })}>
            reset
          </button>
        )}
      </div>

      <div className="wh-flow" aria-label="Whale buy vs sell notional, last hour">
        {flow.map((f) => {
          const gross = f.buy + f.sell
          return (
            <div key={f.coin} className="wh-flow-row" title={`${f.coin}: ${f.trades} whale trade${f.trades === 1 ? '' : 's'} in the last hour`}>
              <span className="wh-flow-coin">{f.coin}</span>
              <span className="wh-flow-bar">
                {gross > 0 ? (
                  <span className="wh-bar wh-bar-wide" style={{ width: Math.max(6, (gross / maxGross) * 100) + '%' }}>
                    <i className="wh-bar-l" style={{ width: ((f.buy / gross) * 100).toFixed(1) + '%' }} />
                  </span>
                ) : (
                  <span className="wh-dim">no whale prints yet</span>
                )}
              </span>
              <span className="wh-flow-nums">
                <span className="pro-up">{fmtUsd(f.buy)}</span>
                <span className="pro-down">{fmtUsd(f.sell)}</span>
                <span className={f.net > 0 ? 'pro-up' : f.net < 0 ? 'pro-down' : ''}>{fmtUsd(f.net, true)}</span>
              </span>
            </div>
          )
        })}
      </div>

      {rows.length === 0 ? (
        <div className="wh-status">
          {snap.status === 'open'
            ? `Watching for trades ≥ ${thLabel(threshold)} in ${coins.join(', ')}${since >= 1 ? ` · nothing yet in ${since} min` : ''}`
            : snap.status === 'unavailable'
              ? 'Hyperliquid’s WebSocket is not reachable from here right now.'
              : 'Connecting to Hyperliquid…'}
        </div>
      ) : (
        <div className="table-scroll wh-tall wh-tape">
          <table className="pro-table">
            <thead>
              <tr>
                <th scope="col">Time</th>
                <th scope="col">Coin</th>
                <th scope="col">Taker</th>
                <th scope="col">Size</th>
                <th scope="col">Price</th>
                <th scope="col">Notional</th>
                <th scope="col">Known whale</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((t) => {
                const k = knownSides(t, known)
                return (
                  <tr key={t.id} className={k.buyer || k.seller ? 'wh-tape-known' : ''}>
                    <td>{tTime(t.time)}</td>
                    <td>{t.coin}</td>
                    <td className={t.side === 'buy' ? 'pro-up' : 'pro-down'}>{t.side === 'buy' ? 'Buy' : 'Sell'}</td>
                    <td>{fmtSize(t.size)}</td>
                    <td>{fmtPx(t.px)}</td>
                    <td className={t.notional >= 1e6 ? 'wh-big' : ''}>{fmtUsd(t.notional)}</td>
                    <td>{whaleCell(t)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="pro-note">
        Source: api.hyperliquid.xyz WebSocket, <code>trades</code> channel, live since the panel opened
        {snap.since ? ` (${since >= 1 ? since + ' min' : 'under a minute'})` : ''}; no history is backfilled. Taker = the side that crossed the spread (Buy =
        taker bought). Notional in USD at the trade price. Known whale = a buyer or seller on the top-100 leaderboard or
        your watch list; click to open the wallet. Flow bars: whale buy (green) vs sell (red) notional over the last
        60 min for trades ≥ {thLabel(threshold)}; bar length is total size against the busiest coin.
      </div>
    </div>
  )
}
