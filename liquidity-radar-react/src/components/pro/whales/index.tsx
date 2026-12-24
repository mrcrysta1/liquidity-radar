// Pro Desk section: Whale Tracker. Hyperliquid's biggest active wallets, their
// open positions, where whales lean per coin, and whose liquidation price is
// close. All numbers come straight from Hyperliquid's public endpoints.
import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { SWEEP_TTL_MS, SWEEP_WALLETS, LEADERBOARD_TTL_MS, fetchAccount, fetchFills, fetchLeaderboard, fetchSweep, loadWatch, saveWatch } from '../../../features/pro/whales/api'
import type { Sweep } from '../../../features/pro/whales/api'
import { fmtPct, fmtPx, fmtSize, fmtUsd, liqDistance, normAddress, shortAddr } from '../../../features/pro/whales/math'
import type { Account, Fill, LeaderRow, PerfWindow } from '../../../features/pro/whales/math'
import { WATCH_POLL_MS, useWatchAlerts } from '../../../features/pro/whales/useWatchAlerts'
import { describeEvent } from '../../../features/pro/whales/watchDiff'
import type { WatchEvent } from '../../../features/pro/whales/watchDiff'
import { Tape } from './Tape'
import './whales.css'

const WALLET_POLL_MS = 30_000

// `key` ties an answer to the request that produced it, so switching wallets
// never shows the previous wallet's numbers for a moment.
type Res<T> = { key: string | null; data: T | null; at: number; error: string | null }
const blank = <T,>(key: string | null): Res<T> => ({ key, data: null, at: 0, error: null })

/**
 * Run `fn` now and every `every` ms while mounted. Ticks are skipped while the
 * tab is hidden; coming back runs it at once if a tick was missed. Answers
 * that arrive after unmount or after the key changed are dropped.
 */
function usePoll<T>(key: string | null, fn: () => Promise<T>, every: number): Res<T> {
  const [res, setRes] = useState<Res<T>>(() => blank(null))
  const fnRef = useRef(fn)
  useEffect(() => {
    fnRef.current = fn
  })
  useEffect(() => {
    if (key == null) return
    let alive = true
    let last = 0
    const run = () => {
      last = Date.now()
      fnRef.current().then(
        (data) => {
          if (alive) setRes({ key, data, at: Date.now(), error: null })
        },
        (e: unknown) => {
          const error = e instanceof Error ? e.message : String(e)
          if (alive) setRes((r) => ({ ...(r.key === key ? r : blank<T>(key)), error }))
        },
      )
    }
    run()
    const h = setInterval(() => {
      if (!document.hidden) run()
    }, every)
    const onVis = () => {
      if (!document.hidden && Date.now() - last >= every) run()
    }
    document.addEventListener('visibilitychange', onVis)
    return () => {
      alive = false
      clearInterval(h)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [key, every])
  return res.key === key ? res : blank<T>(key)
}

/** The current time, re-read every `ms` so "updated Xs ago" keeps moving. */
function useNow(ms = 10_000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const h = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(h)
  }, [ms])
  return now
}

const ago = (at: number, now: number) => {
  const s = Math.max(0, Math.round((now - at) / 1000))
  return s < 60 ? s + 's ago' : Math.round(s / 60) + 'm ago'
}

/** Loading / error / stale line shown under each card title. */
function Status({ res, label, every }: { res: Res<unknown>; label: string; every: number }) {
  const now = Math.max(useNow(), res.at)
  if (res.error)
    return (
      <div className="wh-status wh-err">
        Couldn't load {label} — retrying{res.data ? ` (showing data from ${ago(res.at, now)})` : ''}
      </div>
    )
  if (!res.data) return <div className="wh-status">Loading {label}…</div>
  const stale = now - res.at > every * 2
  return (
    <div className={'wh-status' + (stale ? ' wh-stale' : '')}>
      {stale ? 'Stale · ' : ''}Updated {ago(res.at, now)}
    </div>
  )
}

const cls = (v: number) => (v > 0 ? 'pro-up' : v < 0 ? 'pro-down' : '')

const WINDOWS: { id: PerfWindow; label: string }[] = [
  { id: 'day', label: '24h' },
  { id: 'week', label: '7d' },
  { id: 'month', label: '30d' },
  { id: 'allTime', label: 'All' },
]

type SortKey = 'accountValue' | PerfWindow | 'roi'

function Leaderboard({ res, onPick, selected }: { res: Res<LeaderRow[]>; onPick: (a: string) => void; selected: string | null }) {
  const [sort, setSort] = useState<SortKey>('accountValue')
  const [roiWin, setRoiWin] = useState<PerfWindow>('month')
  const rows = [...(res.data ?? [])].sort((a, b) => {
    if (sort === 'accountValue') return b.accountValue - a.accountValue
    if (sort === 'roi') return b.roi[roiWin] - a.roi[roiWin]
    return b.pnl[sort] - a.pnl[sort]
  })
  const th = (k: SortKey, children: ReactNode) => (
    <th scope="col" key={k}>
      <button type="button" className={'wh-sort' + (sort === k ? ' on' : '')} onClick={() => setSort(k)} aria-pressed={sort === k}>
        {children}
      </button>
    </th>
  )
  return (
    <div className="card wh-card">
      <div className="wh-head">
        <h3>Leaderboard</h3>
        <label className="wh-roi">
          ROI window{' '}
          <select value={roiWin} onChange={(e) => setRoiWin(e.target.value as PerfWindow)}>
            {WINDOWS.map((w) => (
              <option key={w.id} value={w.id}>
                {w.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <Status res={res} label="the Hyperliquid leaderboard" every={LEADERBOARD_TTL_MS} />
      {rows.length > 0 && (
        <div className="table-scroll wh-tall">
          <table className="pro-table">
            <thead>
              <tr>
                <th scope="col">#&nbsp;Wallet</th>
                {th('accountValue', 'Account')}
                {WINDOWS.map((w) => th(w.id, 'PnL ' + w.label))}
                {th('roi', 'ROI ' + (WINDOWS.find((w) => w.id === roiWin)?.label ?? ''))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.address} className={'wh-row' + (r.address === selected ? ' on' : '')} onClick={() => onPick(r.address)}>
                  <td>
                    <span className="wh-rank">{i + 1}</span>
                    <button type="button" className="wh-link" title={r.address}>
                      {r.name ?? shortAddr(r.address)}
                    </button>
                  </td>
                  <td>{fmtUsd(r.accountValue)}</td>
                  {WINDOWS.map((w) => (
                    <td key={w.id} className={cls(r.pnl[w.id])}>
                      {fmtUsd(r.pnl[w.id], true)}
                    </td>
                  ))}
                  <td className={cls(r.roi[roiWin])}>{fmtPct(r.roi[roiWin], true)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="pro-note">
        Source: stats-data.hyperliquid.xyz leaderboard (refreshed every 5 min). Top 100 by account value among wallets
        that traded in the last 7 days. Account value (USD) includes spot and vault balances; PnL in USD; ROI = PnL ÷
        starting equity for the window. Click a row to open the wallet.
      </div>
    </div>
  )
}

function WalletView({ address, watched, onToggleWatch, onClose }: { address: string; watched: boolean; onToggleWatch: () => void; onClose: () => void }) {
  const acct = usePoll<Account>(address, () => fetchAccount(address), WALLET_POLL_MS)
  const fills = usePoll<Fill[]>(address, () => fetchFills(address, 20), WALLET_POLL_MS)
  const a = acct.data
  return (
    <div className="card wh-card">
      <div className="wh-head">
        <h3 className="wh-addr" title={address}>
          {shortAddr(address)}
        </h3>
        <div className="wh-actions">
          <button type="button" className={'wh-btn' + (watched ? ' on' : '')} onClick={onToggleWatch} aria-pressed={watched}>
            {watched ? '★ Watching' : '☆ Watch'}
          </button>
          <a className="wh-btn" href={'https://app.hyperliquid.xyz/explorer/address/' + address} target="_blank" rel="noreferrer">
            Explorer ↗
          </a>
          <button type="button" className="wh-btn" onClick={onClose} aria-label="Close wallet">
            ✕
          </button>
        </div>
      </div>
      <Status res={acct} label="this wallet's positions" every={WALLET_POLL_MS} />
      {a && (
        <>
          <div className="wh-stats">
            <div>
              <span>Perp account value</span>
              <b>{fmtUsd(a.accountValue)}</b>
            </div>
            <div>
              <span>Open notional</span>
              <b>{fmtUsd(a.notional)}</b>
            </div>
            <div>
              <span>Margin used</span>
              <b>{fmtUsd(a.marginUsed)}</b>
            </div>
            <div>
              <span>Withdrawable</span>
              <b>{fmtUsd(a.withdrawable)}</b>
            </div>
          </div>
          {a.positions.length === 0 ? (
            <div className="pro-empty">No open perp positions.</div>
          ) : (
            <div className="table-scroll">
              <table className="pro-table">
                <thead>
                  <tr>
                    <th scope="col">Coin</th>
                    <th scope="col">Side</th>
                    <th scope="col">Size</th>
                    <th scope="col">Notional</th>
                    <th scope="col">Entry</th>
                    <th scope="col">Mark</th>
                    <th scope="col">Liq. price</th>
                    <th scope="col">To liq.</th>
                    <th scope="col">Lev.</th>
                    <th scope="col">uPnL</th>
                    <th scope="col">Margin</th>
                  </tr>
                </thead>
                <tbody>
                  {a.positions.map((p) => {
                    const d = liqDistance(p)
                    return (
                      <tr key={p.coin}>
                        <td>{p.coin}</td>
                        <td className={p.side === 'long' ? 'pro-up' : 'pro-down'}>{p.side === 'long' ? 'Long' : 'Short'}</td>
                        <td>{fmtSize(p.size)}</td>
                        <td>{fmtUsd(p.notional)}</td>
                        <td>{fmtPx(p.entry)}</td>
                        <td>{fmtPx(p.mark)}</td>
                        <td>{fmtPx(p.liq)}</td>
                        <td className={d != null && d <= 0.05 ? 'wh-warn' : ''}>{fmtPct(d)}</td>
                        <td>
                          {p.leverage}× {p.levType}
                        </td>
                        <td className={cls(p.upnl)}>{fmtUsd(p.upnl, true)}</td>
                        <td>{fmtUsd(p.margin)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      <h4 className="wh-sub">Recent fills</h4>
      <Status res={fills} label="recent fills" every={WALLET_POLL_MS} />
      {fills.data &&
        (fills.data.length === 0 ? (
          <div className="pro-empty">No fills.</div>
        ) : (
          <div className="table-scroll">
            <table className="pro-table">
              <thead>
                <tr>
                  <th scope="col">Time</th>
                  <th scope="col">Coin</th>
                  <th scope="col">Action</th>
                  <th scope="col">Price</th>
                  <th scope="col">Size</th>
                  <th scope="col">Value</th>
                  <th scope="col">Closed PnL</th>
                  <th scope="col">Fee</th>
                </tr>
              </thead>
              <tbody>
                {fills.data.map((f, i) => (
                  <tr key={f.hash + i}>
                    <td>{new Date(f.time).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</td>
                    <td>{f.coin}</td>
                    <td className={f.side === 'buy' ? 'pro-up' : 'pro-down'}>{f.dir || (f.side === 'buy' ? 'Buy' : 'Sell')}</td>
                    <td>{fmtPx(f.px)}</td>
                    <td>{fmtSize(f.size)}</td>
                    <td>{fmtUsd(f.px * f.size)}</td>
                    <td className={cls(f.closedPnl)}>{f.closedPnl ? fmtUsd(f.closedPnl, true) : '—'}</td>
                    <td>{fmtUsd(f.fee)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      <div className="pro-note">
        Source: api.hyperliquid.xyz/info (clearinghouseState, userFills), refreshed every 30 s. Perp account only, USD.
        Mark = position value ÷ size. Liq. price “—” means the account is collateralised enough to have none. Fills
        show the last 20; fee in USDC (negative = rebate).
      </div>
    </div>
  )
}

function SweepView({ res, progress, onPick }: { res: Res<Sweep>; progress: [number, number] | null; onPick: (a: string) => void }) {
  // The leaderboard refreshes every 5 min and its top-30 order shifts, which
  // starts a new sweep under a new key; keep the last finished sweep on screen
  // while that one reads its 30 wallets instead of blanking both tables.
  const [last, setLast] = useState<Sweep | null>(null)
  if (res.data && res.data !== last) setLast(res.data)
  const s = res.data ?? last
  const maxGross = s ? Math.max(1, ...s.byCoin.map((c) => c.long + c.short)) : 1
  return (
    <div className="pro-grid">
      <div className="card wh-card">
        <div className="wh-head">
          <h3>Whale positions</h3>
        </div>
        {!res.data && progress && !res.error ? (
          <div className="wh-status">
            {s ? 'Refreshing — reading' : 'Reading'} wallets {progress[0]}/{progress[1]}…
          </div>
        ) : (
          <Status res={res} label="whale positions" every={SWEEP_TTL_MS} />
        )}
        {s && (
          <>
            <div className="wh-total">
              {(() => {
                const L = s.byCoin.reduce((t, c) => t + c.long, 0)
                const S = s.byCoin.reduce((t, c) => t + c.short, 0)
                return (
                  <>
                    <span className="pro-up">Long {fmtUsd(L)}</span>
                    <span className="pro-down">Short {fmtUsd(S)}</span>
                    <span className={cls(L - S)}>Net {fmtUsd(L - S, true)}</span>
                  </>
                )
              })()}
            </div>
            {s.byCoin.length === 0 ? (
              <div className="pro-empty">None of these wallets has an open position right now.</div>
            ) : (
              <div className="table-scroll wh-tall">
                <table className="pro-table">
                  <thead>
                    <tr>
                      <th scope="col">Coin</th>
                      <th scope="col">Long</th>
                      <th scope="col">Short</th>
                      <th scope="col">Net</th>
                      <th scope="col">Bias</th>
                      <th scope="col">Whales</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.byCoin.map((c) => (
                      <tr key={c.coin}>
                        <td>{c.coin}</td>
                        <td className="pro-up">{fmtUsd(c.long)}</td>
                        <td className="pro-down">{fmtUsd(c.short)}</td>
                        <td className={cls(c.net)}>{fmtUsd(c.net, true)}</td>
                        <td>
                          <span className="wh-bar" title={fmtPct(c.bias, true) + ' net long'} style={{ width: Math.max(18, ((c.long + c.short) / maxGross) * 70) + 'px' }}>
                            <i className="wh-bar-l" style={{ width: ((c.long / (c.long + c.short || 1)) * 100).toFixed(1) + '%' }} />
                          </span>
                          <span className={cls(c.bias)}>{fmtPct(c.bias, true)}</span>
                        </td>
                        <td>{c.whales}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
        <div className="pro-note">
          Source: api.hyperliquid.xyz/info clearinghouseState for the top {SWEEP_WALLETS} leaderboard wallets, read one
          by one, cached 2 min{s ? ` (${s.wallets}/${s.asked} answered)` : ''}. Notional in USD at mark. Bias = (long −
          short) ÷ (long + short). Whales = wallets holding the coin.
        </div>
      </div>
      <div className="card wh-card">
        <div className="wh-head">
          <h3>Near liquidation</h3>
        </div>
        {s && (s.nearLiq.length === 0 ? (
          <div className="pro-empty">No whale position is within 5% of its liquidation price.</div>
        ) : (
          <div className="table-scroll wh-tall">
            <table className="pro-table">
              <thead>
                <tr>
                  <th scope="col">Wallet</th>
                  <th scope="col">Coin</th>
                  <th scope="col">Side</th>
                  <th scope="col">Notional</th>
                  <th scope="col">Mark</th>
                  <th scope="col">Liq.</th>
                  <th scope="col">To liq.</th>
                </tr>
              </thead>
              <tbody>
                {s.nearLiq.map((p) => (
                  <tr key={p.address + p.coin} className="wh-row" onClick={() => onPick(p.address)}>
                    <td>
                      <button type="button" className="wh-link" title={p.address}>
                        {shortAddr(p.address)}
                      </button>
                    </td>
                    <td>{p.coin}</td>
                    <td className={p.side === 'long' ? 'pro-up' : 'pro-down'}>{p.side === 'long' ? 'Long' : 'Short'}</td>
                    <td>{fmtUsd(p.notional)}</td>
                    <td>{fmtPx(p.mark)}</td>
                    <td>{fmtPx(p.liq)}</td>
                    <td className="wh-warn">{fmtPct(p.dist)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
        {!s && <div className="wh-status">{res.error ? 'Waiting for whale positions — the sweep is retrying.' : 'Waiting for whale positions…'}</div>}
        <div className="pro-note">
          Positions from the same {SWEEP_WALLETS}-wallet sweep whose liquidation price is within 5% of mark (longs
          liquidate below, shorts above). Mark is derived from position value, so it lags the live price by up to 2 min.
        </div>
      </div>
    </div>
  )
}

/** Watch-list alert status and the log of what fired this session. */
function WatchAlertsLog({ watch, nameOf, onPick }: { watch: string[]; nameOf: (a: string) => string | null | undefined; onPick: (a: string) => void }) {
  const alerts = useWatchAlerts(watch, nameOf)
  const now = Math.max(useNow(), alerts.checkedAt)
  if (!watch.length) return null
  const tTime = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  return (
    <div className="wh-alerts">
      <div className="wh-alerts-head">
        <b>Alerts</b>
        <span className="wh-status" style={{ margin: 0 }}>
          {alerts.checking
            ? `Checking ${watch.length} wallet${watch.length === 1 ? '' : 's'}…`
            : alerts.checkedAt
              ? `Checked ${ago(alerts.checkedAt, now)} · every ${WATCH_POLL_MS / 1000} s while open`
              : 'Starting…'}
          {alerts.failed.length > 0 && <span className="wh-err"> · {alerts.failed.length} wallet(s) did not answer</span>}
        </span>
      </div>
      {alerts.events.length === 0 ? (
        <div className="wh-dim">
          You’ll get a toast when a watched wallet opens, closes or flips a position, or comes within 5% of liquidation.
          Positions already open when you started watching are the baseline.
        </div>
      ) : (
        <ul>
          {alerts.events.map((e: WatchEvent, i) => {
            const d = describeEvent(e, nameOf(e.address))
            return (
              <li key={e.time + e.address + e.coin + e.kind + i} className={e.kind}>
                <time>{tTime(e.time)}</time>
                <span>
                  <button type="button" className="wh-link" onClick={() => onPick(e.address)} title={e.address}>
                    {d.title}
                  </button>{' '}
                  — {d.body}
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

export function WhalesPanel() {
  const [selected, setSelected] = useState<string | null>(null)
  const [input, setInput] = useState('')
  const [inputErr, setInputErr] = useState(false)
  const [watch, setWatch] = useState<string[]>(loadWatch)
  const [progress, setProgress] = useState<[number, number] | null>(null)

  const lb = usePoll<LeaderRow[]>('lb', () => fetchLeaderboard().then((r) => r.rows), LEADERBOARD_TTL_MS)
  const sweepKey = lb.data ? lb.data.slice(0, SWEEP_WALLETS).map((r) => r.address).join(',') : null
  const sweep = usePoll<Sweep>(
    sweepKey,
    () => fetchSweep((sweepKey ?? '').split(','), (d, t) => setProgress([d, t])),
    SWEEP_TTL_MS,
  )

  const open = (a: string) => {
    setSelected(a)
    setInputErr(false)
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const a = normAddress(input)
    if (!a) return setInputErr(true)
    setInput('')
    open(a)
  }
  const toggleWatch = (a: string) => {
    const next = watch.includes(a) ? watch.filter((x) => x !== a) : [a, ...watch].slice(0, 50)
    setWatch(next)
    saveWatch(next)
  }

  // Leaderboard + watch list = "known whales" for the tape, and display names
  // for toasts. Rebuilt only when either list changes.
  const names = useMemo(() => new Map((lb.data ?? []).map((r) => [r.address, r.name])), [lb.data])
  const known = useMemo(() => new Set([...names.keys(), ...watch]), [names, watch])
  const nameOf = (a: string) => names.get(a)

  return (
    <div className="wh">
      <div className="card wh-card">
        <form className="wh-search" onSubmit={submit}>
          <input
            value={input}
            onChange={(e) => {
              setInput(e.target.value)
              setInputErr(false)
            }}
            placeholder="Paste any 0x wallet address"
            aria-label="Wallet address"
            aria-invalid={inputErr}
            spellCheck={false}
            autoComplete="off"
          />
          <button type="submit" className="wh-btn">
            Open
          </button>
        </form>
        {inputErr && <div className="wh-status wh-err">That is not a 0x address (0x + 40 hex characters).</div>}
        <div className="wh-watch">
          <span className="wh-watch-label">Watch list</span>
          {watch.length === 0 ? (
            <span className="wh-dim">Empty — open a wallet and press ☆ Watch. Saved in this browser only.</span>
          ) : (
            watch.map((a) => (
              <span key={a} className={'wh-chip' + (a === selected ? ' on' : '')}>
                <button type="button" onClick={() => open(a)} title={a}>
                  {shortAddr(a)}
                </button>
                <button type="button" onClick={() => toggleWatch(a)} aria-label={'Remove ' + a + ' from watch list'}>
                  ×
                </button>
              </span>
            ))
          )}
        </div>
        <WatchAlertsLog watch={watch} nameOf={nameOf} onPick={open} />
      </div>

      <Tape known={known} nameOf={nameOf} onPick={open} />

      {selected && (
        <WalletView
          key={selected}
          address={selected}
          watched={watch.includes(selected)}
          onToggleWatch={() => toggleWatch(selected)}
          onClose={() => setSelected(null)}
        />
      )}

      {lb.error && !lb.data ? (
        <div className="card wh-card">
          <div className="wh-head">
            <h3>Whale positions</h3>
          </div>
          <div className="wh-status wh-err">Couldn't load the leaderboard — retrying. Whale positions need it first.</div>
        </div>
      ) : (
        <SweepView res={sweep} progress={progress} onPick={open} />
      )}

      <Leaderboard res={lb} onPick={open} selected={selected} />
    </div>
  )
}
