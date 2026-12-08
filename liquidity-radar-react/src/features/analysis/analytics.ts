// Analytics pass over the current candles: collapses them into the AI
// composite + indicator snapshot plus the liquidation / funding math, and
// stores the derived state (_ai/_atr/_sr/_liq) the React views and the
// alert engine read. Pure math — the legacy DOM writer it used to feed is gone.
import { aiComposite, calcATR, dailyVolPct, forecastFrom, supportResistance } from '../../utils/indicators'
import { state } from '../../services/store'
import { tfDef, tfMs } from '../../services/timeframe'
import type { AIScore, Forecast, SupportResistance } from '../../types/market'

interface FrLike { markPrice: string; lastFundingRate: string; nextFundingTime?: number }
interface OiLike { openInterest: string }

interface LiqCalc {
  oiN: number
  oiRaw: number
  atr: number
  sup: number
  lzLo: number
  lzHi: number
  szLo: number
  szHi: number
  leLong: number
  leShort: number
  liqLBars: number
  liqSBars: number
  srDist: string
}

export interface AnalyticsSnapshot {
  last: number
  rsi: number
  rsiZone: [string, string]
  mBull: boolean
  histPct: string
  macdHist: number
  above: boolean
  e20: number
  e20Pct: string
  pb: number
  bbZone: [string, string]
  bbLo: number
  bbUp: number
  vt: string
  vtc: [string, string]
  score: number
  color: string
  label: string
  badge: string
  mkPos: number
  dv: number
  /** Which candles the volatility was measured on, for the metric's caption. */
  dvNote: string
  fc: Forecast
  mark: number
  liq: LiqCalc | null
}

export function computeAnalytics(): AnalyticsSnapshot | null {
  if (state.candles.length < 30) return null
  const closes = state.candles.map((c) => c.c)
  const vols = state.candles.map((c) => c.v as number)
  const a: AIScore = aiComposite(state.candles, closes, vols)
  const last = a.last

  const rsiZone = a.rsi > 70 ? ['OVERBOUGHT', 'b-red'] : a.rsi < 30 ? ['OVERSOLD', 'b-green'] : a.rsi > 55 ? ['BULLISH', 'b-green'] : a.rsi < 45 ? ['BEARISH', 'b-red'] : ['NEUTRAL', 'b-gray']
  const mBull = a.macd.hist > 0
  const histPct = ((a.macd.hist / (last * 0.002)) * 100).toFixed(0)
  const above = last > a.e20
  const pb = a.bb.pctB
  const bbZone = pb > 95 ? ['UPPER BREAK', 'b-amber'] : pb > 70 ? ['HIGH', 'b-green'] : pb < 5 ? ['LOWER BREAK', 'b-amber'] : pb < 30 ? ['LOW', 'b-red'] : ['MID RANGE', 'b-gray']
  const vtc = a.vt === 'RISING' ? ['RISING ↑', 'b-green'] : a.vt === 'FALLING' ? ['FALLING ↓', 'b-red'] : ['FLAT →', 'b-gray']
  const mkPos = 50 + a.score / 2

  // The candles are on the chart's timeframe, not always 15m: scale the daily
  // volatility and the forecast horizons by the real bar size.
  const tfd = tfDef(state.tf)
  const barMinutes = tfMs(tfd) / 60000
  const dv = dailyVolPct(closes, barMinutes)
  const dvNote = 'realized · ' + tfd.label + ' bars'

  const fc = forecastFrom(closes, barMinutes)
  const sr = supportResistance(state.candles)
  if (sr) state._sr = sr
  state._atr = calcATR(state.candles)
  state._ai = a

  const mark = state.fr ? parseFloat((state.fr as FrLike).markPrice) : last
  let liq: LiqCalc | null = null
  if (state.oi && mark != null) {
    const oiN = parseFloat((state.oi as OiLike).openInterest) * mark
    const oiRaw = parseFloat((state.oi as OiLike).openInterest)
    const atr = (state._atr as number | undefined) || mark * 0.004
    const srs = (state._sr as SupportResistance | null) || { sup: mark * 0.97, res: mark * 1.03 }
    const lz = { lo: srs.sup - 1.1 * atr, hi: srs.sup - 0.3 * atr }
    const sz = { lo: srs.res + 0.3 * atr, hi: srs.res + 1.1 * atr }
    const leLong = oiN * 0.22, leShort = oiN * 0.16
    const liqSpan = Math.max(atr * 2.8 * 3, mark * 0.003)
    const liqLBars = Math.max(8, Math.min(100, Math.round(((lz.hi / mark - 1) * 100) / ((liqSpan / mark) * 100) * 100)))
    const liqSBars = Math.max(8, Math.min(100, Math.round(((sz.lo / mark - 1) * 100) / ((liqSpan / mark) * 100) * 100)))
    const srDist = ((srs.sup - mark) / mark * 100).toFixed(2)
    liq = {
      oiN,
      oiRaw,
      atr,
      sup: srs.sup,
      lzLo: lz.lo,
      lzHi: lz.hi,
      szLo: sz.lo,
      szHi: sz.hi,
      leLong,
      leShort,
      liqLBars,
      liqSBars,
      srDist,
    }
    state._liq = { lz, sz, oiN }
  }

  return {
    last,
    rsi: a.rsi,
    rsiZone: rsiZone as [string, string],
    mBull,
    histPct,
    macdHist: a.macd.hist,
    above,
    e20: a.e20,
    e20Pct: (((last / a.e20) - 1) * 100).toFixed(2),
    pb,
    bbZone: bbZone as [string, string],
    bbLo: a.bb.lo,
    bbUp: a.bb.up,
    vt: a.vt,
    vtc: vtc as [string, string],
    score: a.score,
    color: a.color,
    label: a.label,
    badge: a.badge,
    mkPos,
    dv,
    dvNote,
    fc,
    mark,
    liq,
  }
}

