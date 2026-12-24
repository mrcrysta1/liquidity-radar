// The plain-English briefing paragraph. Deterministic template rules only:
// the same inputs always give the same text, nothing is invented, and no
// sentence promises an outcome. Pure, unit-tested.
import { fmtUsd } from '../derivatives/derivMath'
import { fmtPx } from '../liqmap/mapMath'
import { premiumRead } from '../macro/macroMath'
import { breadthText, momentumSummary } from './momentum'
import type { Score } from './score'
import type { Briefing } from './types'

const pct = (v: number, dp = 1) => (v > 0 ? '+' : '') + v.toFixed(dp) + '%'
const px = (v: number) => '$' + fmtPx(v)
const abs = (v: number, dp = 1) => Math.abs(v).toFixed(dp) + '%'

/** Funding level in words, from simple APR. Thresholds are rules of thumb. */
export function fundingWord(apr: number): string {
  if (apr <= -10) return 'deeply negative'
  if (apr < 0) return 'negative'
  if (apr < 15) return 'near neutral'
  if (apr < 40) return 'elevated'
  return 'extreme'
}

export function fundingSentence(b: Briefing): string {
  const f = b.funding
  const o = b.oi
  if (!f && !o) return ''
  const parts: string[] = []
  if (f) parts.push(`Funding is ${fundingWord(f.avgApr)} (${pct(f.avgApr)} APR, avg of ${f.venues.length} venue${f.venues.length === 1 ? '' : 's'})`)
  if (o) {
    // "flat" follows oiRegime's own threshold, so the clause after the colon never contradicts it.
    const oiWord = o.regime.key === 'flat-oi' ? `is flat (${pct(o.pct24h)})` : o.pct24h > 0 ? `rose ${abs(o.pct24h)}` : `fell ${abs(o.pct24h)}`
    parts.push(`open interest ${oiWord} in 24h with price ${pct(o.pricePct24h)}`)
  }
  let s = parts.join(' while ')
  if (o) {
    // oiRegime's text is a full sentence; keep its clause after the colon.
    const reading: Record<string, string> = {
      'new-longs': 'new longs are opening',
      'new-shorts': 'new shorts are opening',
      'short-covering': 'shorts are covering rather than new buyers arriving',
      'long-unwind': 'longs are closing or being liquidated',
      'flat-oi': 'the move is not backed by new positions',
    }
    const r = reading[o.regime.key]
    if (r) s += `: ${r}`
  }
  return s + '.'
}

export function positioningSentence(b: Briefing): string {
  const s = b.sentiment
  if (!s) return ''
  const share = (r: number | null) => (r == null ? null : ((r / (1 + r)) * 100).toFixed(0) + '%')
  const g = share(s.globalRatio)
  const t = share(s.topPosRatio)
  const parts: string[] = []
  if (g) parts.push(`Binance accounts are ${g} long`)
  if (t) parts.push(`top traders ${t} long by position size`)
  let out = parts.join(' and ')
  if (s.takerRatio != null) {
    const tk = `taker flow is ${s.takerRatio.toFixed(2)} buy/sell`
    out = out ? `${out}; ${tk}` : tk[0].toUpperCase() + tk.slice(1)
  }
  if (b.basis?.quarterAnnPct != null) out += `; the quarterly basis is ${pct(b.basis.quarterAnnPct)} annualised`
  return out ? out + '.' : ''
}

export function liquidationSentence(b: Briefing): string {
  const l = b.liq
  if (!l) return ''
  const below = l.below[0]
  const above = l.above[0]
  if (!below && !above) return `No sizeable liquidation cluster is estimated within ±${l.rangePct}% of price.`
  const parts: string[] = []
  if (below) parts.push(`the biggest long-liquidation cluster sits ${abs(below.distPct)} below at ${px(below.price)} (~${fmtUsd(below.usd)})`)
  if (above) parts.push(`the biggest short cluster is ${abs(above.distPct)} above at ${px(above.price)} (~${fmtUsd(above.usd)})`)
  const s = parts.join(', and ')
  return `On the estimated map, ${s}.`
}

export function optionsSentence(b: Briefing): string {
  const o = b.options
  if (!o) return ''
  const parts: string[] = []
  if (o.maxPain != null) parts.push(`max pain is ${px(o.maxPain)} (${pct(((o.maxPain - o.spot) / o.spot) * 100)} from spot)`)
  if (o.pcOi != null) parts.push(`put/call OI ${o.pcOi.toFixed(2)}`)
  if (o.atmIv != null) parts.push(`ATM IV ${o.atmIv.toFixed(0)}%` + (o.dvol != null ? ` vs DVOL ${o.dvol.toFixed(0)}` : ''))
  else if (o.dvol != null) parts.push(`DVOL ${o.dvol.toFixed(0)}`)
  let s = parts.length ? `For the ${o.expiry} expiry, ${parts.join(', ')}` : `Options data for ${o.expiry} is thin`
  if (o.gexNearSpot != null && o.gexNearSpot !== 0) {
    s += o.gexNearSpot > 0 ? '; estimated dealer gamma near spot is positive, which tends to dampen moves' : '; estimated dealer gamma near spot is negative, which tends to amplify moves'
  }
  return s + '.'
}

export function macroSentence(b: Briefing): string {
  const parts: string[] = []
  if (b.premium != null) parts.push(`BTC Coinbase premium is ${pct(b.premium, 2)} (${premiumRead(b.premium).label.toLowerCase()})`)
  if (b.fearGreed) parts.push(`Fear & Greed reads ${b.fearGreed.value} (${b.fearGreed.label})`)
  if (!parts.length) return ''
  const s = parts.join('; ')
  return s[0].toUpperCase() + s.slice(1) + '.'
}

export function scoreSentence(score: Score): string {
  if (score.score == null) return 'Not enough data for a positioning score this round.'
  const cov = score.coverage < 1 ? ` from ${Math.round(score.coverage * 100)}% of the inputs` : ''
  return `Positioning score ${score.score > 0 ? '+' : ''}${score.score}${cov}: ${score.label.text.toLowerCase()}. This describes crowding, not a trade signal.`
}

/** The whole briefing as one paragraph; sentences without data are left out. */
export function briefingText(b: Briefing, score: Score): string {
  const mom = momentumSummary(b.rsi)
  const sentences = [
    `${b.coin} trades at ${px(b.price)}.`,
    fundingSentence(b),
    positioningSentence(b),
    liquidationSentence(b),
    optionsSentence(b),
    b.rsi.length ? mom.text : '',
    breadthText(b.breadth),
    macroSentence(b),
    scoreSentence(score),
  ]
  return sentences.filter(Boolean).join(' ')
}

/** Header + paragraph + levels, ready for the clipboard. */
export function briefingClipboard(b: Briefing, score: Score, levels: { label: string; price: number; distPct: number }[]): string {
  const when = new Date(b.at).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'
  const lines = [`${b.coin} briefing — ${when}`, '', briefingText(b, score)]
  if (levels.length) {
    lines.push('', 'Key levels:')
    for (const l of levels) lines.push(`  ${px(l.price)}  ${pct(l.distPct, 2)}  ${l.label}`)
  }
  lines.push('', 'Sources: Binance futures, Bybit, Hyperliquid, Deribit, Coinbase, alternative.me. Liquidation levels are estimates. Not financial advice.')
  return lines.join('\n')
}
