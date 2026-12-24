// Pro Desk section: Options. Deribit BTC/ETH option analytics built from the
// public book summary, index price, DVOL and realised-vol endpoints. All
// math lives in features/pro/options/optionsMath.ts (unit tested).
import { useMemo, useState } from 'react'
import { fetchOptionsSnapshot, fetchVolSnapshot, type OptCurrency } from '../../../features/pro/options/deribit'
import {
  YEAR_MS,
  atmIv,
  forwardOf,
  gexByStrike,
  listExpiries,
  maxPain,
  oiByStrike,
  putCallRatios,
  skew25,
  smile,
  type OptionRow,
} from '../../../features/pro/options/optionsMath'
import { useNow, usePoll } from '../../../features/pro/options/usePoll'
import { Lines, SignedBars } from './charts'
import './options.css'

const BOOK_EVERY = 60_000 // the option book is ~1k rows: once a minute
const VOL_EVERY = 300_000 // DVOL is hourly, realised vol hourly
const STALE_MS = 3 * 60_000

const usd = (v: number) => '$' + Math.round(v).toLocaleString('en-US')
const pct = (v: number | null, d = 1) => (v == null ? '—' : v.toFixed(d) + '%')
const ratio = (v: number | null) => (v == null ? '—' : v.toFixed(2))
const coin = (v: number) => (v >= 1000 ? (v / 1000).toFixed(1) + 'k' : v.toFixed(0))
const kStrike = (v: number) => (v >= 1000 ? (v / 1000).toFixed(v >= 10000 ? 0 : 1) + 'k' : v.toFixed(0))
const dte = (ms: number, now: number) => Math.max(0, (ms - now) / 86_400_000)
const ago = (t: number | null, now: number) => (t == null ? '' : Math.max(0, Math.round((now - t) / 1000)) + 's ago')

// Strikes far from spot carry little OI and squash the charts; show the
// band where trading actually happens.
const BAND = [0.5, 1.6] as const
const inBand = (k: number, spot: number) => k >= spot * BAND[0] && k <= spot * BAND[1]

function Status({ label, err, at, now }: { label: string; err: string | null; at: number | null; now: number }) {
  if (err && at == null) return <span className="opt-badge opt-bad">Couldn't load {label} — retrying</span>
  if (err) return <span className="opt-badge opt-warn">{label}: refresh failed, showing data from {ago(at, now)} — retrying</span>
  if (at != null && now - at > STALE_MS) return <span className="opt-badge opt-warn">{label} stale ({ago(at, now)})</span>
  return null
}

export function OptionsPanel() {
  const [cur, setCur] = useState<OptCurrency>('BTC')
  const [pick, setPick] = useState<string>('')
  const [gexAll, setGexAll] = useState(false)
  const book = usePoll('book:' + cur, () => fetchOptionsSnapshot(cur), BOOK_EVERY)
  const vol = usePoll('vol:' + cur, () => fetchVolSnapshot(cur), VOL_EVERY)
  const clock = useNow(10_000)

  const snap = book.data
  const expiries = useMemo(() => (snap ? listExpiries(snap.rows, snap.fetchedAt) : []), [snap])
  const exp = expiries.find((e) => e.code === pick) ?? expiries[0]

  // Per-expiry rows and the per-expiry table (term structure, ratios, skew).
  const byExp = useMemo(() => {
    const m = new Map<string, OptionRow[]>()
    if (snap) for (const r of snap.rows) if (r.expiryMs > snap.fetchedAt) m.set(r.expiryCode, [...(m.get(r.expiryCode) ?? []), r])
    return m
  }, [snap])

  const term = useMemo(() => {
    if (!snap) return []
    return expiries.map((e) => {
      const rows = byExp.get(e.code) ?? []
      const fwd = forwardOf(rows) ?? snap.spot
      const t = (e.expiryMs - snap.fetchedAt) / YEAR_MS
      return {
        ...e,
        days: dte(e.expiryMs, snap.fetchedAt),
        fwd,
        atm: atmIv(rows, fwd),
        skew: skew25(rows, fwd, t),
        pc: putCallRatios(rows),
        mp: maxPain(oiByStrike(rows)),
      }
    })
  }, [snap, expiries, byExp])

  const total = useMemo(() => (snap ? putCallRatios(snap.rows.filter((r) => r.expiryMs > snap.fetchedAt)) : null), [snap])

  if (!snap) {
    return (
      <div className="card pro-empty">
        {book.error ? `Couldn't load Deribit ${cur} options — retrying` : `Loading Deribit ${cur} options…`}
      </div>
    )
  }

  const spot = snap.spot
  const rowsE = exp ? (byExp.get(exp.code) ?? []) : []
  const info = term.find((t) => t.code === exp?.code)
  const strikes = oiByStrike(rowsE)
  const mp = info?.mp ?? null
  const mpDist = mp ? ((mp.strike - spot) / spot) * 100 : null
  const fwd = info?.fwd ?? spot

  const oiBars = strikes
    .filter((s) => inBand(s.strike, spot) && s.callOi + s.putOi > 0)
    .map((s) => ({
      x: s.strike,
      up: s.callOi,
      down: s.putOi,
      label: `Strike ${usd(s.strike)} — calls ${s.callOi.toFixed(1)} ${cur}, puts ${s.putOi.toFixed(1)} ${cur}`,
    }))
  const markers = [{ x: spot, label: 'Spot ' + kStrike(spot), cls: 'opt-m-spot' }]
  if (mp) markers.push({ x: mp.strike, label: 'Max pain ' + kStrike(mp.strike), cls: 'opt-m-pain' })

  const callSmile = smile(rowsE, 'C').filter((p) => inBand(p.x, spot))
  const putSmile = smile(rowsE, 'P').filter((p) => inBand(p.x, spot))

  const gexRows = gexAll ? snap.rows.filter((r) => r.expiryMs > snap.fetchedAt) : rowsE
  const gex = gexByStrike(gexRows, spot, snap.fetchedAt).filter((g) => inBand(g.strike, spot))
  const gexNet = gex.reduce((a, g) => a + g.net, 0)
  const gexBars = gex.map((g) => ({
    x: g.strike,
    up: Math.max(0, g.net),
    down: Math.max(0, -g.net),
    label: `Strike ${usd(g.strike)} — net ${g.net >= 0 ? '+' : '−'}${usd(Math.abs(g.net))} per 1% move (calls ${usd(g.call)}, puts ${usd(g.put)})`,
  }))

  const dv = vol.data?.dvol ?? []
  const hv = vol.data?.hv ?? []
  const dvNow = dv.length ? dv[dv.length - 1].v : null
  const hvNow = hv.length ? hv[hv.length - 1].v : null
  const dv7 = dv.length ? dv[0].v : null

  const sk = info?.skew ?? null

  return (
    <div className="opt-wrap">
      <div className="card opt-bar">
        <div className="opt-seg" role="group" aria-label="Underlying">
          {(['BTC', 'ETH'] as const).map((c) => (
            <button key={c} type="button" className={'pro-tab' + (c === cur ? ' active' : '')} aria-pressed={c === cur} onClick={() => { setCur(c); setPick('') }}>
              {c}
            </button>
          ))}
        </div>
        <label className="opt-pick">
          Expiry
          <select value={exp?.code ?? ''} onChange={(e) => setPick(e.target.value)}>
            {expiries.map((e) => (
              <option key={e.code} value={e.code}>
                {e.code} ({dte(e.expiryMs, snap.fetchedAt).toFixed(1)}d)
              </option>
            ))}
          </select>
        </label>
        <span className="opt-spot">
          {cur} index <b>{usd(spot)}</b>
        </span>
        <span className="opt-dim">Deribit · updated {ago(book.updatedAt, clock)}</span>
        <Status label="option book" err={book.error} at={book.updatedAt} now={clock} />
        <Status label="DVOL / realised vol" err={vol.error} at={vol.updatedAt} now={clock} />
      </div>

      <div className="opt-stats">
        <div className="card opt-stat">
          <div className="opt-k">Max pain · {exp?.code}</div>
          <div className="opt-v">{mp ? usd(mp.strike) : '—'}</div>
          <div className={'opt-s ' + (mpDist == null ? '' : mpDist >= 0 ? 'pro-up' : 'pro-down')}>
            {mpDist == null ? 'no open interest' : `${mpDist >= 0 ? '+' : ''}${mpDist.toFixed(2)}% vs spot`}
          </div>
        </div>
        <div className="card opt-stat">
          <div className="opt-k">Put/Call OI · all expiries</div>
          <div className="opt-v">{ratio(total?.oiRatio ?? null)}</div>
          <div className="opt-s">
            24h volume P/C {ratio(total?.volRatio ?? null)} · OI {coin(total?.putOi ?? 0)} / {coin(total?.callOi ?? 0)} {cur}
          </div>
        </div>
        <div className="card opt-stat">
          <div className="opt-k">ATM IV · {exp?.code}</div>
          <div className="opt-v">{pct(info?.atm ?? null)}</div>
          <div className="opt-s">
            25Δ skew ≈ {sk ? `${sk.skew >= 0 ? '+' : ''}${sk.skew.toFixed(1)} vol pts` : '—'} (approx.)
          </div>
        </div>
        <div className="card opt-stat">
          <div className="opt-k">DVOL (30d implied)</div>
          <div className="opt-v">{dvNow == null ? (vol.error ? '—' : '…') : dvNow.toFixed(1)}</div>
          <div className="opt-s">
            7d ago {dv7 == null ? '—' : dv7.toFixed(1)} · realised {hvNow == null ? '—' : hvNow.toFixed(1) + '%'}
          </div>
        </div>
      </div>

      <div className="pro-grid">
        <div className="card opt-card">
          <h3 className="opt-h">Open interest by strike · {exp?.code}</h3>
          <div className="opt-legend">
            <span className="opt-sw opt-call" /> Calls (up) <span className="opt-sw opt-put" /> Puts (down) <span className="opt-sw opt-m-spot-sw" /> Spot{' '}
            <span className="opt-sw opt-m-pain-sw" /> Max pain
          </div>
          <SignedBars bars={oiBars} markers={markers} upCls="opt-call" downCls="opt-put" ariaLabel="Open interest by strike" />
          <div className="pro-note">
            Source: Deribit get_book_summary_by_currency. OI in {cur} contracts (1 contract = 1 {cur}); strikes {BAND[0] * 100}%–{BAND[1] * 100}% of spot shown.
            Max pain = settlement strike with the lowest total payout to option holders.
          </div>
        </div>

        <div className="card opt-card">
          <h3 className="opt-h">IV smile · {exp?.code}</h3>
          <div className="opt-legend">
            <span className="opt-sw opt-call" /> Call mark IV <span className="opt-sw opt-put" /> Put mark IV <span className="opt-sw opt-m-spot-sw" /> Forward
          </div>
          <Lines
            series={[
              { name: 'Call IV', cls: 'opt-l-call', pts: callSmile },
              { name: 'Put IV', cls: 'opt-l-put', pts: putSmile },
            ]}
            markers={[{ x: fwd, label: 'Fwd ' + kStrike(fwd), cls: 'opt-m-spot' }]}
            xFmt={kStrike}
            yFmt={(v) => v.toFixed(0) + '%'}
            ariaLabel="Implied volatility smile"
          />
          <div className="pro-note">
            Source: Deribit mark_iv (annualised %) by strike, USD.
            {sk &&
              ` Skew ≈ put IV ${sk.putIv.toFixed(1)}% at ${kStrike(sk.putStrike)} minus call IV ${sk.callIv.toFixed(1)}% at ${kStrike(sk.callStrike)}; strikes picked as ~25-delta using ATM IV, so the figure is approximate.`}
          </div>
        </div>

        <div className="card opt-card">
          <h3 className="opt-h">ATM IV term structure</h3>
          <Lines
            series={[{ name: 'ATM IV', cls: 'opt-l-atm', pts: term.filter((t) => t.atm != null).map((t) => ({ x: t.days, y: t.atm as number })) }]}
            xFmt={(d) => d.toFixed(0) + 'd'}
            yFmt={(v) => v.toFixed(0) + '%'}
            dots
            ariaLabel="ATM implied volatility by days to expiry"
          />
          <div className="pro-note">ATM IV = call and put mark IV interpolated at each expiry's forward (Deribit underlying_price). x = days to expiry.</div>
        </div>

        <div className="card opt-card">
          <h3 className="opt-h">DVOL vs realised vol · 7 days</h3>
          <div className="opt-legend">
            <span className="opt-sw opt-dvol" /> DVOL (implied) <span className="opt-sw opt-hv" /> Realised
          </div>
          {vol.data ? (
            <Lines
              series={[
                { name: 'DVOL', cls: 'opt-l-dvol', pts: dv.map((p) => ({ x: p.t, y: p.v })) },
                { name: 'Realised vol', cls: 'opt-l-hv', pts: hv.map((p) => ({ x: p.t, y: p.v })) },
              ]}
              xFmt={(t) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
              yFmt={(v) => v.toFixed(0) + '%'}
              ariaLabel="DVOL and realised volatility, last 7 days"
            />
          ) : (
            <div className="pro-note">{vol.error ? "Couldn't load DVOL — retrying" : 'Loading DVOL…'}</div>
          )}
          <div className="pro-note">Source: Deribit get_volatility_index_data (hourly close) and get_historical_volatility (realised), both annualised %.</div>
        </div>

        <div className="card opt-card">
          <h3 className="opt-h">
            Gamma exposure by strike <span className="opt-dim">(estimate)</span>
          </h3>
          <div className="opt-seg opt-gex-scope" role="group" aria-label="GEX scope">
            <button type="button" className={'pro-tab' + (!gexAll ? ' active' : '')} aria-pressed={!gexAll} onClick={() => setGexAll(false)}>
              {exp?.code}
            </button>
            <button type="button" className={'pro-tab' + (gexAll ? ' active' : '')} aria-pressed={gexAll} onClick={() => setGexAll(true)}>
              All expiries
            </button>
            <span className={'opt-s ' + (gexNet >= 0 ? 'pro-up' : 'pro-down')}>
              Net {gexNet >= 0 ? '+' : '−'}
              {usd(Math.abs(gexNet))} / 1%
            </span>
          </div>
          <SignedBars bars={gexBars} markers={markers.slice(0, 1)} upCls="opt-gpos" downCls="opt-gneg" ariaLabel="Gamma exposure by strike" />
          <div className="pro-note">
            Estimate, uses the common convention that dealers are long calls / short puts. Black-Scholes gamma (r = 0) from Deribit mark IV × OI × spot² × 1%, in USD per 1% move. Up =
            positive dealer gamma, down = negative. Real dealer positions are not public.
          </div>
        </div>
      </div>

      <div className="card opt-card">
        <h3 className="opt-h">By expiry</h3>
        <div className="table-scroll">
          <table className="pro-table">
            <thead>
              <tr>
                <th scope="col">Expiry</th>
                <th scope="col">Days</th>
                <th scope="col">ATM IV</th>
                <th scope="col">25Δ skew ≈</th>
                <th scope="col">P/C OI</th>
                <th scope="col">P/C vol 24h</th>
                <th scope="col">OI ({cur})</th>
                <th scope="col">Max pain</th>
                <th scope="col">vs spot</th>
              </tr>
            </thead>
            <tbody>
              {term.map((t) => {
                const d = t.mp ? ((t.mp.strike - spot) / spot) * 100 : null
                return (
                  <tr key={t.code} className={t.code === exp?.code ? 'opt-sel' : undefined} onClick={() => setPick(t.code)}>
                    <td>{t.code}</td>
                    <td>{t.days.toFixed(1)}</td>
                    <td>{pct(t.atm)}</td>
                    <td className={t.skew == null ? '' : t.skew.skew >= 0 ? 'pro-down' : 'pro-up'}>
                      {t.skew == null ? '—' : (t.skew.skew >= 0 ? '+' : '') + t.skew.skew.toFixed(1)}
                    </td>
                    <td>{ratio(t.pc.oiRatio)}</td>
                    <td>{ratio(t.pc.volRatio)}</td>
                    <td>{coin(t.pc.callOi + t.pc.putOi)}</td>
                    <td>{t.mp ? usd(t.mp.strike) : '—'}</td>
                    <td className={d == null ? '' : d >= 0 ? 'pro-up' : 'pro-down'}>{d == null ? '—' : (d >= 0 ? '+' : '') + d.toFixed(1) + '%'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <div className="pro-note">
          Source: Deribit. Ratios = put ÷ call (OI in contracts, volume = 24h contracts). Skew in vol points, put minus call, approximate; positive = puts richer. Tap a
          row to select that expiry.
        </div>
      </div>
    </div>
  )
}
