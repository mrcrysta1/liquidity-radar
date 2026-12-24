// Pro Desk section: Briefing. One plain-language read of a coin from every
// Pro Desk source: a transparent positioning (crowding) score, an RSI
// momentum read, the key levels around price and a copyable paragraph.
// Data is gathered in features/pro/briefing/api.ts from the other sections'
// fetchers; all scoring, level and sentence rules are pure and unit-tested.
import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { fetchBriefing } from '../../../features/pro/briefing/api'
import { buildKeyLevels } from '../../../features/pro/briefing/levels'
import type { KeyLevel } from '../../../features/pro/briefing/levels'
import { momentumSummary } from '../../../features/pro/briefing/momentum'
import { positioningScore } from '../../../features/pro/briefing/score'
import { briefingClipboard, briefingText } from '../../../features/pro/briefing/template'
import type { Briefing } from '../../../features/pro/briefing/types'
import { fmtUsd } from '../../../features/pro/derivatives/derivMath'
import { contractNote, normalizeCoin, venueSymbols } from '../../../features/pro/derivatives/symbols'
import { useRouteCoin } from '../../../features/pro/shared/proRoute'
import { usePoll } from '../../../features/pro/derivatives/usePoll'
import type { PollState } from '../../../features/pro/derivatives/usePoll'
import { rsiZone } from '../../../features/pro/heatmaps/rsiMath'
import { fmtPx } from '../../../features/pro/liqmap/mapMath'
import './briefing.css'

const PRESETS = ['BTC', 'ETH', 'SOL']
/** Funding and OI update hourly, the option book slowly: 2 minutes keeps every source fresh enough. */
const EVERY_MS = 120_000

const SOURCE_LABEL: Record<string, string> = {
  k1h: 'Binance 1h klines',
  funding: 'funding',
  oi: 'open interest',
  sentiment: 'long/short',
  basis: 'basis',
  liq: 'liquidation map',
  rsi4h: 'RSI 4h',
  rsi1d: 'RSI 1d',
  options: 'Deribit options',
  premium: 'Coinbase premium',
  fg: 'Fear & Greed',
}

const hhmm = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const signed = (v: number, dp = 2) => (v > 0 ? '+' : '') + v.toFixed(dp) + '%'
const signCls = (v: number) => (v > 0 ? 'brf-up' : v < 0 ? 'brf-down' : '')

function Status<T>({ st, what }: { st: PollState<T>; what: string }) {
  if (st.loading) return <span className="brf-status">Loading {what}…</span>
  if (st.error && st.data == null) return <span className="brf-status brf-err">Couldn't load {what} — retrying</span>
  if (st.error) return <span className="brf-status brf-stale">Stale — last update failed, showing {hhmm(st.at)} data</span>
  return <span className="brf-status">Updated {hhmm(st.at)}</span>
}

function Card({ title, src, children }: { title: ReactNode; src: string; children: ReactNode }) {
  return (
    <section className="card brf-card">
      <header className="brf-head">
        <h3>{title}</h3>
        <span className="brf-src">{src}</span>
      </header>
      {children}
    </section>
  )
}

/** Copies text; falls back to a hidden textarea where the async clipboard is blocked (http, old WebViews). */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    /* fall through */
  }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}

function CopyButton({ text }: { text: string }) {
  const [state, setState] = useState<'idle' | 'done' | 'fail'>('idle')
  return (
    <button
      type="button"
      className={'brf-copy' + (state === 'done' ? ' done' : '')}
      onClick={async () => {
        setState((await copyText(text)) ? 'done' : 'fail')
        setTimeout(() => setState('idle'), 1500)
      }}
    >
      {state === 'done' ? 'Copied' : state === 'fail' ? "Couldn't copy" : 'Copy briefing'}
    </button>
  )
}

// ---------------------------------------------------------------------------

function ScoreCard({ b }: { b: Briefing }) {
  const s = positioningScore(b)
  const pos = s.score == null ? 50 : (s.score + 100) / 2
  return (
    <Card title="Positioning score" src="crowding gauge · not a buy/sell signal">
      <div className="brf-score">
        <span className="brf-score-n">{s.score == null ? '—' : (s.score > 0 ? '+' : '') + s.score}</span>
        <span className={'brf-score-l ' + s.label.tone}>{s.label.text}</span>
        {s.score != null && s.coverage < 1 && <span className="brf-dim brf-status">from {Math.round(s.coverage * 100)}% of inputs</span>}
      </div>
      <div className="brf-gauge" role="img" aria-label={`Positioning score ${s.score ?? 'unavailable'} on a scale from minus 100 to plus 100`}>
        {s.score != null && <i style={{ left: pos + '%' }} />}
      </div>
      <div className="brf-gauge-lbl">
        <span>−100 crowded short · squeeze-up risk</span>
        <span>+100 crowded long · flush risk</span>
      </div>
      <div className="table-scroll">
        <table className="pro-table brf-comp">
          <thead>
            <tr>
              <th scope="col">Component</th>
              <th scope="col">Value</th>
              <th scope="col">Sub-score</th>
              <th scope="col">Weight</th>
            </tr>
          </thead>
          <tbody>
            {s.components.map((c) => (
              <tr key={c.id} className={c.sub == null ? 'brf-dim' : ''}>
                <td>
                  {c.name}
                  <small>{c.note}</small>
                </td>
                <td>{c.value}</td>
                <td>
                  <span className={'brf-sub ' + (c.sub == null ? 'brf-dim' : c.sub > 0 ? 'brf-down' : c.sub < 0 ? 'brf-up' : '')}>
                    {c.sub == null ? 'n/a' : (c.sub > 0 ? '+' : '') + c.sub}
                  </span>
                </td>
                <td>{(c.weight * 100).toFixed(0)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="pro-note">
        Score = Σ(sub-score × weight) ÷ Σ(weights with data), each sub-score a clamped linear map of its value. Weights: funding 22%, OI 18%,
        accounts 14%, top traders 10%, taker 10%, basis 8%, liquidations 10%, put/call 4%, Fear &amp; Greed 4%. Positive = the crowd is long
        (a drop would liquidate more), negative = the crowd is short (a rise would squeeze). Missing inputs drop out and the weights renormalise.
        It describes positioning, not where price goes next.
      </p>
    </Card>
  )
}

function MomentumCard({ b }: { b: Briefing }) {
  const m = momentumSummary(b.rsi)
  return (
    <Card title="Momentum" src="Binance futures klines · Wilder RSI(14) · incl. forming bar">
      <div className="brf-mom">
        <span className={'brf-mom-l ' + (m.tone === 'up' ? 'brf-up' : m.tone === 'down' ? 'brf-down' : 'brf-dim')}>{m.label}</span>
        {b.rsi.map((r) => (
          <span key={r.tf} className={'brf-chip ' + rsiZone(r.rsi)} title={`RSI(14) ${r.tf}`}>
            {r.tf} {r.rsi.toFixed(1)}
          </span>
        ))}
      </div>
      <p className="brf-text">{m.text}</p>
      {b.breadth.length > 0 ? (
        <div className="table-scroll">
          <table className="pro-table">
            <thead>
              <tr>
                <th scope="col">Breadth</th>
                <th scope="col">Overbought</th>
                <th scope="col">Oversold</th>
                <th scope="col">Coins</th>
              </tr>
            </thead>
            <tbody>
              {b.breadth.map((x) => (
                <tr key={x.tf}>
                  <td>{x.tf}</td>
                  <td className="brf-down">{x.obPct.toFixed(0)}%</td>
                  <td className="brf-up">{x.osPct.toFixed(0)}%</td>
                  <td>{x.total}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="pro-note">Market breadth (share of the top-40 perps overbought / oversold) appears once the Heatmaps section has scanned.</p>
      )}
    </Card>
  )
}

function LevelsCard({ b, levels }: { b: Briefing; levels: KeyLevel[] }) {
  const above = levels.filter((l) => l.price >= b.price)
  const below = levels.filter((l) => l.price < b.price)
  const row = (l: KeyLevel, i: number) => (
    <tr key={l.kind + i}>
      <td>
        <i className={'brf-k ' + l.kind} aria-hidden="true" />
        {l.label}
      </td>
      <td>{fmtPx(l.price)}</td>
      <td className={signCls(l.distPct)}>{signed(l.distPct)}</td>
      <td className="brf-dim">{l.size == null ? '' : l.kind === 'strike' ? l.size.toFixed(0) + ' ' + b.coin : fmtUsd(l.size)}</td>
    </tr>
  )
  return (
    <Card title="Key levels" src="liq map (est.) · Deribit OI · 1h swings · USD">
      {levels.length === 0 ? (
        <p className="brf-status">No levels available this round.</p>
      ) : (
        <div className="table-scroll">
          <table className="pro-table brf-lv">
            <thead>
              <tr>
                <th scope="col">Level</th>
                <th scope="col">Price</th>
                <th scope="col">Distance</th>
                <th scope="col">Size</th>
              </tr>
            </thead>
            <tbody>
              {above.map(row)}
              <tr className="brf-now">
                <td>Price now</td>
                <td>{fmtPx(b.price)}</td>
                <td>0.00%</td>
                <td />
              </tr>
              {below.map(row)}
            </tbody>
          </table>
        </div>
      )}
      <p className="pro-note">
        Liquidation clusters are the two biggest estimated buckets per side within ±{b.liq?.rangePct ?? 10}% (see the Liquidation Map's method);
        strikes are the nearest weekly expiry's three heaviest by open interest (BTC/ETH); swings are the latest confirmed 1h pivots (5 bars each side).
      </p>
    </Card>
  )
}

function TextCard({ b, text }: { b: Briefing; text: string }) {
  return (
    <Card title="Briefing" src={`generated from template rules · ${new Date(b.at).toLocaleString()}`}>
      <p className="brf-para">{text}</p>
      <span className="brf-dim brf-status">Written by fixed rules from the numbers below; nothing here is advice.</span>
    </Card>
  )
}

// ---------------------------------------------------------------------------

function BriefingBody({ coin }: { coin: string }) {
  const st = usePoll(() => fetchBriefing(coin), EVERY_MS, coin)
  const b = st.data
  const derived = useMemo(() => {
    if (!b) return null
    const score = positioningScore(b)
    const levels = buildKeyLevels({ price: b.price, liq: b.liq, maxPain: b.options?.maxPain, strikes: b.options?.topStrikes, swing: b.swing })
    const text = briefingText(b, score)
    return { score, levels, text, clip: briefingClipboard(b, score, levels) }
  }, [b])

  return (
    <>
      <div className="card brf-card">
        <div className="brf-top">
          {b && (
            <span className="brf-price">
              {b.coin} ${fmtPx(b.price)}
              <small>Binance futures 1h close</small>
            </span>
          )}
          <Status st={st} what={`the ${coin} briefing`} />
          {b && b.failed.length > 0 && (
            <span className="brf-failed" title="These sources did not answer this round; their parts are left out and retried.">
              Missing: {b.failed.map((f) => SOURCE_LABEL[f] ?? f).join(', ')}
            </span>
          )}
          {derived && <CopyButton text={derived.clip} />}
        </div>
      </div>
      {b && derived && (
        <>
          <TextCard b={b} text={derived.text} />
          <div className="brf-grid">
            <ScoreCard b={b} />
            <MomentumCard b={b} />
            <LevelsCard b={b} levels={derived.levels} />
            <Card title="Inputs" src="Binance · Bybit · Hyperliquid · Deribit · Coinbase · alternative.me">
              <div className="table-scroll">
                <table className="pro-table brf-in">
                  <tbody>
                    {b.funding &&
                      b.funding.venues.map((v) => (
                        <tr key={v.venue}>
                          <td>Funding {v.venue}</td>
                          <td className={signCls(v.rate8h)}>
                            {signed(v.rate8h, 4)} / 8h · {signed(v.apr, 1)} APR
                          </td>
                        </tr>
                      ))}
                    {b.oi && (
                      <tr>
                        <td>Open interest (Binance)</td>
                        <td>
                          {fmtUsd(b.oi.oiUsd)} · <span className={signCls(b.oi.pct24h)}>{signed(b.oi.pct24h, 1)}</span> 24h
                        </td>
                      </tr>
                    )}
                    {b.oi && (
                      <tr>
                        <td>OI regime</td>
                        <td className={b.oi.regime.tone === 'up' ? 'brf-up' : b.oi.regime.tone === 'down' ? 'brf-down' : ''}>{b.oi.regime.key.replace('-', ' ')}</td>
                      </tr>
                    )}
                    {b.sentiment?.globalRatio != null && (
                      <tr>
                        <td>Long/short accounts</td>
                        <td>{b.sentiment.globalRatio.toFixed(2)}</td>
                      </tr>
                    )}
                    {b.sentiment?.topPosRatio != null && (
                      <tr>
                        <td>Top trader positions</td>
                        <td>{b.sentiment.topPosRatio.toFixed(2)}</td>
                      </tr>
                    )}
                    {b.sentiment?.takerRatio != null && (
                      <tr>
                        <td>Taker buy/sell (1h)</td>
                        <td>{b.sentiment.takerRatio.toFixed(2)}</td>
                      </tr>
                    )}
                    {b.basis && (
                      <tr>
                        <td>Basis perp / quarterly ann.</td>
                        <td>
                          {b.basis.perpPct == null ? '—' : signed(b.basis.perpPct, 3)} / {b.basis.quarterAnnPct == null ? 'n/a' : signed(b.basis.quarterAnnPct, 2)}
                        </td>
                      </tr>
                    )}
                    {b.liq && (
                      <tr>
                        <td>Est. liquidations ±{b.liq.rangePct}%</td>
                        <td>
                          <span className="brf-down">{fmtUsd(b.liq.totalLong)} L</span> / <span className="brf-up">{fmtUsd(b.liq.totalShort)} S</span>
                        </td>
                      </tr>
                    )}
                    {b.options && (
                      <>
                        <tr>
                          <td>Options expiry</td>
                          <td>
                            {b.options.expiry} ({b.options.days.toFixed(1)}d) · spot ${fmtPx(b.options.spot)}
                          </td>
                        </tr>
                        <tr>
                          <td>Max pain · P/C OI</td>
                          <td>
                            {b.options.maxPain == null ? '—' : '$' + fmtPx(b.options.maxPain)} · {b.options.pcOi == null ? '—' : b.options.pcOi.toFixed(2)}
                          </td>
                        </tr>
                        <tr>
                          <td>ATM IV · DVOL · GEX near spot</td>
                          <td>
                            {b.options.atmIv == null ? '—' : b.options.atmIv.toFixed(1) + '%'} · {b.options.dvol == null ? '—' : b.options.dvol.toFixed(1)} ·{' '}
                            {b.options.gexNearSpot == null ? '—' : (b.options.gexNearSpot >= 0 ? '+' : '−') + fmtUsd(Math.abs(b.options.gexNearSpot)) + '/1%'}
                          </td>
                        </tr>
                      </>
                    )}
                    {b.premium != null && (
                      <tr>
                        <td>BTC Coinbase premium</td>
                        <td className={signCls(b.premium)}>{signed(b.premium, 3)}</td>
                      </tr>
                    )}
                    {b.fearGreed && (
                      <tr>
                        <td>Fear & Greed</td>
                        <td>
                          {b.fearGreed.value} {b.fearGreed.label}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <p className="pro-note">
                Funding: Hyperliquid predictedFundings (Binance · Bybit · Hyperliquid), % per 8h and simple APR. OI, long/short, taker, basis and
                klines: Binance USDⓈ-M futures. Liquidation levels: estimate from OI deltas (Liquidation Map method). Options: Deribit. Premium:
                Coinbase BTC-USD vs Binance BTCUSDT. GEX is an estimate; dealer positions are not public.
              </p>
            </Card>
          </div>
        </>
      )}
    </>
  )
}

export function BriefingPanel() {
  // From /pro/briefing?coin=… when given; picks go back to the address.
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
    <div className="brf">
      <div className="brf-picker">
        {PRESETS.map((c) => (
          <button key={c} type="button" className={'pro-tab' + (c === coin ? ' active' : '')} onClick={() => setCoin(c)}>
            {c}
          </button>
        ))}
        <form
          className="brf-form"
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Other coin, e.g. LINK" aria-label="Coin ticker" maxLength={16} />
          <button type="submit" className="pro-tab">Go</button>
        </form>
        {!PRESETS.includes(coin) && <span className="brf-cur">Showing {coin}</span>}
      </div>
      {note && <p className="pro-note">{note}</p>}
      <BriefingBody coin={coin} />
    </div>
  )
}
