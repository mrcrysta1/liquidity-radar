// Pro Desk section: Setups. Six rule-based scans over the top Binance USDT
// perps (short-squeeze, long-flush, OI divergence, funding flip, volume
// breakout, RSI confluence), each a card listing the coins that match with
// the numbers that triggered it, plus a track record of how past matches
// moved 4h and 24h later (logged in this browser only).
//
// Data: features/pro/setups/api — everything is shared with the Screener,
// Derivatives and Heatmaps caches; see that file for the call budget.
import { useEffect, useState } from 'react'
import { getActiveTab, setSymbol, subscribeActiveTab, switchTab } from '../../../features/actions/userActions'
import { CACHE_MS, CANDIDATES, UNIVERSE_SIZE, fetchSetups } from '../../../features/pro/setups/api'
import type { SetupsData } from '../../../features/pro/setups/api'
import { SCANS, fmtFact } from '../../../features/pro/setups/rules'
import type { Match, ScanInfo } from '../../../features/pro/setups/rules'
import { clearTrack, summarize } from '../../../features/pro/setups/track'
import type { HorizonStats, ScanRecord } from '../../../features/pro/setups/track'
import { fmtPrice } from '../../../features/pro/perps/perpMath'
import './setups.css'

const RETRY_MS = 30_000
const PRO_TAB = 'pro'

const hhmm = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

function openChart(sym: string): void {
  // Same hand-off as the Screener and Heatmaps: the Charts tab, then the coin.
  switchTab('multichart')
  void setSymbol(sym, { keepTab: true })
}

// --- data hook --------------------------------------------------------------

type State = { data: SetupsData | null; error: boolean; at: number; loading: boolean }

/**
 * Runs the scan while the page is visible and the Pro Desk tab is open,
 * every CACHE_MS (the per-coin caches expire then), retrying sooner after a
 * failure. The last good answer stays on screen through a failed refresh.
 */
function useSetups(): State {
  const [st, setSt] = useState<State>({ data: null, error: false, at: 0, loading: true })

  useEffect(() => {
    let alive = true
    let running = false
    let timer: ReturnType<typeof setTimeout> | null = null
    let lastDone = 0
    const isStale = () => !alive
    const seen = () => !document.hidden && getActiveTab() === PRO_TAB

    const schedule = (ms: number) => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        void run()
      }, ms)
    }
    const run = async () => {
      if (!alive || running || !seen()) return
      running = true
      try {
        const data = await fetchSetups(isStale)
        if (!alive) return
        lastDone = Date.now()
        setSt({ data, error: false, at: lastDone, loading: false })
        schedule(CACHE_MS)
      } catch {
        if (!alive) return
        setSt((s) => ({ ...s, error: true, loading: false }))
        schedule(RETRY_MS)
      } finally {
        running = false
      }
    }
    const onWake = () => {
      if (!seen() || running) return
      if (Date.now() - lastDone >= CACHE_MS) {
        if (timer) clearTimeout(timer)
        timer = null
        void run()
      }
    }
    void run()
    document.addEventListener('visibilitychange', onWake)
    const offTab = subscribeActiveTab(onWake)
    return () => {
      alive = false
      if (timer) clearTimeout(timer)
      document.removeEventListener('visibilitychange', onWake)
      offTab()
    }
  }, [])

  return st
}

// --- pieces -----------------------------------------------------------------

function Strength({ v }: { v: number }) {
  const tone = v >= 67 ? 'hi' : v >= 34 ? 'mid' : 'lo'
  return (
    <span className={'su-strength su-' + tone} title={`Strength ${v}/100: how far past every threshold`}>
      <span className="su-bar" style={{ width: v + '%' }} />
      <span className="su-strength-n">{v}</span>
    </span>
  )
}

function MatchRow({ m }: { m: Match }) {
  const arrow = m.direction === 'up' ? '▲' : m.direction === 'down' ? '▼' : ''
  return (
    <li className="su-match">
      <div className="su-match-head">
        <button type="button" className="su-sym" onClick={() => openChart(m.symbol)} title={`Open ${m.base} in Charts`}>
          {m.base}
        </button>
        <span className="su-price">{fmtPrice(m.price)}</span>
        {arrow && (
          <span className={'su-dir ' + (m.direction === 'up' ? 'pro-up' : 'pro-down')} title={`Expected direction: ${m.direction}`}>
            {arrow}
          </span>
        )}
        <Strength v={m.strength} />
      </div>
      <div className="su-facts">
        {m.facts.map((f) => (
          <span key={f.label} className="su-fact">
            <span className="su-fact-l">{f.label}</span> <b>{fmtFact(f)}</b>
          </span>
        ))}
      </div>
      <p className="su-why">{m.why}</p>
    </li>
  )
}

function ScanCard({ info, matches, ready }: { info: ScanInfo; matches: Match[]; ready: boolean }) {
  return (
    <section className="card su-card">
      <header className="su-card-head">
        <h4>{info.label}</h4>
        <span className="su-count">{ready ? matches.length : '…'}</span>
        <details className="su-info">
          <summary aria-label={`Rules for ${info.label}`} title="Rules and thresholds">i</summary>
          <div className="su-info-pop">
            <p>{info.about}</p>
            <ul>
              {info.criteria.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
            <p className="su-info-foot">
              Strength = average of how far each number sits between its threshold (0) and the "full" value (100).
              {info.direction === 'up' && ' Matches are expected to move up.'}
              {info.direction === 'down' && ' Matches are expected to move down.'}
              {info.direction === 'depends' && ' Expected direction depends on the case (shown per coin).'}
              {info.direction === null && ' No direction is implied.'}
            </p>
          </div>
        </details>
      </header>
      {ready && matches.length === 0 && <p className="su-none">No coin matches right now.</p>}
      {matches.length > 0 && (
        <ul className="su-list">
          {matches.map((m) => (
            <MatchRow key={m.symbol} m={m} />
          ))}
        </ul>
      )}
    </section>
  )
}

const pct = (v: number | null, dp = 1) => (v == null ? '—' : (v > 0 ? '+' : '') + v.toFixed(dp) + '%')
const rate = (v: number | null) => (v == null ? 'n/a' : Math.round(v * 100) + '%')

function HCells({ h }: { h: HorizonStats }) {
  return (
    <>
      <td>{h.n}</td>
      <td>{h.n ? rate(h.hitRate) : '—'}</td>
      <td className={h.avgMove == null ? '' : h.avgMove > 0 ? 'pro-up' : h.avgMove < 0 ? 'pro-down' : ''}>{pct(h.avgMove)}</td>
    </>
  )
}

function TrackRecord({ record, onClear }: { record: ScanRecord[]; onClear: () => void }) {
  const total = record.reduce((n, r) => n + r.h4.n + r.h24.n + r.pending, 0)
  return (
    <section className="card su-card su-track">
      <header className="su-card-head">
        <h4>Track record</h4>
        <span className="su-count" title="Entries logged">{total}</span>
        {total > 0 && (
          <button type="button" className="su-clear" onClick={onClear}>
            Clear
          </button>
        )}
      </header>
      <p className="su-track-warn">Small sample, logged in this browser only, not a backtest.</p>
      <div className="table-scroll">
        <table className="pro-table su-track-table">
          <thead>
            <tr>
              <th>Scan</th>
              <th title="Resolved after 4h">n 4h</th>
              <th title="Share that moved the expected way after 4h (n/a when the scan has no side)">Hit 4h</th>
              <th title="Mean move after 4h, signed in the expected direction">Avg 4h</th>
              <th title="Resolved after 24h">n 24h</th>
              <th title="Share that moved the expected way after 24h">Hit 24h</th>
              <th title="Mean move after 24h, signed in the expected direction">Avg 24h</th>
              <th title="Logged but not old enough yet">Pending</th>
            </tr>
          </thead>
          <tbody>
            {record.map((r) => (
              <tr key={r.scan}>
                <td>{r.label}</td>
                <HCells h={r.h4} />
                <HCells h={r.h24} />
                <td>{r.pending}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="pro-note">
        A coin is logged with its Binance price the first time it appears in a scan (once per 24h per scan). On later visits the
        price 4h and 24h after that moment is read from the next 1h Binance bar and the move is recorded. "Avg" is signed in the
        scan's expected direction, so a positive number means the scan was right on average; "Hit" is the share of matches that
        moved that way. Funding flip has no side, so only the raw average is shown.
      </p>
    </section>
  )
}

// --- panel ------------------------------------------------------------------

export function SetupsPanel() {
  const st = useSetups()
  // "Clear" empties the table for the current answer; the next fetch re-reads storage.
  const [clearedAt, setClearedAt] = useState<number | null>(null)
  const shown: ScanRecord[] | null = clearedAt === st.at ? summarize([]) : (st.data?.record ?? null)
  const onClear = () => {
    clearTrack()
    setClearedAt(st.at)
  }

  const byScan = (id: string) => (st.data ? st.data.matches.filter((m) => m.scan === id) : [])
  const cov = st.data?.coverage

  return (
    <div className="setups">
      <header className="su-head">
        <h3>Setups</h3>
        <span className="su-src">
          Binance USDT-M (price, volume, funding, OI history, RSI) · Bybit + Hyperliquid (funding spread, OI fallback)
        </span>
      </header>

      <div className="su-status">
        {st.loading && <span>Scanning the top {UNIVERSE_SIZE} perps…</span>}
        {st.error && st.data == null && <span className="su-err">Couldn't run the scans — retrying</span>}
        {st.error && st.data != null && <span className="su-stale">Stale — last scan failed, showing {hhmm(st.at)} results</span>}
        {!st.error && st.data && cov && (
          <span>
            {st.data.matches.length} matches across {cov.universe} coins · RSI for {cov.rsi}, OI change for {cov.oi} · updated {hhmm(st.at)} ·
            rescans every {Math.round(CACHE_MS / 60_000)} min
          </span>
        )}
        {st.data && st.data.failed.length > 0 && <span className="su-stale">No answer from {st.data.failed.join(', ')} — those inputs are unknown</span>}
      </div>

      <div className="pro-grid su-grid">
        {SCANS.map((s) => (
          <ScanCard key={s.id} info={s} matches={byScan(s.id)} ready={st.data != null} />
        ))}
      </div>

      {shown && <TrackRecord record={shown} onClear={onClear} />}

      <p className="pro-note">
        Universe: the top {UNIVERSE_SIZE} Binance USDT crypto perpetuals by 24h volume. Funding is Binance's predicted rate as simple
        APR; the venue spread compares it with Bybit and Hyperliquid. RSI(14) 1h/4h comes from the Heatmaps scan cache. OI 24h change,
        the 7-day volume average and the last settled funding are fetched only for the {CANDIDATES} most interesting coins per pass
        (by funding, 24h change and RSI); other coins use this browser's Bybit OI snapshot where one exists, labelled as such, and
        cannot match the OI, volume or flip rules otherwise. Rules and thresholds are in each card's "i". Tap a coin to open it in
        Charts. Nothing here is advice.
      </p>
    </div>
  )
}
