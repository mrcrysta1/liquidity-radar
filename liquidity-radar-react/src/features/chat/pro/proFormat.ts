// Writes Radar AI's Pro Desk answers from plain facts — pure, unit-tested.
//
// proLive.ts fills one of the fact shapes below from the Pro Desk fetchers;
// this file turns it into short labelled lines. The same lines serve twice:
// as the built-in analyst's answer (chat.ts escapes them into HTML) and as
// the LIVE PRO DESK DATA block sent to the model (llm.ts), so what the model
// is told and what the fallback says can never disagree. Every answer names
// its source and the fetch time, and the Pro Desk section that shows more.
import { fmtPct, fmtUsd } from '../../pro/derivatives/derivMath'
import { fmtPx } from '../../pro/liqmap/mapMath'

export type ProSectionId = 'briefing' | 'derivatives' | 'liqmap' | 'perps' | 'options' | 'whales' | 'heatmaps' | 'macro' | 'tools'

export type VenueFundingFact = { venue: string; rate8h: number; apr: number; intervalH: number }

export type FundingFacts = {
  kind: 'funding'
  coin: string
  venues: VenueFundingFact[]
  arb: { spreadApr: number; longVenue: string; shortVenue: string } | null
  extreme: boolean
  at: number
}

export type OiFacts = {
  kind: 'oi'
  coin: string
  /** USD per venue; a venue that failed or lacks the coin is NaN. */
  venues: { binance: number; bybit: number; hyperliquid: number }
  /** Over the Binance 1h history window, both null when it failed. */
  priceChgPct: number | null
  oiChgPct: number | null
  hours: number
  regime: string
  at: number
}

export type LiqFacts = {
  kind: 'liq'
  coin: string
  price: number
  rangePct: number
  totalLong: number
  totalShort: number
  above: { price: number; usd: number; distPct: number } | null
  below: { price: number; usd: number; distPct: number } | null
  split: 'taker' | 'accounts' | 'none'
  at: number
}

export type ExpiryFact = { code: string; days: number; maxPain: number; pcOi: number | null; atmIv: number | null; oi: number }

export type OptionsFacts = {
  kind: 'options'
  currency: 'BTC' | 'ETH'
  /** The coin the user asked about when it was not BTC/ETH (Deribit lists no options for it). */
  askedCoin: string | null
  spot: number
  expiries: ExpiryFact[]
  totalPcOi: number | null
  at: number
}

export type OverheatFacts = {
  kind: 'overheat'
  mayer: { multiple: number; label: string } | null
  pi: { distPct: number; label: string } | null
  week200: { multiple: number; label: string } | null
  premium: { pct: number; label: string } | null
  btcDom: number | null
  mcapChg24: number | null
  /** BTC predicted funding per 8h on Binance, %. */
  btcFunding8h: number | null
  at: number
}

export type RsiRow = { sym: string; rsi: number }

export type RsiFacts = {
  kind: 'rsi'
  tf: string
  scanned: number
  failed: number
  oversold: RsiRow[]
  overbought: RsiRow[]
  zone: 'os' | 'ob' | 'both'
  at: number
}

export type WhaleCoinFact = { coin: string; long: number; short: number; bias: number; whales: number }
export type WhaleNearLiq = { coin: string; side: 'long' | 'short'; notional: number; liq: number; distPct: number }

export type WhaleFacts = {
  kind: 'whales'
  coin: string | null
  wallets: number
  asked: number
  rows: WhaleCoinFact[]
  nearLiq: WhaleNearLiq[]
  at: number
}

export type BriefingFacts = {
  kind: 'briefing'
  coin: string
  funding: FundingFacts | null
  oi: OiFacts | null
  liq: LiqFacts | null
  options: OptionsFacts | null
  rsi4h: { rsi: number; divs: string[] } | null
  whales: WhaleCoinFact | 'none' | null
  /** Sources that failed, by name. */
  failed: string[]
  at: number
}

export type ProFacts = FundingFacts | OiFacts | LiqFacts | OptionsFacts | OverheatFacts | RsiFacts | WhaleFacts | BriefingFacts

export type ProAnswer = {
  title: string
  lines: string[]
  source: string
  section: ProSectionId
  at: number
}

/** "14:05 UTC" — deterministic (no locale), so tests can pin it. */
export const utcTime = (at: number): string => new Date(at).toISOString().slice(11, 16) + ' UTC'

const pct = (v: number | null | undefined, dp = 2): string => (v == null || !Number.isFinite(v) ? '—' : fmtPct(v, dp))
const num = (v: number | null | undefined, dp = 2): string => (v == null || !Number.isFinite(v) ? '—' : v.toFixed(dp))

/** 8h funding in %, four decimals as exchanges print it. */
export const funding8h = (v: number): string => fmtPct(v, 4)

const lean = (rate8h: number): string =>
  rate8h > 0 ? 'longs pay shorts (crowd leans long)' : rate8h < 0 ? 'shorts pay longs (crowd leans short)' : 'flat'

function fundingLines(f: FundingFacts): string[] {
  const out = f.venues.map((v) => `${v.venue}: ${funding8h(v.rate8h)} per 8h (${pct(v.apr, 1)} APR, paid every ${v.intervalH}h) — ${lean(v.rate8h)}`)
  if (f.arb && f.venues.length > 1) {
    out.push(`Cross-venue spread ${pct(f.arb.spreadApr, 1)} APR: long on ${f.arb.longVenue}, short on ${f.arb.shortVenue} (before fees; predicted rates move)`)
  }
  if (f.extreme) out.push('Flag: funding beyond ±0.05%/8h is extreme — a crowded side that squeezes easily')
  return out
}

function oiLines(o: OiFacts): string[] {
  const v = o.venues
  const parts = [
    Number.isFinite(v.binance) ? `Binance ${fmtUsd(v.binance)}` : null,
    Number.isFinite(v.bybit) ? `Bybit ${fmtUsd(v.bybit)}` : null,
    Number.isFinite(v.hyperliquid) ? `Hyperliquid ${fmtUsd(v.hyperliquid)}` : null,
  ].filter((x): x is string => x != null)
  const total = [v.binance, v.bybit, v.hyperliquid].filter(Number.isFinite).reduce((a, b) => a + b, 0)
  const out: string[] = []
  if (parts.length) out.push(`Open interest ${fmtUsd(total)} across ${parts.length} venue${parts.length > 1 ? 's' : ''}: ${parts.join(', ')}`)
  if (o.priceChgPct != null && o.oiChgPct != null) {
    out.push(`Binance last ${o.hours}h: price ${pct(o.priceChgPct)}, OI ${pct(o.oiChgPct)} — ${o.regime}`)
  } else out.push('Binance OI history unavailable right now')
  return out
}

function liqLines(l: LiqFacts): string[] {
  const out = [`Price ${fmtPx(l.price)}; estimated leveraged positions within ±${l.rangePct}%: longs ${fmtUsd(l.totalLong)} below, shorts ${fmtUsd(l.totalShort)} above`]
  if (l.below) out.push(`Biggest long cluster ~${fmtPx(l.below.price)} (${pct(l.below.distPct, 1)} away), ${fmtUsd(l.below.usd)} would be liquidated`)
  else out.push('No long cluster inside the range')
  if (l.above) out.push(`Biggest short cluster ~${fmtPx(l.above.price)} (${pct(l.above.distPct, 1)} away), ${fmtUsd(l.above.usd)} would be liquidated`)
  else out.push('No short cluster inside the range')
  out.push(
    `Method: Binance OI changes placed at each 15m candle, split long/short by ${l.split === 'taker' ? 'taker buy/sell volume' : l.split === 'accounts' ? 'the account long/short ratio' : 'a 50/50 split'}, spread over 10x/25x/50x/100x — an estimate, not exchange data`,
  )
  return out
}

function optionsLines(o: OptionsFacts): string[] {
  const out: string[] = []
  if (o.askedCoin) out.push(`Deribit lists options for BTC and ETH only, so this is ${o.currency}, not ${o.askedCoin}`)
  out.push(`Deribit index ${fmtPx(o.spot)}`)
  for (const e of o.expiries) {
    const dist = o.spot > 0 ? ((e.maxPain - o.spot) / o.spot) * 100 : null
    out.push(
      `${e.code} (${e.days.toFixed(1)}d): max pain ${fmtPx(e.maxPain)} (${pct(dist, 1)} from spot), put/call OI ${num(e.pcOi)}, ATM IV ${e.atmIv == null ? '—' : e.atmIv.toFixed(1) + '%'}, OI ${Math.round(e.oi).toLocaleString('en-US')} contracts`,
    )
  }
  if (o.totalPcOi != null) out.push(`All expiries put/call OI ${num(o.totalPcOi)} (above 1 = more puts open)`)
  out.push('Max pain is the strike where option holders would collect least at expiry; price does not have to go there')
  return out
}

function overheatLines(h: OverheatFacts): string[] {
  const out: string[] = []
  if (h.mayer) out.push(`Mayer multiple ${h.mayer.multiple.toFixed(2)} (price ÷ 200-day MA): ${h.mayer.label}`)
  if (h.week200) out.push(`Price ÷ 200-week MA ${h.week200.multiple.toFixed(2)}: ${h.week200.label}`)
  if (h.pi) out.push(`Pi Cycle: 111DMA is ${pct(h.pi.distPct, 1)} from 2×350DMA — ${h.pi.label}`)
  if (h.premium) out.push(`Coinbase premium ${pct(h.premium.pct, 3)} vs Binance: ${h.premium.label}`)
  if (h.btcFunding8h != null) out.push(`BTC funding ${funding8h(h.btcFunding8h)} per 8h on Binance — ${lean(h.btcFunding8h)}`)
  if (h.btcDom != null || h.mcapChg24 != null) {
    out.push(`Crypto market cap ${pct(h.mcapChg24)} 24h, BTC dominance ${h.btcDom == null ? '—' : h.btcDom.toFixed(1) + '%'} (CoinGecko)`)
  }
  if (!out.length) return ['No macro source answered']
  const hot = [h.mayer && h.mayer.multiple >= 2.4, h.pi && h.pi.distPct >= 0, h.week200 && h.week200.multiple >= 4, h.btcFunding8h != null && h.btcFunding8h >= 0.05].filter(Boolean).length
  const warm = [h.mayer && h.mayer.multiple >= 1.5, h.pi && h.pi.distPct > -10, h.week200 && h.week200.multiple >= 2.5].filter(Boolean).length
  out.push(
    hot ? `Read: ${hot} of these gauges sit in historically overheated territory`
      : warm ? `Read: no gauge is at a historical extreme, ${warm} in late-cycle territory`
        : 'Read: no gauge is in overheated territory',
  )
  out.push('These are cycle gauges from past tops, not a forecast')
  return out
}

function rsiLines(r: RsiFacts): string[] {
  const list = (rows: RsiRow[]) => rows.map((x) => `${x.sym.replace(/USDT$/, '')} ${x.rsi.toFixed(1)}`).join(', ')
  const out = [`Scanned ${r.scanned} Binance perps by volume on ${r.tf}${r.failed ? ` (${r.failed} failed)` : ''}, RSI(14) including the forming bar`]
  if (r.zone !== 'ob') out.push(r.oversold.length ? `Oversold (RSI < 30): ${list(r.oversold)}` : 'Oversold (RSI < 30): none')
  if (r.zone !== 'os') out.push(r.overbought.length ? `Overbought (RSI > 70): ${list(r.overbought)}` : 'Overbought (RSI > 70): none')
  out.push('Oversold can stay oversold in a downtrend; it marks stretch, not a bottom')
  return out
}

const side = (b: number): string => (b > 0.15 ? 'net long' : b < -0.15 ? 'net short' : 'balanced')

function whaleLines(w: WhaleFacts): string[] {
  const out: string[] = []
  const intro = `${w.wallets} of the top ${w.asked} Hyperliquid wallets answered`
  if (w.coin) {
    const r = w.rows[0]
    if (!r) return [`${intro}; none holds a ${w.coin} perp right now`]
    out.push(`${intro}; ${r.whales} hold ${w.coin}: long ${fmtUsd(r.long)} vs short ${fmtUsd(r.short)} — ${side(r.bias)} (bias ${pct(r.bias * 100, 0)})`)
  } else {
    out.push(`${intro}. Biggest books: ` + w.rows.slice(0, 6).map((r) => `${r.coin} ${side(r.bias)} ${fmtUsd(r.long + r.short)}`).join(', '))
  }
  if (w.nearLiq.length) {
    out.push(
      'Within 5% of liquidation: ' +
        w.nearLiq.slice(0, 3).map((p) => `${p.coin} ${p.side} ${fmtUsd(p.notional)} at ${fmtPx(p.liq)} (${p.distPct.toFixed(1)}% away)`).join('; '),
    )
  }
  out.push('Top wallets by account value, not the whole exchange; positions can flip in minutes')
  return out
}

function briefingLines(b: BriefingFacts): string[] {
  const out: string[] = []
  if (b.funding) {
    const bin = b.funding.venues.find((v) => v.venue === 'Binance') ?? b.funding.venues[0]
    if (bin) out.push(`Funding: ${bin.venue} ${funding8h(bin.rate8h)}/8h (${pct(bin.apr, 1)} APR) — ${lean(bin.rate8h)}${b.funding.extreme ? ', EXTREME' : ''}`)
  }
  if (b.oi) {
    const v = b.oi.venues
    const total = [v.binance, v.bybit, v.hyperliquid].filter(Number.isFinite).reduce((a, c) => a + c, 0)
    out.push(`Open interest: ${fmtUsd(total)}${b.oi.priceChgPct != null && b.oi.oiChgPct != null ? ` (${b.oi.hours}h: price ${pct(b.oi.priceChgPct)}, OI ${pct(b.oi.oiChgPct)}) — ${b.oi.regime}` : ''}`)
  }
  if (b.liq) {
    const l = b.liq
    out.push(
      `Liquidation map (±${l.rangePct}%): ` +
        [l.below ? `long cluster ${fmtPx(l.below.price)} (${pct(l.below.distPct, 1)}, ${fmtUsd(l.below.usd)})` : 'no long cluster', l.above ? `short cluster ${fmtPx(l.above.price)} (${pct(l.above.distPct, 1)}, ${fmtUsd(l.above.usd)})` : 'no short cluster'].join(', '),
    )
  }
  if (b.options && b.options.expiries[0]) {
    const e = b.options.expiries[0]
    out.push(`Options: ${e.code} max pain ${fmtPx(e.maxPain)}, put/call OI ${num(e.pcOi)}, ATM IV ${e.atmIv == null ? '—' : e.atmIv.toFixed(1) + '%'} (Deribit)`)
  }
  if (b.rsi4h) out.push(`RSI(14) 4h: ${b.rsi4h.rsi.toFixed(1)}${b.rsi4h.divs.length ? `, divergence: ${b.rsi4h.divs.join(', ')}` : ''}`)
  if (b.whales === 'none') out.push('Whales: no top Hyperliquid wallet holds it')
  else if (b.whales) out.push(`Whales (top Hyperliquid wallets): ${side(b.whales.bias)}, long ${fmtUsd(b.whales.long)} vs short ${fmtUsd(b.whales.short)} across ${b.whales.whales} wallets`)
  if (b.failed.length) out.push(`Unavailable right now: ${b.failed.join(', ')}`)
  if (!out.length) out.push('No Pro Desk source answered')
  return out
}

/** The answer for one set of facts: title, lines, source note and the section to open. */
export function formatPro(f: ProFacts): ProAnswer {
  switch (f.kind) {
    case 'funding':
      return { title: `${f.coin} perpetual funding`, lines: fundingLines(f), source: 'Hyperliquid predictedFundings (Binance, Bybit, Hyperliquid)', section: 'derivatives', at: f.at }
    case 'oi':
      return { title: `${f.coin} open interest`, lines: oiLines(f), source: 'Binance futures, Bybit v5, Hyperliquid', section: 'derivatives', at: f.at }
    case 'liq':
      return { title: `${f.coin} liquidation map`, lines: liqLines(f), source: 'Binance futures OI history + klines, estimated', section: 'liqmap', at: f.at }
    case 'options':
      return { title: `${f.currency} options`, lines: optionsLines(f), source: 'Deribit public API', section: 'options', at: f.at }
    case 'overheat':
      return { title: 'Is the market overheated?', lines: overheatLines(f), source: 'Binance daily closes, Coinbase vs Binance, CoinGecko, Hyperliquid funding', section: 'macro', at: f.at }
    case 'rsi':
      return { title: `RSI ${f.tf} scan`, lines: rsiLines(f), source: 'Binance futures klines', section: 'heatmaps', at: f.at }
    case 'whales':
      return { title: f.coin ? `${f.coin} whale positioning` : 'Whale positioning', lines: whaleLines(f), source: 'Hyperliquid leaderboard + clearinghouseState', section: 'whales', at: f.at }
    case 'briefing':
      return { title: `${f.coin} briefing`, lines: briefingLines(f), source: 'Pro Desk: Binance, Bybit, Hyperliquid, Deribit', section: 'briefing', at: f.at }
  }
}

/** The LIVE PRO DESK DATA block for the model: the same facts, plain text. */
export function proContextText(a: ProAnswer): string {
  return [
    `LIVE PRO DESK DATA — ${a.title} (fetched ${utcTime(a.at)}; source: ${a.source}). These numbers are the only facts for this topic; cite the source and time.`,
    ...a.lines.map((l) => '- ' + l),
    `The Pro Desk section with the full view is "${a.section}": end your answer with [[pro:${a.section}]].`,
  ].join('\n')
}
