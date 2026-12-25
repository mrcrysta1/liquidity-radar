// mathExtra: the TradingView-parity maths, each against values worked by
// hand on a bar or two (the EMA here seeds with the SMA, so an EMA(2) of a
// linear series is the series less 0.5 from its second value on). Also the
// candlestick patterns, the technical ratings' votes, external-series
// alignment, the open-interest feed's pure helpers and the periodic / auto
// / TPO profiles.
import { describe, expect, it } from 'vitest'
import type { CandleFlat } from '../../../services/market'
import {
  RATING_TEXTS,
  accDist,
  adxVote,
  ichimokuVote,
  alignExt,
  alligator,
  alma,
  autoPitchfork,
  balanceOfPower,
  barDelta,
  bbTrend,
  chaikinOsc,
  chandeKroll,
  chopZone,
  connorsRsi,
  cvd,
  dema,
  easeOfMovement,
  elderForce,
  envelopes,
  fractals,
  klinger,
  maOf,
  mcginley,
  median,
  netVolume,
  percentRank,
  ppo,
  pvt,
  ratingCode,
  rvi,
  smi,
  smiErgodic,
  swma,
  technicalRatings,
  tema,
  trendStrength,
  upDownVolume,
  vixFix,
  volumeOsc,
  vwapAnchored,
  woodiesCci,
} from './mathExtra'
import { cci, ichimoku, sma, tsi } from './math'
import { CANDLE_LABELS, candlePatterns } from './candlePatterns'
import { oiPeriod, toExtSeries } from './extFeed'
import { buildTpoProfile, profileRanges } from './vprofile'

const H = 3_600_000
const T0 = Date.UTC(2025, 0, 6) // a Monday, 00:00 UTC
/** Bars from [o, h, l, c, v?] rows, hourly from T0. */
const bars = (rows: number[][], t0 = T0, step = H): CandleFlat[] =>
  rows.map(([o, h, l, c, v], i) => ({ t: t0 + i * step, o, h, l, c, v: v ?? 1 }))
/** Flat bars at `price` (o = h = l = c). */
const flat = (prices: number[], v = 1): CandleFlat[] => bars(prices.map((p) => [p, p, p, p, v]))
const close = (c: CandleFlat[]) => c.map((k) => k.c)
const near = (got: (number | null)[], want: (number | null)[], digits = 6) => {
  expect(got).toHaveLength(want.length)
  got.forEach((g, i) => {
    const w = want[i]
    if (w == null) expect(g).toBeNull()
    else expect(g).toBeCloseTo(w, digits)
  })
}

describe('volume maths', () => {
  // CLV × volume: (2·11 − 8 − 12) / 4 × 100 = 50; a flat bar adds 0; (2·10 − 10 − 14) / 4 × 80 = −80.
  const c = bars([
    [10, 12, 8, 11, 100],
    [11, 11, 11, 11, 50],
    [11, 14, 10, 10, 80],
  ])
  it('accumulation / distribution and the Chaikin oscillator', () => {
    expect(accDist(c)).toEqual([50, 50, -30])
    // EMA(1) is the A/D itself; EMA(2) seeds at 50 then 50 + (−30 − 50)·⅔.
    near(chaikinOsc(c, 1, 2), [null, 0, -30 + 10 / 3])
  })
  it('balance of power', () => {
    expect(balanceOfPower(c)).toEqual([0.25, 0, -0.25])
  })
  it('ease of movement and Elder force', () => {
    // hl2 10 → 12, range 4, volume 200: 10000 × 2 × 4 / 200 = 400.
    const k = bars([
      [10, 12, 8, 10, 100],
      [11, 14, 10, 12, 200],
    ])
    expect(easeOfMovement(k, 1)).toEqual([null, 400])
    expect(elderForce(k, 1)).toEqual([null, 400])
  })
  it('net volume and price volume trend', () => {
    const k = bars([
      [10, 10, 10, 10, 1],
      [10, 11, 10, 11, 2],
      [11, 11, 11, 11, 3],
      [11, 11, 9, 9, 4],
    ])
    expect(netVolume(k)).toEqual([0, 2, 0, -4])
    // 1/10 × 2 = 0.2; flat adds 0; −2/11 × 4.
    near(pvt(k), [0, 0.2, 0.2, 0.2 - 8 / 11])
  })
  it('volume oscillator and Klinger', () => {
    const k = bars([
      [10, 12, 8, 10, 10],
      [11, 14, 10, 12, 20],
      [9, 10, 6, 8, 30],
    ])
    // EMA(2) of volume: 15 then 15 + (30 − 15)·⅔ = 25.
    near(volumeOsc(k, 1, 2), [null, (5 / 15) * 100, 20])
    // hlc3 10 → 12 → 8: signed volume +10, +20, −30; EMA(2): 15 then −15.
    const kl = klinger(k, 1, 2, 1)
    near(kl.kvo, [null, 5, -15])
    near(kl.signal, [null, 5, -15])
  })
  it('bar delta: taker buy where the kline has it, else the bar colour', () => {
    expect(barDelta({ t: 0, o: 1, h: 2, l: 1, c: 2, v: 10, tb: 7 })).toBe(4)
    expect(barDelta({ t: 0, o: 2, h: 2, l: 1, c: 1, v: 10 })).toBe(-10)
    const k: CandleFlat[] = [
      { t: 0, o: 1, h: 2, l: 1, c: 2, v: 10, tb: 7 },
      { t: H, o: 1, h: 2, l: 1, c: 2, v: 5 },
      { t: 2 * H, o: 2, h: 2, l: 1, c: 1, v: 5 },
    ]
    expect(upDownVolume(k)).toEqual({ up: [7, 5, 0], down: [-3, 0, -5], delta: [4, 5, -5] })
  })
  it('CVD restarts at the chosen period', () => {
    const k = bars(Array.from({ length: 26 }, () => [1, 2, 1, 2, 1]))
    const daily = cvd(k, 1)
    expect([daily[23], daily[24], daily[25]]).toEqual([24, 1, 2])
    expect(cvd(k, 0)[25]).toBe(26)
    expect(cvd(k, 2)[25]).toBe(26)
  })
})

describe('moving averages', () => {
  const v = [1, 2, 3, 4]
  it('DEMA and TEMA have no lag on a line', () => {
    expect(dema(v, 2)).toEqual([null, null, 3, 4])
    expect(tema(v, 2)).toEqual([null, null, null, 4])
    expect(maOf(6, v, flat(v), 2)).toEqual(dema(v, 2))
    expect(maOf(0, v, flat(v), 2)).toEqual(sma(v, 2))
  })
  it('ALMA weights the window with a Gaussian', () => {
    expect(alma([5, 6, 7], 1)).toEqual([5, 6, 7])
    // Window 3, offset .85, sigma 6: weights e^−5.78, e^−0.98, e^−0.18.
    near(alma([1, 2, 3], 3), [null, null, 2.68567], 4)
  })
  it('McGinley Dynamic seeds on the EMA and follows slowly', () => {
    expect(mcginley([5, 5, 5], 1)).toEqual([5, 5, 5])
    // 10 + (20 − 10) / (1 × 2⁴)
    expect(mcginley([10, 20], 1)).toEqual([10, 10.625])
  })
  it('median by nearest rank', () => {
    expect(median([3, 1, 2], 3)).toEqual([null, null, 2])
    expect(median([3, 1, 2], 2)).toEqual([null, 1, 1])
  })
  it('envelopes sit pct either side of the basis', () => {
    const e = envelopes([10, 20], 1, 10)
    expect(e.basis).toEqual([10, 20])
    near(e.upper, [11, 22])
    near(e.lower, [9, 18])
  })
  it('anchored VWAP: quarter / year / decade resets and a dated bar anchor', () => {
    const tp = (k: CandleFlat) => (k.h + k.l + k.c) / 3
    const q = bars([[10, 12, 8, 10], [20, 22, 18, 20]], Date.UTC(2025, 2, 31), 24 * H)
    expect(vwapAnchored(q, 4).v).toEqual([tp(q[0]), tp(q[1])])
    const y = bars([[10, 12, 8, 10], [20, 22, 18, 20]], Date.UTC(2019, 11, 31), 24 * H)
    expect(vwapAnchored(y, 5).v).toEqual([tp(y[0]), tp(y[1])])
    expect(vwapAnchored(y, 6).v).toEqual([tp(y[0]), tp(y[1])])
    // Same year, no reset: the cumulative mean.
    const s = bars([[10, 12, 8, 10], [20, 22, 18, 20]], Date.UTC(2025, 0, 1), 24 * H)
    near(vwapAnchored(s, 5).v, [tp(s[0]), (tp(s[0]) + tp(s[1])) / 2])
    // Anchor at 2025-01-07: nothing before, the first bar's own price at 00:00.
    const d = bars(Array.from({ length: 30 }, (_, i) => [10 + i, 12 + i, 8 + i, 10 + i]))
    const a = vwapAnchored(d, 7, 0, 20250107)
    expect(a.v[23]).toBeNull()
    expect(a.v[24]).toBe(tp(d[24]))
    expect(a.v[25]).toBeCloseTo((tp(d[24]) + tp(d[25])) / 2)
  })
})

describe('oscillators', () => {
  it('Chande Kroll stops with length 1 are the bar range off its extremes', () => {
    const k = bars([
      [10, 12, 8, 10],
      [12, 14, 10, 12],
    ])
    expect(chandeKroll(k, 1, 1, 1)).toEqual({ long: [12, 14], short: [8, 10] })
  })
  it('percent rank counts the earlier values at or below', () => {
    expect(percentRank([1, 2, 3, 4, 5], 2)).toEqual([null, null, 100, 100, 100])
    expect(percentRank([5, 1, 3], 2)).toEqual([null, null, 50])
  })
  it('Connors RSI of a straight rise is (100 + 100 + 0) / 3', () => {
    const v = Array.from({ length: 150 }, (_, i) => i + 1)
    expect(connorsRsi(v, 3, 2, 100)[149]).toBeCloseTo(200 / 3)
    expect(connorsRsi(v, 3, 2, 100)[99]).toBeNull()
  })
  it('PPO is the EMA gap in percent', () => {
    const r = ppo([10, 20, 30], 1, 2, 1)
    near(r.line, [null, (5 / 15) * 100, 20])
    near(r.signal, [null, (5 / 15) * 100, 20])
    near(r.hist, [null, 0, 0])
  })
  it('swma and the Relative Vigor Index', () => {
    expect(swma([1, 2, 3, 4])).toEqual([null, null, null, 2.5])
    const k = bars(Array.from({ length: 7 }, () => [10, 12, 10, 11]))
    const r = rvi(k, 1)
    expect(r.rvi.slice(3)).toEqual([0.5, 0.5, 0.5, 0.5])
    expect(r.signal[5]).toBeNull()
    expect(r.signal[6]).toBe(0.5)
  })
  it('SMI is 200 × the close against the mid-range', () => {
    const k = bars([
      [10, 12, 8, 10],
      [10, 12, 8, 10],
      [10, 12, 8, 12],
    ])
    expect(smi(k, 1, 1, 1).smi).toEqual([0, 0, 100])
  })
  it('SMI Ergodic is the TSI on a unit scale; Woodies is two CCIs', () => {
    const c = bars(Array.from({ length: 60 }, (_, i) => [100 + Math.sin(i / 3) * 5, 103 + Math.sin(i / 3) * 5, 97, 101 + Math.sin(i / 3) * 5]))
    const t = tsi(close(c), 5, 20, 5)
    const e = smiErgodic(close(c), 20, 5, 5)
    near(e.erg, t.line.map((x) => (x == null ? null : x / 100)))
    const w = woodiesCci(c, 14, 6)
    expect(w.cci).toEqual(cci(c, 14))
    expect(w.turbo).toEqual(cci(c, 6))
  })
  it('Chop Zone is positive while the EMA rises, negative while it falls', () => {
    const up = flat(Array.from({ length: 60 }, (_, i) => 100 + i))
    const dn = flat(Array.from({ length: 60 }, (_, i) => 160 - i))
    expect(chopZone(up, 30, 34)[59]).toBeGreaterThan(0)
    expect(chopZone(dn, 30, 34)[59]).toBeLessThan(0)
  })
  it('Vix Fix is the pull-back from the highest close in percent', () => {
    const k = bars([[10, 11, 8, 10]])
    const w = vixFix(k, 1, 1, 2, 1, 0.85)
    expect(w.wvf).toEqual([20])
    expect(w.hot).toEqual([20])
    expect(w.cold).toEqual([null])
  })
  it('Bollinger Bands Trend is 0 when both lengths agree', () => {
    const v = Array.from({ length: 30 }, (_, i) => 100 + Math.sin(i) * 3)
    expect(bbTrend(v, 10, 10, 2).slice(9).every((x) => x === 0)).toBe(true)
  })
  it('Trend Strength Index is the correlation with time', () => {
    expect(trendStrength([1, 2, 3], 3)).toEqual([null, null, 1])
    expect(trendStrength([3, 2, 1], 3)).toEqual([null, null, -1])
    expect(trendStrength([2, 2, 2], 3)).toEqual([null, null, 0])
  })
})

describe('Bill Williams and structure', () => {
  it('Alligator lines are shifted SMMAs', () => {
    const c = flat(Array(30).fill(100))
    const a = alligator(c)
    expect([a.jaw[19], a.jaw[20], a.teeth[11], a.teeth[12], a.lips[6], a.lips[7]]).toEqual([null, 100, null, 100, null, 100])
  })
  it('fractals need n higher lows / lower highs either side', () => {
    const c = bars([
      [1, 2, 1, 1],
      [1, 3, 0.5, 1],
      [1, 5, 0.2, 1],
      [1, 3, 0.5, 1],
      [1, 2, 1, 1],
    ])
    const f = fractals(c, 2)
    expect(f.up).toEqual([null, null, 5, null, null])
    expect(f.down).toEqual([null, null, 0.2, null, null])
  })
  it('Auto Pitchfork runs from the third-last ZigZag pivot through the midpoint of the last two', () => {
    const c = flat([100, 104, 108, 112, 116, 120, 116, 112, 108, 104, 100, 106, 112, 118, 124, 130, 126, 122, 118, 114, 110])
    const f = autoPitchfork(c, 5, 2)
    // Pivots (10, 100), (15, 130) and the running low (20, 110): slope 20 / 7.5.
    expect(f.median[9]).toBeNull()
    expect(f.median[10]).toBe(100)
    expect(f.median[20]).toBeCloseTo(100 + (20 / 7.5) * 10)
    expect(f.upper[14]).toBeNull()
    expect(f.upper[15]).toBe(130)
    expect(f.upper[20]).toBeCloseTo(130 + (20 / 7.5) * 5)
    expect(f.lower[20]).toBe(110)
  })
})

describe('technical ratings', () => {
  it('bands as TradingView', () => {
    // TV: ≥ .5 strong buy, ≥ .1 buy, > −.1 neutral, > −.5 sell, else strong sell.
    expect([0.5, 0.1, 0, -0.1, -0.5, -0.6].map(ratingCode)).toEqual([4, 3, 2, 1, 0, 0])
    expect(RATING_TEXTS[4]).toBe('Strong buy')
  })
  it('ADX votes only while ADX is rising (falling for a sell), as TradingView', () => {
    expect(adxVote(25, 24, 30, 10)).toBe(1)
    expect(adxVote(25, 26, 30, 10)).toBe(0) // +DI leads but ADX is fading
    expect(adxVote(18, 17, 30, 10)).toBe(0) // under 20
    expect(adxVote(25, 26, 10, 30)).toBe(-1)
    expect(adxVote(25, 24, 10, 30)).toBe(0)
  })
  it('Ichimoku votes on the documented line order (close > conversion > base > lead A > lead B)', () => {
    expect(ichimokuVote(105, 104, 103, 102, 101)).toBe(1)
    expect(ichimokuVote(95, 96, 97, 98, 99)).toBe(-1)
    // Above the cloud but the conversion sits under the base: no vote.
    expect(ichimokuVote(105, 103, 104, 102, 101)).toBe(0)
    // A straight rise, bar 89 of 90 (hand-worked): conversion (189+181)/2 =
    // 185, base (189+164)/2 = 176.5, the cloud drawn here is bar 64's: lead A
    // avg(160, 151.5) = 155.75, lead B (164+113)/2 = 138.5 → a buy.
    const up = flat(Array.from({ length: 90 }, (_, i) => 100 + i))
    const ich = ichimoku(up, 9, 26, 52, 26)
    expect([ich.conversion[89], ich.base[89], ich.spanA[89], ich.spanB[89]]).toEqual([185, 176.5, 155.75, 138.5])
    expect(ichimokuVote(up[89].c, 185, 176.5, 155.75, 138.5)).toBe(1)
  })
  it('the moving averages vote buy on a straight rise, sell on a fall', () => {
    // 15 MA votes; the HMA has no lag on a line, so it sits on the price
    // (to rounding) and may abstain: 14 or 15 votes of the 15.
    const up = flat(Array.from({ length: 260 }, (_, i) => 100 + i))
    const r = technicalRatings(up)
    expect(r.ma[259] as number).toBeGreaterThanOrEqual(14 / 15 - 1e-9)
    expect(r.code[259] as number).toBeGreaterThanOrEqual(3)
    const dn = flat(Array.from({ length: 260 }, (_, i) => 400 - i))
    const d = technicalRatings(dn)
    expect(d.ma[259] as number).toBeLessThanOrEqual(-14 / 15 + 1e-9)
    expect(d.code[259] as number).toBeLessThanOrEqual(1)
    expect(r.total[0]).toBeNull()
  })
})

describe('candlestick patterns', () => {
  // 20 plain white bars of body 2 give the 14-bar average body; "no
  // detection" switches the trend filter off so a pattern needs no SMA 50.
  const plain = Array.from({ length: 20 }, () => [100, 103, 99, 102])
  const code = (label: string) => CANDLE_LABELS.indexOf(label)
  it('hammer: a small body at the top with a lower shadow twice its size', () => {
    const c = bars([...plain, [100.5, 101, 98, 101]])
    const p = candlePatterns(c, 2)
    expect(p.code[20]).toBe(code('Hammer'))
    expect(p.bull[20]).toBe(98)
    expect(p.bear[20]).toBeNull()
  })
  it('bullish engulfing: a long white body around the small black one before it', () => {
    const c = bars([...plain, [101, 101.5, 99.5, 100], [99.5, 103.5, 99, 103]])
    const p = candlePatterns(c, 2)
    expect(p.code[21]).toBe(code('Bull Engulfing'))
    expect(p.bull[21]).toBe(99)
  })
  it('a doji is neutral and marked at the high', () => {
    const c = bars([...plain, [100, 101, 99, 100]])
    const p = candlePatterns(c, 2)
    expect(p.code[20]).toBe(code('Doji'))
    expect(p.neutral[20]).toBe(101)
  })
  it('the SMA 50 trend rule silences a bullish pattern above the average', () => {
    // Rising bars with a hammer at the end: the close is above SMA 50, so no down-trend.
    const rows = Array.from({ length: 60 }, (_, i) => [100 + i, 103 + i, 99 + i, 102 + i])
    const c = bars([...rows, [160.5, 161, 158, 161]])
    expect(candlePatterns(c, 0).code[60]).not.toBe(code('Hammer'))
    expect(candlePatterns(c, 2).code[60]).toBe(code('Hammer'))
  })
})

describe('external series', () => {
  it('each bar takes the newest sample at or before its close', () => {
    const c = bars([
      [1, 1, 1, 1],
      [1, 1, 1, 1],
      [1, 1, 1, 1],
    ])
    expect(alignExt(c, { t: [T0 + H / 2, T0 + 2.5 * H], v: [1, 2] })).toEqual([1, 1, 2])
    expect(alignExt(c, { t: [T0 + 1.5 * H], v: [9] })).toEqual([null, 9, 9])
    expect(alignExt(c, null)).toEqual([null, null, null])
  })
  it('OI period is the largest that fits the bar, Bybit skipping the ones it lacks', () => {
    expect(oiPeriod(60_000)).toEqual([300_000, '5m'])
    expect(oiPeriod(H)).toEqual([H, '1h'])
    expect(oiPeriod(2 * H)).toEqual([2 * H, '2h'])
    expect(oiPeriod(2 * H, true)).toEqual([H, '1h'])
    expect(oiPeriod(7 * 24 * H)).toEqual([24 * H, '1d'])
  })
  it('samples sort, dedupe and drop junk', () => {
    expect(toExtSeries([{ t: 3, v: 30 }, { t: 1, v: 10 }, { t: 3, v: 31 }, { t: 2, v: NaN }])).toEqual({ t: [1, 3], v: [10, 31] })
  })
})

describe('volume profile ranges and TPO', () => {
  it('periodic: one range per week / month, keyed like the VWAP anchors', () => {
    // 72 hourly bars from Saturday 2025-01-04: Sat + Sun, then Monday's week.
    const t = Array.from({ length: 72 }, (_, i) => Date.UTC(2025, 0, 4) + i * H)
    expect(profileRanges(t, 3, null, 0, { period: 1 })).toEqual([
      [0, 47],
      [48, 71],
    ])
    expect(profileRanges(t, 3, null, 0, { period: 0 })).toEqual([
      [0, 23],
      [24, 47],
      [48, 71],
    ])
    const m = Array.from({ length: 4 }, (_, i) => Date.UTC(2025, 0, 30) + i * 24 * H)
    expect(profileRanges(m, 3, null, 0, { period: 2 })).toEqual([
      [0, 1],
      [2, 3],
    ])
  })
  it('auto anchor: from the extreme on screen to the newest bar', () => {
    const t = Array.from({ length: 10 }, (_, i) => T0 + i * H)
    const b = t.map((_, i) => ({ h: 101 + (i === 5 ? 5 : 0), l: 99 - (i === 2 ? 5 : 0), v: i === 7 ? 50 : 1 }))
    expect(profileRanges(t, 4, { from: 0, to: 9 }, 0, { anchorBy: 0, bars: b })).toEqual([[5, 9]])
    expect(profileRanges(t, 4, { from: 0, to: 9 }, 0, { anchorBy: 1, bars: b })).toEqual([[2, 9]])
    expect(profileRanges(t, 4, { from: 0, to: 9 }, 0, { anchorBy: 2, bars: b })).toEqual([[7, 9]])
    // Only the bars on screen compete for the anchor.
    expect(profileRanges(t, 4, { from: 6, to: 9 }, 0, { anchorBy: 0, bars: b })).toEqual([[6, 9]])
  })
  it('TPO counts the bars through each row, not their volume', () => {
    const c = bars([
      [100, 102, 100, 101, 1000],
      [103, 104, 103, 104, 1],
    ])
    // 8 rows (the minimum) of 0.5: the first bar spans rows 0–4, the second 6–7.
    const p = buildTpoProfile(c, 8, 0.7)!
    expect(p.buckets).toEqual([1, 1, 1, 1, 1, 0, 1, 1])
    expect(p.totalVol).toBe(7)
    // Both bars closed up, so every row is "buy" time.
    expect(p.buy).toEqual(p.buckets)
  })
})
