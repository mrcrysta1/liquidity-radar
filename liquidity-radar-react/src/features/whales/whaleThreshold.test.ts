// The data-driven whale threshold: top 0.5% of the coin's own taker orders,
// rounded to a clean figure, never under the coin's floor.
import { describe, expect, it } from 'vitest'
import {
  WHALE_MIN_SAMPLE,
  baseAsset,
  cleanThreshold,
  coinFloor,
  dataThreshold,
  flooredAuto,
  quantile,
} from './whaleMath'

/** n orders whose notional rises linearly from 1 to `top` dollars. */
const ramp = (n: number, top: number) => Array.from({ length: n }, (_, i) => ((i + 1) / n) * top)

describe('quantile', () => {
  it('uses nearest rank on a sorted copy and ignores non-finite values', () => {
    const v = [5, 1, 4, 2, 3, NaN, Infinity]
    expect(quantile(v, 0.5)).toBe(3)
    expect(quantile(v, 1)).toBe(5)
    expect(quantile(v, 0)).toBe(1)
    expect(v[0]).toBe(5) // input untouched
    expect(quantile([], 0.9)).toBeNaN()
  })
  it('finds the top 0.5% cut of a ramp', () => {
    expect(quantile(ramp(1000, 1000), 0.995)).toBe(995)
  })
})

describe('cleanThreshold', () => {
  it('rounds to the nearest step of the 1 / 2.5 / 5 ladder', () => {
    expect(cleanThreshold(53_310)).toBe(50_000)
    expect(cleanThreshold(31_511)).toBe(25_000)
    expect(cleanThreshold(38_000)).toBe(50_000)
    expect(cleanThreshold(65_808)).toBe(50_000)
    expect(cleanThreshold(80_000)).toBe(100_000)
    expect(cleanThreshold(14_000)).toBe(10_000)
    expect(cleanThreshold(180_000)).toBe(250_000)
    expect(cleanThreshold(0)).toBe(0)
    expect(cleanThreshold(NaN)).toBe(0)
  })
})

describe('coin floors', () => {
  it('reads the base asset of a pair', () => {
    expect(baseAsset('ETHUSDT')).toBe('ETH')
    expect(baseAsset('solusdc')).toBe('SOL')
    expect(baseAsset('BTCFDUSD')).toBe('BTC')
  })
  it('BTC $50K, ETH $25K, majors $15K, others $10K', () => {
    expect(coinFloor('BTCUSDT')).toBe(50_000)
    expect(coinFloor('ETHUSDT')).toBe(25_000)
    expect(coinFloor('SOLUSDT')).toBe(15_000)
    expect(coinFloor('XRPUSDT')).toBe(15_000)
    expect(coinFloor('PEPEUSDT')).toBe(10_000)
  })
})

describe('dataThreshold', () => {
  it('takes the top 0.5% of orders, rounded clean', () => {
    // 2000 orders up to $10M: the 99.5th percentile is $9.95M → capped at $1M
    expect(dataThreshold(ramp(2000, 10_000_000), 'ETHUSDT')).toBe(1_000_000)
    // up to $107K on a ramp → p99.5 ≈ $106K → $100K
    expect(dataThreshold(ramp(2000, 107_000), 'ETHUSDT')).toBe(100_000)
    // SOL p99.5 ≈ $31.5K → $25K
    expect(dataThreshold(ramp(2000, 31_660), 'SOLUSDT')).toBe(25_000)
  })
  it('never goes below the coin floor', () => {
    const small = ramp(5000, 12_000) // p99.5 ≈ $11.9K → $10K
    expect(dataThreshold(small, 'BTCUSDT')).toBe(50_000)
    expect(dataThreshold(small, 'ETHUSDT')).toBe(25_000)
    expect(dataThreshold(small, 'SOLUSDT')).toBe(15_000)
    expect(dataThreshold(small, 'PEPEUSDT')).toBe(10_000)
  })
  it('falls back (under the floor rule) when the sample is too thin', () => {
    const thin = ramp(WHALE_MIN_SAMPLE - 1, 10_000_000)
    expect(dataThreshold(thin, 'ETHUSDT', 10_000)).toBe(25_000)
    expect(dataThreshold(thin, 'ETHUSDT', 100_000)).toBe(100_000)
    expect(dataThreshold([], 'BTCUSDT')).toBe(50_000)
  })
  it('leaves BTC on its 24h-volume default', () => {
    expect(dataThreshold(ramp(5000, 12_000), 'BTCUSDT', 100_000)).toBe(100_000)
    expect(dataThreshold(ramp(5000, 10_000_000), 'BTCUSDT', 100_000)).toBe(100_000)
    expect(flooredAuto(30_000, 'BTCUSDT')).toBe(30_000)
    expect(flooredAuto(10_000, 'ETHUSDT')).toBe(25_000)
    expect(flooredAuto(0, 'ETHUSDT')).toBe(0)
  })
})
