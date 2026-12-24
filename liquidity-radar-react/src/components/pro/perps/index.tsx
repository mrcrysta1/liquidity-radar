// Pro Desk section: Perp Screener. Every Binance USDT-M crypto perpetual in
// one sortable table, with funding/basis from Binance and open interest from
// Bybit and Hyperliquid (one bulk call each). Paged 50 rows at a time.
import { useEffect, useMemo, useState } from 'react'
import { setSymbol, switchTab } from '../../../features/actions/userActions'
import { fmtPct, fmtUsd } from '../../../features/pro/derivatives/derivMath'
import { usePoll } from '../../../features/pro/derivatives/usePoll'
import { fetchScreener } from '../../../features/pro/perps/api'
import {
  EXTREME_APR,
  PRESETS,
  filterRows,
  fmtCountdown,
  fmtPrice,
  pageCount,
  pageOf,
  sortRows,
} from '../../../features/pro/perps/perpMath'
import type { FundingFilter, PerpRow, PresetId, Sort, SortKey } from '../../../features/pro/perps/perpMath'
import './perps.css'

const REFRESH_MS = 60_000

const MIN_VOL: { v: number; label: string }[] = [
  { v: 0, label: 'Any volume' },
  { v: 1e6, label: '≥ $1M' },
  { v: 1e7, label: '≥ $10M' },
  { v: 5e7, label: '≥ $50M' },
  { v: 1e8, label: '≥ $100M' },
]

const FUNDING: { v: FundingFilter; label: string }[] = [
  { v: 'all', label: 'Any funding' },
  { v: 'pos', label: 'Funding > 0' },
  { v: 'neg', label: 'Funding < 0' },
  { v: 'extreme', label: `|APR| > ${EXTREME_APR}%` },
]

type Col = { key: SortKey; label: string; title: string }

const hhmm = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const signCls = (v: number) => (v > 0 ? 'pro-up' : v < 0 ? 'pro-down' : '')

function openChart(sym: string): void {
  // Same hand-off as the Heatmaps section: the Charts tab, then the coin.
  switchTab('multichart')
  void setSymbol(sym, { keepTab: true })
}

function ago(t: number, now: number): string {
  const h = (now - t) / 3_600_000
  return h >= 1 ? `${Math.floor(h)}h` : `${Math.round(h * 60)}m`
}

function PerpTable({ rows, cols, sort, onSort }: { rows: PerpRow[]; cols: Col[]; sort: Sort; onSort: (k: SortKey) => void }) {
  // Own clock so the 1s tick re-renders only the visible page.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => {
      if (!document.hidden) setNow(Date.now())
    }, 1000)
    return () => clearInterval(id)
  }, [])

  return (
    <div className="table-scroll">
      <table className="pro-table perps-table">
        <thead>
          <tr>
            {cols.map((c) => {
              const on = sort.key === c.key || (c.key === 'chg24' && sort.key === 'absChg24')
              return (
                <th scope="col" key={c.key} title={c.title} aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                  <button type="button" className={'perps-th' + (on ? ' on' : '')} onClick={() => onSort(c.key)}>
                    {c.label}
                    {on ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                  </button>
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.symbol} onClick={() => openChart(r.symbol)} title={`Open ${r.base} in Charts`}>
              <td>
                <button type="button" className="perps-sym">{r.base}</button>
              </td>
              <td>{fmtPrice(r.price)}</td>
              <td className={signCls(r.chg1h)}>{fmtPct(r.chg1h)}</td>
              <td className={signCls(r.chg24)}>{fmtPct(r.chg24)}</td>
              <td>{fmtUsd(r.vol24)}</td>
              <td className={signCls(r.fund8h)} title={`settles every ${r.intervalH}h`}>
                {fmtPct(r.fund8h, 4)}
              </td>
              <td className={signCls(r.apr) + (Math.abs(r.apr) > EXTREME_APR ? ' perps-hot' : '')}>{fmtPct(r.apr, 1)}</td>
              <td className="perps-dim">{fmtCountdown(r.nextFunding, now)}</td>
              <td>{fmtUsd(r.bybitOi)}</td>
              <td>{fmtUsd(r.hlOi)}</td>
              <td className={signCls(r.oiChg)}>{fmtPct(r.oiChg, 1)}</td>
              <td className={signCls(r.basis)}>{fmtPct(r.basis, 3)}</td>
              <td>{Number.isFinite(r.volOi) ? r.volOi.toFixed(2) + '×' : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function PerpsPanel() {
  const st = usePoll(fetchScreener, REFRESH_MS, 'all')
  const [q, setQ] = useState('')
  const [minVol, setMinVol] = useState(0)
  const [funding, setFunding] = useState<FundingFilter>('all')
  const [sort, setSort] = useState<Sort>({ key: 'vol24', dir: 'desc' })
  const [preset, setPreset] = useState<PresetId | null>('volume')
  const [page, setPage] = useState(0)

  const baselineAt = st.data?.baselineAt ?? null
  const cols: Col[] = useMemo(
    () => [
      { key: 'symbol', label: 'Symbol', title: 'Binance USDT-M perpetual' },
      { key: 'price', label: 'Price', title: 'Binance last price (USDT)' },
      { key: 'chg1h', label: '1h %', title: 'Bybit last vs its price 1h ago' },
      { key: 'chg24', label: '24h %', title: 'Binance 24h change' },
      { key: 'vol24', label: '24h Vol', title: 'Binance 24h quote volume (USDT)' },
      { key: 'fund8h', label: 'Fund /8h', title: 'Binance predicted funding, % per 8h' },
      { key: 'apr', label: 'APR', title: 'Funding as simple APR %' },
      { key: 'nextFunding', label: 'Next fund', title: 'Time to next Binance funding settlement' },
      { key: 'bybitOi', label: 'Bybit OI', title: 'Bybit open interest, USD (one side)' },
      { key: 'hlOi', label: 'HL OI', title: 'Hyperliquid open interest, USD' },
      {
        key: 'oiChg',
        label: baselineAt ? `OI Δ ${ago(baselineAt, st.at)}` : 'OI Δ',
        title: baselineAt ? `Bybit OI change since this browser's snapshot at ${hhmm(baselineAt)}` : 'Needs a snapshot at least 1h old',
      },
      { key: 'basis', label: 'Basis', title: '(mark − index) ÷ index, Binance' },
      { key: 'volOi', label: 'Vol/OI', title: 'Bybit 24h turnover ÷ Bybit OI' },
    ],
    [baselineAt, st.at],
  )

  const filtered = useMemo(
    () => (st.data ? sortRows(filterRows(st.data.rows, { q, minVol, funding }), sort) : []),
    [st.data, q, minVol, funding, sort],
  )
  const pages = pageCount(filtered.length)
  const cur = Math.min(page, pages - 1)
  const visible = useMemo(() => pageOf(filtered, cur), [filtered, cur])

  const onSort = (key: SortKey) => {
    setPreset(null)
    setPage(0)
    // Text sorts A→Z first, numbers high→low first.
    setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'symbol' ? 'asc' : 'desc' }))
  }
  const onPreset = (id: PresetId) => {
    const p = PRESETS.find((x) => x.id === id)
    if (!p) return
    setPreset(id)
    setSort(p.sort)
    setPage(0)
  }

  return (
    <section className="card perps">
      <header className="perps-head">
        <h3>Perp screener</h3>
        <span className="perps-src">Binance USDT-M (price, volume, funding, basis) · Bybit (1h %, OI) · Hyperliquid (OI)</span>
      </header>

      <div className="perps-presets" role="group" aria-label="Presets">
        {PRESETS.map((p) => (
          <button key={p.id} type="button" className={'pro-tab' + (preset === p.id ? ' active' : '')} onClick={() => onPreset(p.id)}>
            {p.label}
          </button>
        ))}
      </div>

      <div className="perps-filters">
        <input
          type="search"
          value={q}
          placeholder="Search coin…"
          aria-label="Search coin"
          onChange={(e) => {
            setQ(e.target.value)
            setPage(0)
          }}
        />
        <select aria-label="Minimum 24h volume" value={minVol} onChange={(e) => { setMinVol(Number(e.target.value)); setPage(0) }}>
          {MIN_VOL.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}
        </select>
        <select aria-label="Funding filter" value={funding} onChange={(e) => { setFunding(e.target.value as FundingFilter); setPage(0) }}>
          {FUNDING.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}
        </select>
      </div>

      <div className="perps-status">
        {st.loading && <span>Loading every perpetual…</span>}
        {st.error && st.data == null && <span className="perps-err">Couldn't load the screener — retrying</span>}
        {st.error && st.data != null && <span className="perps-stale">Stale — last update failed, showing {hhmm(st.at)} data</span>}
        {!st.error && st.data && (
          <span>
            {filtered.length} of {st.data.rows.length} perps · updated {hhmm(st.at)} · refreshes every 60s
          </span>
        )}
        {st.data && st.data.failed.length > 0 && <span className="perps-stale">No answer from {st.data.failed.join(', ')} — those columns show —</span>}
        {st.data && !st.data.cryptoOnly && <span className="perps-stale">Couldn't read Binance's listing; non-crypto perps may appear</span>}
      </div>

      {st.data && <PerpTable rows={visible} cols={cols} sort={sort} onSort={onSort} />}

      {pages > 1 && (
        <nav className="perps-pager" aria-label="Pages">
          <button type="button" disabled={cur === 0} onClick={() => setPage(cur - 1)}>‹ Prev</button>
          <span>
            Page {cur + 1} / {pages}
          </span>
          <button type="button" disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)}>Next ›</button>
        </nav>
      )}

      <p className="pro-note">
        Funding is Binance's predicted next rate, shown per 8h and as simple APR (rate × settlements per year); highlighted
        beyond ±{EXTREME_APR}% APR. Basis = (mark − index) ÷ index. Bybit OI is the one-sided figure, comparable to
        Hyperliquid's. Neither venue publishes bulk OI history, so OI Δ compares Bybit OI with a snapshot this browser saved
        (hourly, kept 25h); it appears once a snapshot is at least 1h old and the header shows its age. Vol/OI uses Bybit on
        both sides. Coins are matched across venues by name, ignoring 1000/k contract-size markers. Tap a row to open the coin
        in Charts.
      </p>
    </section>
  )
}
