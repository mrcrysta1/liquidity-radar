// The Briefing's positioning score: −100 (crowded short, squeeze-up risk) to
// +100 (crowded long, flush risk). It is a crowding gauge, NOT a buy/sell
// signal. Every component is shown with its raw value, its sub-score and its
// weight; a component with no data drops out and the remaining weights are
// renormalised, so the score never pretends to know something it does not.
import type { Briefing } from './types'

export type ComponentId = 'funding' | 'oi' | 'ls' | 'top' | 'taker' | 'basis' | 'liq' | 'pc' | 'fg'

/** Weights sum to 1. Leverage-market components carry most of it; sentiment gauges least. */
export const WEIGHTS: Record<ComponentId, number> = {
  funding: 0.22,
  oi: 0.18,
  ls: 0.14,
  top: 0.1,
  taker: 0.1,
  basis: 0.08,
  liq: 0.1,
  pc: 0.04,
  fg: 0.04,
}

/** Raw value that maps to a ±100 sub-score for each component (linear, clamped). */
export const SCALES = {
  /** Simple APR %; 55% ≈ the Derivatives section's "extreme" 0.05%/8h. */
  fundingApr: 55,
  /** 24h OI change %, applied in the direction price moved. */
  oiPct: 10,
  /** Share of accounts long, distance from 50%. */
  lsShare: 0.2,
  topShare: 0.2,
  /** Taker buy share of volume, distance from 50%. */
  takerShare: 0.15,
  /** Quarterly basis, annualised %. */
  basisAnn: 20,
  /** Perp basis %, when no quarterly is listed. */
  basisPerp: 0.25,
  /** Share of estimated liquidation USD that is longs, distance from 50%. */
  liqShare: 0.3,
  /** Put/call OI: 0.7 is neutral, 0.3 call-heavy (+100), 1.1 put-heavy (−100). */
  pcNeutral: 0.7,
  pcSpan: 0.4,
} as const

export type Component = {
  id: ComponentId
  name: string
  /** Formatted raw value, or '—' when missing. */
  value: string
  /** −100..100, null when the data is missing. */
  sub: number | null
  weight: number
  /** Where the number comes from and what pushes it positive. */
  note: string
}

export type Score = {
  /** null when no component had data. */
  score: number | null
  /** Sum of the weights that had data (1 when everything answered). */
  coverage: number
  components: Component[]
  label: ScoreLabel
}

export type ScoreLabel = { text: string; tone: 'long' | 'short' | 'flat' }

export const clamp100 = (v: number): number => Math.max(-100, Math.min(100, v))

/** Linear map of `v` onto ±100 where `scale` is the value that hits 100. */
export const linear = (v: number, scale: number): number => clamp100((v / scale) * 100)

/** Longs ÷ shorts ratio → share of longs (0..1); null for a broken ratio. */
export function shareOf(ratio: number | null | undefined): number | null {
  if (ratio == null || !Number.isFinite(ratio) || ratio < 0) return null
  return ratio / (1 + ratio)
}

const pct = (v: number, dp = 1) => (v > 0 ? '+' : '') + v.toFixed(dp) + '%'
const sharePct = (s: number) => (s * 100).toFixed(0) + '% long'

function component(id: ComponentId, name: string, note: string, value: string | null, sub: number | null): Component {
  return { id, name, value: value ?? '—', sub: sub == null || !Number.isFinite(sub) ? null : Math.round(sub), weight: WEIGHTS[id], note }
}

/** OI change counts toward the side price moved; a flat price (±0.3%) says nothing about who opened. */
export function oiSub(oiPct: number, pricePct: number): number | null {
  if (!Number.isFinite(oiPct) || !Number.isFinite(pricePct)) return null
  const dir = pricePct >= 0.3 ? 1 : pricePct <= -0.3 ? -1 : 0
  return linear(oiPct, SCALES.oiPct) * dir
}

export function labelFor(score: number | null): ScoreLabel {
  if (score == null) return { text: 'No positioning data', tone: 'flat' }
  if (score >= 60) return { text: 'Crowded long — flush risk', tone: 'long' }
  if (score >= 25) return { text: 'Leaning long', tone: 'long' }
  if (score <= -60) return { text: 'Crowded short — squeeze risk', tone: 'short' }
  if (score <= -25) return { text: 'Leaning short', tone: 'short' }
  return { text: 'Balanced', tone: 'flat' }
}

/** All components for a briefing, in display order, with the weighted score. */
export function positioningScore(b: Briefing): Score {
  const c: Component[] = []

  const f = b.funding
  c.push(
    component(
      'funding',
      'Funding (avg APR)',
      'Mean predicted funding across venues; positive = longs pay shorts.',
      f ? pct(f.avgApr) : null,
      f ? linear(f.avgApr, SCALES.fundingApr) : null,
    ),
  )

  const o = b.oi
  c.push(
    component(
      'oi',
      'OI change 24h',
      'Binance USD open interest, in the direction price moved: up + OI up = new longs.',
      o ? `${pct(o.pct24h)} (price ${pct(o.pricePct24h)})` : null,
      o ? oiSub(o.pct24h, o.pricePct24h) : null,
    ),
  )

  const ls = shareOf(b.sentiment?.globalRatio)
  c.push(
    component(
      'ls',
      'Accounts long/short',
      'Binance all accounts; share long above 50% is positive.',
      ls != null ? sharePct(ls) : null,
      ls != null ? linear(ls - 0.5, SCALES.lsShare) : null,
    ),
  )

  const top = shareOf(b.sentiment?.topPosRatio)
  c.push(
    component(
      'top',
      'Top traders (positions)',
      'Binance top accounts weighed by position size.',
      top != null ? sharePct(top) : null,
      top != null ? linear(top - 0.5, SCALES.topShare) : null,
    ),
  )

  const tk = shareOf(b.sentiment?.takerRatio)
  c.push(
    component(
      'taker',
      'Taker buy/sell',
      'Binance market-order volume, last hour; buyers above 50% is positive.',
      tk != null ? (tk * 100).toFixed(0) + '% buy' : null,
      tk != null ? linear(tk - 0.5, SCALES.takerShare) : null,
    ),
  )

  const bs = b.basis
  let bsVal: string | null = null
  let bsSub: number | null = null
  if (bs?.quarterAnnPct != null) {
    bsVal = pct(bs.quarterAnnPct) + ' ann.'
    bsSub = linear(bs.quarterAnnPct, SCALES.basisAnn)
  } else if (bs?.perpPct != null) {
    bsVal = pct(bs.perpPct, 3) + ' perp'
    bsSub = linear(bs.perpPct, SCALES.basisPerp)
  }
  c.push(component('basis', 'Basis', 'Binance quarterly basis annualised (perp basis if none); contango is positive.', bsVal, bsSub))

  const lq = b.liq
  let lqVal: string | null = null
  let lqSub: number | null = null
  if (lq && lq.totalLong + lq.totalShort > 0) {
    const share = lq.totalLong / (lq.totalLong + lq.totalShort)
    lqVal = (share * 100).toFixed(0) + '% longs'
    lqSub = linear(share - 0.5, SCALES.liqShare)
  }
  c.push(component('liq', 'Liquidation asymmetry', `Estimated liquidation USD within ±${lq?.rangePct ?? 10}%: more longs below price is positive.`, lqVal, lqSub))

  const pc = b.options?.pcOi ?? null
  c.push(
    component(
      'pc',
      'Put/call OI',
      'Deribit, all expiries; call-heavy books are positive. BTC/ETH only.',
      pc != null ? pc.toFixed(2) : null,
      pc != null ? linear(SCALES.pcNeutral - pc, SCALES.pcSpan) : null,
    ),
  )

  const fg = b.fearGreed
  c.push(
    component(
      'fg',
      'Fear & Greed',
      'alternative.me daily index; greed is positive.',
      fg ? `${fg.value} ${fg.label}` : null,
      fg ? linear(fg.value - 50, 50) : null,
    ),
  )

  let sum = 0
  let coverage = 0
  for (const x of c) {
    if (x.sub == null) continue
    sum += x.sub * x.weight
    coverage += x.weight
  }
  const score = coverage > 0 ? Math.round(sum / coverage) : null
  return { score, coverage: Math.round(coverage * 100) / 100, components: c, label: labelFor(score) }
}
