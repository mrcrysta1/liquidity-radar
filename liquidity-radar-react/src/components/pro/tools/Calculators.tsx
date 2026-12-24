// Trader Tools calculators: position size, liquidation price, PnL / ROE and
// funding cost. Inputs stay as strings so a half-typed number never jumps;
// all the math lives in features/pro/tools/calc.
import { useState } from 'react'
import type { ReactNode } from 'react'
import { fundingCost, liqPrice, pnl, positionSize } from '../../../features/pro/tools/calc'
import type { Side } from '../../../features/pro/tools/calc'
import { livePrice, num, priceStr } from '../../../features/pro/tools/helpers'
import { fmt, pfmt } from '../../../utils/format'

// Binance USDT-M regular-tier defaults, in percent.
const MAKER = '0.02'
const TAKER = '0.05'

const usd = (n: number) => (n < 0 ? '-$' : '$') + fmt(Math.abs(n), 2)
const qtyFmt = (n: number) => fmt(n, n >= 100 ? 2 : n >= 1 ? 4 : 6)

/** The live price for the charted symbol, as a starting entry. */
const startEntry = () => {
  const lp = livePrice()
  return lp ? priceStr(lp.price) : ''
}

function Field({ label, value, onChange, unit, hint }: { label: string; value: string; onChange: (v: string) => void; unit?: string; hint?: string }) {
  return (
    <label className="tl-field" title={hint}>
      <span className="tl-lbl">{label}</span>
      <span className="tl-inwrap">
        <input className="tl-in" type="text" inputMode="decimal" autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} />
        {unit ? <span className="tl-unit">{unit}</span> : null}
      </span>
    </label>
  )
}

function SideToggle({ side, onChange }: { side: Side; onChange: (s: Side) => void }) {
  return (
    <div className="tl-seg" role="group" aria-label="Side">
      {(['long', 'short'] as const).map((s) => (
        <button key={s} type="button" className={'tl-segbtn' + (side === s ? ' on ' + (s === 'long' ? 'long' : 'short') : '')} aria-pressed={side === s} onClick={() => onChange(s)}>
          {s === 'long' ? 'Long' : 'Short'}
        </button>
      ))}
    </div>
  )
}

/** Fills an entry field from the charted symbol's last price, when there is one. */
function LiveBtn({ onPrice }: { onPrice: (p: string) => void }) {
  const lp = livePrice()
  return (
    <button type="button" className="tl-btn tl-live" disabled={!lp} title={lp ? 'Last Binance price for ' + lp.symbol : 'No live price yet'} onClick={() => {
        // Read again on click: the label may be a few seconds old.
        const now = livePrice()
        if (now) onPrice(priceStr(now.price))
      }}>
      {lp ? 'Live ' + lp.symbol.replace(/USDT$/, '') : 'Live —'}
    </button>
  )
}

function Out({ label, children, cls }: { label: string; children: ReactNode; cls?: string }) {
  return (
    <div className="tl-out">
      <span className="tl-lbl">{label}</span>
      <span className={'tl-val' + (cls ? ' ' + cls : '')}>{children}</span>
    </div>
  )
}

const tone = (n: number) => (n > 0 ? 'pro-up' : n < 0 ? 'pro-down' : '')

function Err({ msg }: { msg: string }) {
  return <p className="tl-err">{msg}</p>
}

// ---------------------------------------------------------------------------

function SizeCalc() {
  const [account, setAccount] = useState('1000')
  const [riskMode, setRiskMode] = useState<'pct' | 'usd'>('pct')
  const [risk, setRisk] = useState('1')
  const [entry, setEntry] = useState(startEntry)
  const [stop, setStop] = useState('')
  const [tps, setTps] = useState(['', '', ''])
  const [margin, setMargin] = useState('')
  const [entryType, setEntryType] = useState<'market' | 'limit'>('market')
  const [maker, setMaker] = useState(MAKER)
  const [taker, setTaker] = useState(TAKER)
  const mk = num(maker) / 100
  const tk = num(taker) / 100
  const r = positionSize({
    account: num(account),
    riskMode,
    riskValue: num(risk),
    entry: num(entry),
    stop: num(stop),
    tps: tps.map(num),
    entryFee: entryType === 'market' ? tk : mk,
    stopFee: tk,
    tpFee: mk,
    margin: num(margin),
  })
  return (
    <div className="card tl-card">
      <h3 className="tl-h">Position size</h3>
      <div className="tl-form">
        <Field label="Account" value={account} onChange={setAccount} unit="USDT" />
        <label className="tl-field">
          <span className="tl-lbl">Risk</span>
          <span className="tl-inwrap">
            <input className="tl-in" type="text" inputMode="decimal" value={risk} onChange={(e) => setRisk(e.target.value)} />
            <select className="tl-sel" value={riskMode} onChange={(e) => setRiskMode(e.target.value as 'pct' | 'usd')} aria-label="Risk unit">
              <option value="pct">% of account</option>
              <option value="usd">USDT fixed</option>
            </select>
          </span>
        </label>
        <div className="tl-field">
          <span className="tl-lbl">Entry</span>
          <span className="tl-inwrap">
            <input className="tl-in" type="text" inputMode="decimal" value={entry} onChange={(e) => setEntry(e.target.value)} aria-label="Entry price" />
            <LiveBtn onPrice={setEntry} />
          </span>
        </div>
        <Field label="Stop" value={stop} onChange={setStop} unit="price" />
        {tps.map((v, i) => (
          <Field key={i} label={'TP' + (i + 1) + ' (optional)'} value={v} onChange={(s) => setTps((p) => p.map((x, j) => (j === i ? s : x)))} unit="price" />
        ))}
        <Field label="Margin to post (optional)" value={margin} onChange={setMargin} unit="USDT" hint="Blank uses the whole account" />
        <label className="tl-field">
          <span className="tl-lbl">Entry order</span>
          <select className="tl-sel tl-full" value={entryType} onChange={(e) => setEntryType(e.target.value as 'market' | 'limit')}>
            <option value="market">Market (taker fee)</option>
            <option value="limit">Limit (maker fee)</option>
          </select>
        </label>
        <Field label="Maker fee" value={maker} onChange={setMaker} unit="%" />
        <Field label="Taker fee" value={taker} onChange={setTaker} unit="%" />
      </div>
      {!r.ok ? (
        <Err msg={r.error} />
      ) : (
        <>
          <div className="tl-outs">
            <Out label="Side" cls={r.side === 'long' ? 'pro-up' : 'pro-down'}>{r.side === 'long' ? 'Long' : 'Short'}</Out>
            <Out label="Size (coin)">{qtyFmt(r.qty)}</Out>
            <Out label="Size (USDT)">{usd(r.notional)}</Out>
            <Out label="Leverage needed">{r.leverage <= 1 ? 'none (≤1x)' : fmt(r.leverage, 2) + 'x'}</Out>
            <Out label="$ risk at stop" cls="pro-down">{usd(r.risk)}</Out>
            <Out label="Stop distance">{fmt(r.stopDistPct, 2)}%</Out>
            <Out label="Fees if stopped">{usd(r.feesAtStop)}</Out>
            {r.blendedRr != null ? <Out label="R:R, equal split">{fmt(r.blendedRr, 2)}</Out> : null}
          </div>
          {r.tps.length ? (
            <div className="table-scroll">
              <table className="pro-table">
                <thead>
                  <tr>
                    <th scope="col">Target</th>
                    <th scope="col">Price</th>
                    <th scope="col">Reward (USDT)</th>
                    <th scope="col">R:R</th>
                  </tr>
                </thead>
                <tbody>
                  {r.tps.map((t, i) => (
                    <tr key={i}>
                      <td>TP{i + 1}</td>
                      <td>{pfmt(t.price)}</td>
                      {t.valid ? (
                        <>
                          <td className={tone(t.reward)}>{usd(t.reward)}</td>
                          <td>{fmt(t.rr, 2)}</td>
                        </>
                      ) : (
                        <td colSpan={2} className="pro-down">
                          wrong side of entry
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </>
      )}
      <p className="pro-note">
        Size makes the stop cost exactly the risk, fees included (stop fills at taker, targets at maker). Each TP row assumes the whole position closes there. Leverage = size ÷ margin.
      </p>
    </div>
  )
}

function LiqCalc() {
  const [side, setSide] = useState<Side>('long')
  const [entry, setEntry] = useState(startEntry)
  const [lev, setLev] = useState('10')
  const [mmr, setMmr] = useState('0.4')
  const e = num(entry)
  const r = liqPrice(side, e, num(lev), num(mmr) / 100)
  return (
    <div className="card tl-card">
      <h3 className="tl-h">Liquidation price</h3>
      <SideToggle side={side} onChange={setSide} />
      <div className="tl-form">
        <div className="tl-field">
          <span className="tl-lbl">Entry</span>
          <span className="tl-inwrap">
            <input className="tl-in" type="text" inputMode="decimal" value={entry} onChange={(ev) => setEntry(ev.target.value)} aria-label="Entry price" />
            <LiveBtn onPrice={setEntry} />
          </span>
        </div>
        <Field label="Leverage" value={lev} onChange={setLev} unit="x" />
        <Field label="Maintenance margin rate" value={mmr} onChange={setMmr} unit="%" />
      </div>
      {!r.ok ? (
        <Err msg={r.error} />
      ) : (
        <div className="tl-outs">
          <Out label="Liquidation price" cls="pro-down">{r.price == null ? 'none — margin covers a fall to 0' : pfmt(r.price)}</Out>
          <Out label="Distance from entry">{r.distPct == null ? '—' : fmt(r.distPct, 2) + '%'}</Out>
        </div>
      )}
      <p className="pro-note">
        USDT-M isolated, approximation: long = entry×(1 − 1/lev + mmr), short = entry×(1 + 1/lev − mmr). The real rate depends on your position's notional tier (0.4% is Binance's first BTCUSDT tier); fees, funding and the tier's maintenance amount move the exchange's figure slightly.
      </p>
    </div>
  )
}

function PnlCalc() {
  const [side, setSide] = useState<Side>('long')
  const [entry, setEntry] = useState(startEntry)
  const [exit, setExit] = useState('')
  const [qty, setQty] = useState('')
  const [lev, setLev] = useState('10')
  const [entryFee, setEntryFee] = useState(TAKER)
  const [exitFee, setExitFee] = useState(TAKER)
  const r = pnl({ side, entry: num(entry), exit: num(exit), qty: num(qty), leverage: num(lev), entryFee: num(entryFee) / 100, exitFee: num(exitFee) / 100 })
  return (
    <div className="card tl-card">
      <h3 className="tl-h">PnL / ROE</h3>
      <SideToggle side={side} onChange={setSide} />
      <div className="tl-form">
        <div className="tl-field">
          <span className="tl-lbl">Entry</span>
          <span className="tl-inwrap">
            <input className="tl-in" type="text" inputMode="decimal" value={entry} onChange={(ev) => setEntry(ev.target.value)} aria-label="Entry price" />
            <LiveBtn onPrice={setEntry} />
          </span>
        </div>
        <Field label="Exit" value={exit} onChange={setExit} unit="price" />
        <Field label="Size" value={qty} onChange={setQty} unit="coin" />
        <Field label="Leverage" value={lev} onChange={setLev} unit="x" />
        <Field label="Entry fee" value={entryFee} onChange={setEntryFee} unit="%" />
        <Field label="Exit fee" value={exitFee} onChange={setExitFee} unit="%" />
      </div>
      {!r.ok ? (
        <Err msg={r.error} />
      ) : (
        <div className="tl-outs">
          <Out label="Net PnL (USDT)" cls={tone(r.net)}>{usd(r.net)}</Out>
          <Out label="ROE" cls={tone(r.roe)}>{fmt(r.roe, 2)}%</Out>
          <Out label="Gross PnL">{usd(r.gross)}</Out>
          <Out label="Fees">{usd(r.fees)}</Out>
          <Out label="Initial margin">{usd(r.margin)}</Out>
          <Out label="Break-even exit">{pfmt(r.breakEven)}</Out>
        </div>
      )}
      <p className="pro-note">ROE = net PnL ÷ initial margin (entry × size ÷ leverage). Break-even covers both fees; funding is not included.</p>
    </div>
  )
}

function FundingCalc() {
  const [side, setSide] = useState<Side>('long')
  const [notional, setNotional] = useState('10000')
  const [rate, setRate] = useState('0.01')
  const [hours, setHours] = useState('24')
  const [interval, setInterval_] = useState('8')
  const r = fundingCost(side, num(notional), num(rate), num(hours), num(interval))
  return (
    <div className="card tl-card">
      <h3 className="tl-h">Funding cost</h3>
      <SideToggle side={side} onChange={setSide} />
      <div className="tl-form">
        <Field label="Position notional" value={notional} onChange={setNotional} unit="USDT" />
        <Field label="Funding rate per interval" value={rate} onChange={setRate} unit="%" />
        <Field label="Hours held" value={hours} onChange={setHours} unit="h" />
        <Field label="Funding interval" value={interval} onChange={setInterval_} unit="h" />
      </div>
      {!r.ok ? (
        <Err msg={r.error} />
      ) : (
        <div className="tl-outs">
          <Out label={r.cost > 0 ? 'You pay' : r.cost < 0 ? 'You receive' : 'Funding'} cls={r.cost > 0 ? 'pro-down' : r.cost < 0 ? 'pro-up' : ''}>
            {usd(Math.abs(r.cost))}
          </Out>
          <Out label="Payments (avg)">{fmt(r.periods, 2)}</Out>
        </div>
      )}
      <p className="pro-note">Positive rate: longs pay shorts. Binance settles most perps every 8h at 00:00/08:00/16:00 UTC (some every 4h), so the real count depends on when you open and close; the rate also changes each interval.</p>
    </div>
  )
}

export function Calculators() {
  return (
    <div className="pro-grid">
      <SizeCalc />
      <LiqCalc />
      <PnlCalc />
      <FundingCalc />
    </div>
  )
}
