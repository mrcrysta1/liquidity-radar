// Pro Desk section: Macro. Market-context cards — global market, Coinbase
// premium, DEX volume, stablecoin supply, BTC cycle heuristics, public-company
// treasuries and sector rotation. Each card polls its own free source on its
// own clock and shows loading / error / stale states independently.
import type { ReactNode } from 'react'
import {
  EVERY,
  loadBtcCloses,
  loadDex,
  loadGlobal,
  loadPremium,
  loadSectors,
  loadStables,
  loadTreasuries,
} from '../../../features/pro/macro/macroData'
import {
  WEEK200_DAYS,
  mayerMultiple,
  mayerZone,
  piCycle,
  piZone,
  premiumRead,
  week200Multiple,
  week200Zone,
} from '../../../features/pro/macro/macroMath'
import { usePoll } from '../../../features/pro/macro/usePoll'
import { cfmt, fmt, pfmt } from '../../../utils/format'
import type { Tone } from '../../../features/pro/macro/macroMath'
import { LineChart, MacroCard, Pct } from './parts'
import './macro.css'

const toneCls = (t: Tone): string =>
  t === 'up' ? 'pro-up' : t === 'down' ? 'pro-down' : t === 'warn' ? 'mc-warn' : 'mc-flat'

function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="mc-stat">
      <div className="mc-stat-l">{label}</div>
      <div className="mc-stat-v">{value}</div>
      {sub != null && <div className="mc-stat-s">{sub}</div>}
    </div>
  )
}

function GlobalCard() {
  const poll = usePoll(loadGlobal, EVERY.global)
  return (
    <MacroCard
      title="Global market"
      what="global market data"
      poll={poll}
      source="CoinGecko /global · USD · every 5 min"
    >
      {(g) => (
        <div className="mc-stats">
          <Stat
            label="Total market cap"
            value={cfmt(g.mcap)}
            sub={
              <>
                <Pct v={g.chg24} /> 24h
              </>
            }
          />
          <Stat
            label="BTC dominance"
            value={g.btcDom == null ? '—' : fmt(g.btcDom, 1) + '%'}
            sub="share of total cap"
          />
          <Stat
            label="ETH dominance"
            value={g.ethDom == null ? '—' : fmt(g.ethDom, 1) + '%'}
            sub="share of total cap"
          />
        </div>
      )}
    </MacroCard>
  )
}

function PremiumCard() {
  const poll = usePoll(loadPremium, EVERY.premium)
  return (
    <MacroCard
      title="Coinbase premium"
      what="Coinbase / Binance prices"
      poll={poll}
      source="Coinbase BTC-USD vs Binance BTCUSDT spot · every 30 s · history kept in memory only"
    >
      {(hist) => {
        const last = hist[hist.length - 1]
        const read = premiumRead(last.pct)
        return (
          <>
            <div className="mc-stats">
              <Stat
                label="Premium"
                value={<Pct v={last.pct} d={3} />}
                sub={<span className={toneCls(read.tone)}>{read.label}</span>}
              />
              <Stat label="Coinbase" value={'$' + pfmt(last.cb)} sub="BTC-USD" />
              <Stat label="Binance" value={pfmt(last.bn)} sub="BTCUSDT (USDT)" />
            </div>
            <LineChart
              vals={hist.map((h) => h.pct)}
              label="Coinbase premium history, percent"
              format={(v) => fmt(v, 3) + '%'}
              height={60}
              zero
            />
            <p className="pro-note">
              Premium = (Coinbase − Binance) ÷ Binance. Positive often means US spot buying; USD vs
              USDT, so a USDT de-peg moves it too. {hist.length} sample
              {hist.length === 1 ? '' : 's'} since this page opened.
            </p>
          </>
        )
      }}
    </MacroCard>
  )
}

function DexCard() {
  const poll = usePoll(loadDex, EVERY.dex)
  return (
    <MacroCard
      title="DEX volume"
      what="DEX volume"
      poll={poll}
      source="DefiLlama DEX overview · USD, all tracked DEXs · every 10 min"
    >
      {(d) => (
        <div className="mc-stats">
          <Stat
            label="24h volume"
            value={cfmt(d.total24h)}
            sub={
              <>
                <Pct v={d.chg1d} /> vs prior 24h
              </>
            }
          />
          <Stat
            label="7d volume"
            value={d.total7d == null ? '—' : cfmt(d.total7d)}
            sub={
              <>
                <Pct v={d.chg7d} /> vs prior 7d
              </>
            }
          />
        </div>
      )}
    </MacroCard>
  )
}

function StablesCard() {
  const poll = usePoll(loadStables, EVERY.stables)
  return (
    <MacroCard
      wide
      title="Stablecoin supply — dry powder"
      what="stablecoin supply"
      poll={poll}
      source="DefiLlama stablecoins · USD · every 10 min. Table: USD-pegged coins only; chart: all pegs"
    >
      {({ top, supply }) => (
        <div className="mc-split">
          <div>
            <div className="mc-stats">
              <Stat label="Total supply" value={cfmt(supply.now)} sub="all stablecoins" />
              <Stat
                label="30d change"
                value={supply.chg30 ? <Pct v={supply.chg30.pct} /> : '—'}
                sub={
                  supply.chg30
                    ? (supply.chg30.delta >= 0 ? '+' : '−') + cfmt(Math.abs(supply.chg30.delta))
                    : 'not enough history'
                }
              />
            </div>
            <LineChart
              vals={supply.series.map((p) => p.v)}
              label="Total stablecoin supply, last 180 days, USD"
              format={cfmt}
            />
            <p className="pro-note">
              Last 180 days. Rising supply = more sidelined cash that can enter crypto.
            </p>
          </div>
          <div className="table-scroll">
            <table className="pro-table">
              <thead>
                <tr>
                  <th scope="col">Coin</th>
                  <th scope="col">Circulating</th>
                  <th scope="col">1d</th>
                  <th scope="col">7d</th>
                  <th scope="col">30d</th>
                </tr>
              </thead>
              <tbody>
                {top.map((s) => (
                  <tr key={s.symbol + s.name}>
                    <td title={s.name}>{s.symbol}</td>
                    <td>{cfmt(s.circ)}</td>
                    <td>
                      <Pct v={s.d1} />
                    </td>
                    <td>
                      <Pct v={s.d7} />
                    </td>
                    <td>
                      <Pct v={s.d30} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </MacroCard>
  )
}

function CycleCard() {
  const poll = usePoll(loadBtcCloses, EVERY.cycle)
  return (
    <MacroCard
      title="BTC cycle heuristics"
      what="BTC daily candles"
      poll={poll}
      source="Binance BTCUSDT daily closes (~2000 days) · USDT · every 15 min"
    >
      {(closes) => {
        const price = closes[closes.length - 1]
        const pi = piCycle(closes)
        const may = mayerMultiple(closes)
        const wk = week200Multiple(closes)
        const piZ = pi && piZone(pi.distPct)
        const mayZ = may && mayerZone(may.multiple)
        const wkZ = wk && week200Zone(wk.multiple)
        return (
          <>
            <div className="mc-cycle">
              <div className="mc-cy-row">
                <div className="mc-cy-name">Pi Cycle Top</div>
                {pi && piZ ? (
                  <>
                    <div className="mc-cy-val">
                      <Pct v={pi.distPct} /> to cross
                    </div>
                    <div className="mc-cy-sub">
                      111DMA {pfmt(pi.ma111)} · 2×350DMA {pfmt(pi.ma350x2)}
                    </div>
                    <div className={'mc-cy-zone ' + toneCls(piZ.tone)}>{piZ.label}</div>
                  </>
                ) : (
                  <div className="mc-cy-sub">Needs 350 daily closes</div>
                )}
              </div>
              <div className="mc-cy-row">
                <div className="mc-cy-name">200-week MA</div>
                {wk && wkZ ? (
                  <>
                    <div className="mc-cy-val">{fmt(wk.multiple, 2)}× price multiple</div>
                    <div className="mc-cy-sub">
                      200WMA {pfmt(wk.ma)} ({WEEK200_DAYS}-day SMA)
                    </div>
                    <div className={'mc-cy-zone ' + toneCls(wkZ.tone)}>{wkZ.label}</div>
                  </>
                ) : (
                  <div className="mc-cy-sub">
                    Needs {WEEK200_DAYS} daily closes (have {closes.length})
                  </div>
                )}
              </div>
              <div className="mc-cy-row">
                <div className="mc-cy-name">Mayer Multiple</div>
                {may && mayZ ? (
                  <>
                    <div className="mc-cy-val">{fmt(may.multiple, 2)}×</div>
                    <div className="mc-cy-sub">price ÷ 200DMA {pfmt(may.ma)}</div>
                    <div className={'mc-cy-zone ' + toneCls(mayZ.tone)}>{mayZ.label}</div>
                  </>
                ) : (
                  <div className="mc-cy-sub">Needs 200 daily closes</div>
                )}
              </div>
            </div>
            <p className="pro-note">
              BTC {pfmt(price)} USDT (today's candle so far). Cycle heuristics from past cycles —
              context, not trade signals. Zone thresholds are rules of thumb.
            </p>
          </>
        )
      }}
    </MacroCard>
  )
}

function TreasuriesCard() {
  const poll = usePoll(loadTreasuries, EVERY.treasuries)
  return (
    <MacroCard
      title="Public company BTC treasuries"
      what="treasury holdings"
      poll={poll}
      source="CoinGecko public_treasury · BTC and USD · cached 30 min (free-tier limit)"
    >
      {(t) => (
        <>
          <div className="mc-stats">
            <Stat
              label="Total held"
              value={fmt(t.totalBtc, 0) + ' BTC'}
              sub={t.totalUsd == null ? undefined : cfmt(t.totalUsd)}
            />
            <Stat label="% of supply" value={fmt(t.pctSupply, 2) + '%'} sub="of 21M max" />
          </div>
          <div className="table-scroll">
            <table className="pro-table">
              <thead>
                <tr>
                  <th scope="col">Company</th>
                  <th scope="col">BTC</th>
                  <th scope="col">Value</th>
                  <th scope="col">% 21M</th>
                </tr>
              </thead>
              <tbody>
                {t.rows.map((c) => (
                  <tr key={c.name + c.symbol}>
                    <td className="mc-name" title={c.name + (c.country ? ' · ' + c.country : '')}>
                      {c.name} <span className="mc-dim">{c.symbol}</span>
                    </td>
                    <td>{fmt(c.btc, 0)}</td>
                    <td>{c.usd == null ? '—' : cfmt(c.usd)}</td>
                    <td>{fmt(c.pct, 3)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </MacroCard>
  )
}

function SectorsCard() {
  const poll = usePoll(loadSectors, EVERY.sectors)
  return (
    <MacroCard
      title="Top sectors — 24h"
      what="sector data"
      poll={poll}
      source="CoinGecko coins/categories · market-cap change, USD · categories ≥ $100M only · every 10 min"
    >
      {(rows) => (
        <div className="table-scroll">
          <table className="pro-table">
            <thead>
              <tr>
                <th scope="col">Sector</th>
                <th scope="col">24h</th>
                <th scope="col">Mkt cap</th>
                <th scope="col">Volume</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.name}>
                  <td className="mc-name" title={s.name}>
                    {s.name}
                  </td>
                  <td>
                    <Pct v={s.chg24} />
                  </td>
                  <td>{cfmt(s.mcap)}</td>
                  <td>{s.vol == null ? '—' : cfmt(s.vol)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </MacroCard>
  )
}

export function MacroPanel() {
  return (
    <div className="pro-grid mc-grid">
      <GlobalCard />
      <PremiumCard />
      <DexCard />
      <StablesCard />
      <CycleCard />
      <TreasuriesCard />
      <SectorsCard />
    </div>
  )
}
