// Momentum read for the Briefing: Wilder RSI(14) on 1h / 4h / 1d, the
// divergences the Heatmaps scanner found on them, and market breadth (share
// of the top-40 perps overbought / oversold). Pure, unit-tested.
import { OVERBOUGHT, OVERSOLD, countZones, rsiZone } from '../heatmaps/rsiMath'
import type { Breadth, BriefTf, RsiInfo } from './types'

export const BRIEF_TFS: BriefTf[] = ['1h', '4h', '1d']

export type Momentum = {
  label: string
  tone: 'up' | 'down' | 'flat'
  /** One or two sentences. */
  text: string
  /** Timeframes at or past 70 / 30. */
  overbought: BriefTf[]
  oversold: BriefTf[]
}

const list = (tfs: BriefTf[]) => tfs.join(' and ')

/** Plain-language summary of the RSI set; `rsis` may be partial (a timeframe that failed is skipped). */
export function momentumSummary(rsis: RsiInfo[]): Momentum {
  const rows = rsis.filter((r) => Number.isFinite(r.rsi))
  if (!rows.length) return { label: 'No RSI data', tone: 'flat', text: 'RSI could not be read this round.', overbought: [], oversold: [] }
  const overbought = rows.filter((r) => rsiZone(r.rsi) === 'ob').map((r) => r.tf)
  const oversold = rows.filter((r) => rsiZone(r.rsi) === 'os').map((r) => r.tf)
  const reads = rows.map((r) => `${r.tf} ${r.rsi.toFixed(0)}`).join(' / ')
  const allUp = rows.every((r) => r.rsi >= 60)
  const allDown = rows.every((r) => r.rsi <= 40)
  const mean = rows.reduce((s, r) => s + r.rsi, 0) / rows.length

  let label: string
  let tone: Momentum['tone']
  if (allUp) {
    label = overbought.length === rows.length ? 'Stretched up' : 'Strong up'
    tone = 'up'
  } else if (allDown) {
    label = oversold.length === rows.length ? 'Stretched down' : 'Strong down'
    tone = 'down'
  } else if (mean >= 55) {
    label = 'Leaning up'
    tone = 'up'
  } else if (mean <= 45) {
    label = 'Leaning down'
    tone = 'down'
  } else {
    label = 'Mixed'
    tone = 'flat'
  }

  let text = `RSI(14) reads ${reads}`
  if (overbought.length) text += `: overbought (≥ ${OVERBOUGHT}) on ${list(overbought)}`
  else if (oversold.length) text += `: oversold (≤ ${OVERSOLD}) on ${list(oversold)}`
  else if (allUp) text += ': every timeframe is above 60'
  else if (allDown) text += ': every timeframe is below 40'
  else text += ': timeframes disagree'
  text += '.'

  // Only regular divergences are quoted: hidden ones are continuation hints
  // and would muddy a one-line read.
  const divs = rows.flatMap((r) =>
    r.divs.filter((d) => d.type === 'bull' || d.type === 'bear').map((d) => `${d.type === 'bull' ? 'bullish' : 'bearish'} RSI divergence on ${r.tf} (${d.strength})`),
  )
  if (divs.length) text += ` Scanner notes a ${divs.join(' and a ')}.`

  return { label, tone, text, overbought, oversold }
}

/**
 * Share of coins overbought / oversold per timeframe from whatever RSI the
 * Heatmaps scan holds. Timeframes with fewer than `min` readings are left out
 * rather than quoted from a handful of coins.
 */
export function breadthFrom(values: Partial<Record<BriefTf, Array<number | null | undefined>>>, min = 10): Breadth[] {
  const out: Breadth[] = []
  for (const tf of BRIEF_TFS) {
    const c = countZones(values[tf] ?? [])
    if (c.total < min) continue
    out.push({ tf, obPct: (c.ob / c.total) * 100, osPct: (c.os / c.total) * 100, total: c.total })
  }
  return out
}

/** One clause about breadth on the 4h (or the first timeframe available), or '' with none. */
export function breadthText(b: Breadth[]): string {
  const pick = b.find((x) => x.tf === '4h') ?? b[0]
  if (!pick) return ''
  return `Across ${pick.total} large perps, ${pick.obPct.toFixed(0)}% are overbought and ${pick.osPct.toFixed(0)}% oversold on the ${pick.tf}.`
}
