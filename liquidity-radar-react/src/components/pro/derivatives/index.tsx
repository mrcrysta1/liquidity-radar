// Pro Desk section: Derivatives. A CoinGlass-style board for one coin:
// cross-exchange funding (with arb spread), open interest by venue,
// long/short and taker ratios, basis, and OI vs price with a regime line.
// Every number comes from a free public API and is labelled with its source.
import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import {
  fetchBasis,
  fetchFundings,
  fetchOi,
  fetchOiHist,
  fetchSentiment,
} from '../../../features/pro/derivatives/api'
import type { Point } from '../../../features/pro/derivatives/api'
import {
  VENUES,
  VENUE_LABEL,
  fmtPct,
  fmtUsd,
  fundingArb,
  isExtreme,
  oiRegime,
  oiShares,
  pctChange,
  sparkPath,
} from '../../../features/pro/derivatives/derivMath'
import type { FundingRow } from '../../../features/pro/derivatives/derivMath'
import { contractNote, fmtPrice, normalizeCoin, venueSymbols } from '../../../features/pro/derivatives/symbols'
import { useRouteCoin } from '../../../features/pro/shared/proRoute'
import { usePoll } from '../../../features/pro/derivatives/usePoll'
import type { PollState } from '../../../features/pro/derivatives/usePoll'
import './derivatives.css'

const PRESETS = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'BNB']

// ~30 large perps listed on all three venues; the selected coin is added if missing.
const TOP = [
  'BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'BNB', 'ADA', 'TRX', 'AVAX', 'LINK',
  'SUI', 'TON', 'DOT', 'LTC', 'BCH', 'NEAR', 'APT', 'UNI', 'AAVE', 'ARB',
  'OP', 'HYPE', 'ENA', 'WLD', 'FIL', 'ATOM', 'ETC', 'INJ', 'TIA', 'SEI',
]

// Funding updates slowly and the HL call is heavy-ish: 60s. The 1h series
// only change on the hour, so 5 minutes is plenty.
const FAST_MS = 60_000
const SLOW_MS = 300_000

const hhmm = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

function Status<T>({ st, what }: { st: PollState<T>; what: string }) {
  if (st.loading) return <div className="deriv-status">Loading {what}…</div>
  if (st.error && st.data == null) return <div className="deriv-status deriv-err">Couldn't load {what} — retrying</div>
  if (st.error) return <div className="deriv-status deriv-stale">Stale — last update failed, showing {hhmm(st.at)} data</div>
  return <div className="deriv-status">Updated {hhmm(st.at)}</div>
}

function Card({ title, src, children }: { title: string; src: string; children: ReactNode }) {
  return (
    <section className="card deriv-card">
      <header className="deriv-head">
        <h3>{title}</h3>
        <span className="deriv-src">{src}</span>
      </header>
      {children}
    </section>
  )
}

function Spark({ pts, w = 120, h = 28, cls = 'deriv-line' }: { pts: number[]; w?: number; h?: number; cls?: string }) {
  const d = sparkPath(pts, w, h)
  if (!d) return <span className="deriv-dim">—</span>
  return (
    <svg className="deriv-spark" viewBox={`0 0 ${w} ${h}`} width={w} height={h} preserveAspectRatio="none" aria-hidden="true">
      <path d={d} className={cls} />
    </svg>
  )
}

const signCls = (v: number) => (v > 0 ? 'pro-up' : v < 0 ? 'pro-down' : '')

// ---------------------------------------------------------------------------

function FundingTable({ coin, onPick }: { coin: string; onPick: (c: string) => void }) {
  const st = usePoll(fetchFundings, FAST_MS, 'all')
  const [unit, setUnit] = useState<'8h' | 'apr'>('8h')
  const rows = useMemo(() => {
    if (!st.data) return []
    const want = TOP.includes(coin) ? TOP : [coin, ...TOP]
    const by = new Map(st.data.map((r) => [r.coin, r]))
    return want
      .map((c) => by.get(c))
      .filter((r): r is FundingRow => !!r)
      .map((r) => ({ row: r, arb: fundingArb(r) }))
      .sort((a, b) => (b.arb?.spreadApr ?? -1) - (a.arb?.spreadApr ?? -1))
  }, [st.data, coin])

  return (
    <Card title="Cross-exchange funding" src="Hyperliquid predictedFundings (Binance · Bybit · Hyperliquid)">
      <div className="deriv-toolbar">
        <Status st={st} what="funding" />
        <div className="deriv-seg" role="group" aria-label="Funding unit">
          <button type="button" className={unit === '8h' ? 'on' : ''} onClick={() => setUnit('8h')}>% / 8h</button>
          <button type="button" className={unit === 'apr' ? 'on' : ''} onClick={() => setUnit('apr')}>APR %</button>
        </div>
      </div>
      {rows.length > 0 && (
        <div className="table-scroll">
          <table className="pro-table deriv-fund">
            <thead>
              <tr>
                <th scope="col">Coin</th>
                {VENUES.map((v) => <th scope="col" key={v}>{VENUE_LABEL[v]}</th>)}
                <th scope="col">Arb spread (APR)</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ row, arb }) => (
                <tr key={row.coin} className={row.coin === coin ? 'deriv-sel' : ''} onClick={() => onPick(row.coin)}>
                  <td><button type="button" className="deriv-coin">{row.coin}</button></td>
                  {VENUES.map((v) => {
                    const f = row.venues[v]
                    if (!f) return <td key={v} className="deriv-dim">—</td>
                    const val = unit === '8h' ? fmtPct(f.rate8h, 4) : fmtPct(f.apr, 1)
                    return (
                      <td key={v} className={signCls(f.rate8h) + (isExtreme(f.rate8h) ? ' deriv-hot' : '')} title={`paid every ${f.intervalH}h`}>
                        {val}
                      </td>
                    )
                  })}
                  <td>
                    {arb ? (
                      <span>
                        <b>{arb.spreadApr.toFixed(1)}%</b>{' '}
                        <span className="deriv-dim">L {VENUE_LABEL[arb.longVenue]} / S {VENUE_LABEL[arb.shortVenue]}</span>
                      </span>
                    ) : (
                      <span className="deriv-dim">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="pro-note">
        Predicted next funding, normalised to % per 8h and simple APR (rate × payments per year). Highlighted cells are beyond
        ±0.05%/8h. Arb = long the lowest-funding venue, short the highest; before fees, slippage and rate changes. Tap a row to
        select the coin.
      </p>
    </Card>
  )
}

function OiByExchange({ coin }: { coin: string }) {
  const st = usePoll(() => fetchOi(coin), FAST_MS, coin)
  const venues = st.data
    ? ([
        ['Binance', st.data.binance],
        ['Bybit', st.data.bybit],
        ['Hyperliquid', st.data.hyperliquid],
      ] as const)
    : []
  const { total, share } = oiShares<string>(Object.fromEntries(venues))
  return (
    <Card title={`Open interest · ${coin}`} src="Binance openInterest × mark · Bybit tickers · Hyperliquid metaAndAssetCtxs">
      <Status st={st} what="open interest" />
      {st.data && (
        <>
          <ul className="deriv-bars">
            {venues.map(([name, v]) => (
              <li key={name}>
                <span className="deriv-bar-name">{name}</span>
                <span className="deriv-bar-track">
                  <span className="deriv-bar-fill" style={{ width: ((share[name] ?? 0) * 100).toFixed(1) + '%' }} />
                </span>
                <span className="deriv-bar-val">
                  {Number.isFinite(v) ? fmtUsd(v) : 'n/a'}
                  {share[name] != null && <span className="deriv-dim"> {((share[name] ?? 0) * 100).toFixed(0)}%</span>}
                </span>
              </li>
            ))}
          </ul>
          <div className="deriv-total">
            Total <b>{fmtUsd(total)}</b> <span className="deriv-dim">USD notional, venues that answered</span>
          </div>
        </>
      )}
    </Card>
  )
}

function RatioRow({ label, pts, unit }: { label: string; pts: Point[]; unit?: string }) {
  const last = pts.length ? pts[pts.length - 1].v : null
  return (
    <tr>
      <td>{label}</td>
      <td className={last == null ? 'deriv-dim' : last >= 1 ? 'pro-up' : 'pro-down'}>
        {last == null ? 'n/a' : last.toFixed(2) + (unit ?? '')}
      </td>
      <td className="deriv-spark-cell"><Spark pts={pts.map((p) => p.v)} /></td>
    </tr>
  )
}

function SentimentCards({ coin }: { coin: string }) {
  const st = usePoll(() => fetchSentiment(coin), SLOW_MS, coin)
  const s = st.data
  return (
    <>
      <Card title={`Long / short · ${coin}`} src="Binance futures/data · Bybit account-ratio · 1h × 48">
        <Status st={st} what="long/short ratios" />
        {s && (
          <div className="table-scroll">
            <table className="pro-table">
              <thead>
                <tr><th scope="col">Ratio (longs ÷ shorts)</th><th scope="col">Latest</th><th scope="col">48h</th></tr>
              </thead>
              <tbody>
                <RatioRow label="Binance all accounts" pts={s.global} />
                <RatioRow label="Binance top accounts" pts={s.topAccounts} />
                <RatioRow label="Binance top positions" pts={s.topPositions} />
                <RatioRow label="Bybit all accounts" pts={s.bybit} />
              </tbody>
            </table>
          </div>
        )}
        <p className="pro-note">Above 1 = more longs than shorts. Accounts count traders; positions weigh by size.</p>
      </Card>
      <Card title={`Taker buy / sell · ${coin}`} src="Binance takerlongshortRatio · 1h × 48">
        <Status st={st} what="taker flow" />
        {s && (
          <div className="table-scroll">
            <table className="pro-table">
              <tbody>
                <RatioRow label="Buy vol ÷ sell vol" pts={s.taker} />
              </tbody>
            </table>
          </div>
        )}
        <p className="pro-note">Market-order volume per hour. Above 1 = aggressive buyers dominate.</p>
      </Card>
    </>
  )
}

function BasisCard({ coin }: { coin: string }) {
  const st = usePoll(() => fetchBasis(coin), SLOW_MS, coin)
  const b = st.data
  return (
    <Card title={`Basis · ${coin}`} src="Binance futures/data/basis · 1h">
      <Status st={st} what="basis" />
      {b && (
        <div className="table-scroll">
          <table className="pro-table">
            <thead>
              <tr><th scope="col">Contract</th><th scope="col">Basis</th><th scope="col">Annualised</th><th scope="col">Futures / index</th></tr>
            </thead>
            <tbody>
              {(
                [
                  ['Perpetual', b.perp],
                  ['Current quarter', b.quarter],
                ] as const
              ).map(([name, r]) => (
                <tr key={name}>
                  <td>{name}</td>
                  {r ? (
                    <>
                      <td className={signCls(r.basisPct)}>{fmtPct(r.basisPct, 3)}</td>
                      <td className={r.annPct == null ? 'deriv-dim' : signCls(r.annPct)}>
                        {r.annPct == null ? 'n/a' : fmtPct(r.annPct, 2)}
                      </td>
                      <td>{fmtPrice(r.futures)} / {fmtPrice(r.index)}</td>
                    </>
                  ) : (
                    <td colSpan={3} className="deriv-dim">not listed</td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="pro-note">
        Basis = (futures − index) ÷ index. Perpetuals have no expiry, so Binance gives no annualised figure; funding is their carry.
      </p>
    </Card>
  )
}

function OiVsPrice({ coin }: { coin: string }) {
  const st = usePoll(() => fetchOiHist(coin), SLOW_MS, coin)
  const h = st.data
  const priceChg = h ? pctChange(h.map((p) => p.price)) : null
  const oiChg = h ? pctChange(h.map((p) => p.oiUsd)) : null
  const reg = oiRegime(priceChg, oiChg)
  return (
    <Card title={`OI vs price · ${coin}`} src="Binance openInterestHist · 1h × 48">
      <Status st={st} what="OI history" />
      {h && (
        <>
          <svg className="deriv-dual" viewBox="0 0 300 80" preserveAspectRatio="none" aria-label="Open interest and price, last 48 hours">
            <path d={sparkPath(h.map((p) => p.price), 300, 80)} className="deriv-line" />
            <path d={sparkPath(h.map((p) => p.oiUsd), 300, 80)} className="deriv-line2" />
          </svg>
          <div className="deriv-legend">
            <span><i className="deriv-key" /> Price {priceChg != null && <b className={signCls(priceChg)}>{fmtPct(priceChg)}</b>}</span>
            <span><i className="deriv-key deriv-key2" /> OI (USD) {oiChg != null && <b className={signCls(oiChg)}>{fmtPct(oiChg)}</b>}</span>
            <span className="deriv-dim">now {fmtUsd(h[h.length - 1].oiUsd)}</span>
          </div>
          <p className={'deriv-regime ' + (reg.tone === 'up' ? 'pro-up' : reg.tone === 'down' ? 'pro-down' : '')}>{reg.text}</p>
        </>
      )}
      <p className="pro-note">Change over the last 48 hours. Price is Binance's mark at each snapshot (OI value ÷ OI). Each line is scaled on its own.</p>
    </Card>
  )
}

// ---------------------------------------------------------------------------

export function DerivativesPanel() {
  // From /pro/derivatives?coin=… when given; picks go back to the address.
  const [coin, setCoin] = useRouteCoin('BTC')
  const [draft, setDraft] = useState('')
  const submit = () => {
    // Plain tickers only (1000PEPE / kPEPE become PEPE); symbols.ts maps them per venue.
    const c = normalizeCoin(draft)
    if (c) setCoin(c)
    setDraft('')
  }
  const note = contractNote(venueSymbols(coin))
  return (
    <div className="deriv">
      <div className="deriv-picker">
        {PRESETS.map((c) => (
          <button key={c} type="button" className={'pro-tab' + (c === coin ? ' active' : '')} onClick={() => setCoin(c)}>
            {c}
          </button>
        ))}
        <form
          className="deriv-form"
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Other coin, e.g. LINK"
            aria-label="Coin ticker"
            maxLength={16}
          />
          <button type="submit" className="pro-tab">Go</button>
        </form>
        {!PRESETS.includes(coin) && <span className="deriv-cur">Showing {coin}</span>}
      </div>
      {note && <p className="pro-note">{note}</p>}
      <FundingTable coin={coin} onPick={setCoin} />
      <div className="pro-grid">
        <OiByExchange coin={coin} />
        <OiVsPrice coin={coin} />
        <SentimentCards coin={coin} />
        <BasisCard coin={coin} />
      </div>
    </div>
  )
}
