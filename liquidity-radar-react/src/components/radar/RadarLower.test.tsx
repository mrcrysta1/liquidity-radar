// The direction model card's headline follows the holdout evidence: a model
// that does not beat always-guessing shows "No edge", never a LONG/SHORT call;
// one with an edge shows its calibrated P(up) for the stated horizon. The rule
// checklist is labelled as separate from the model.
import { render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../features/home/homeData', () => ({
  RANGES: ['1D', '1W', '1M', '3M', '1Y'],
  getGlobal: () => null,
  getFgHistory: () => [],
  getSeries: () => [],
  refreshGlobal: () => Promise.resolve(),
  refreshFgHistory: () => Promise.resolve(),
  refreshSeries: () => Promise.resolve(),
}))
vi.mock('../../features/charts/chartHost', () => ({ placeChartForTab: vi.fn() }))
vi.mock('../../features/analysis/insights', () => ({
  pivots: () => null,
  evidence: () => [
    { ok: false, text: 'Price below EMA20' },
    { ok: true, text: 'RSI not overbought' },
  ],
}))
const ml = vi.hoisted(() => ({ state: null as unknown }))
vi.mock('../../features/ml/store', () => ({
  getMLState: () => ml.state,
  onMLChange: () => () => {},
  trainForSymbol: vi.fn(),
}))

import { RadarLower } from './RadarViews'

const trained = (over: Record<string, unknown>) => ({
  backtestAccuracy: 0.471,
  backtestN: 119,
  baselineAccuracy: 0.655,
  backtestBrier: 0.262,
  baseRateBrier: 0.241,
  trainedAt: Date.UTC(2026, 11, 13, 9),
  symbol: 'BTCUSDT',
  tf: '15m',
  horizon: 3,
  calibration: null,
  ece: 0.08,
  reliability: [],
  holdoutFrom: Date.UTC(2026, 11, 12),
  holdoutTo: Date.UTC(2026, 11, 13),
  bars: 499,
  ...over,
})
const card = () => screen.getByRole('region', { name: 'My Direction Model' })

describe('My Direction Model', () => {
  beforeEach(() => {
    ml.state = null
  })

  it('shows No edge (no AI-signal tag, no LONG gauge) when the holdout loses to always-guessing', () => {
    ml.state = {
      status: 'ready',
      symbol: 'BTCUSDT',
      tf: '15m',
      trained: trained({}),
      prediction: { direction: 'up', confidence: 0.8 },
    }
    render(<RadarLower />)
    const c = card()
    expect(c).toHaveTextContent('No edge')
    expect(c).not.toHaveTextContent('AI Signal Active')
    expect(c).not.toHaveTextContent('LONG')
    const ring = c.querySelector('.rd-dm-ring.neutral')
    expect(ring).not.toBeNull()
    // no probability in the ring: in the No-edge state a number reads like a call
    expect(ring).not.toHaveTextContent('P(UP)')
    expect(ring).not.toHaveTextContent(/\d+%/)
    expect(ring).toHaveTextContent('—')
    expect(ring).toHaveTextContent('holdout accuracy does not beat always-guessing')
    expect(c).toHaveTextContent('47.1% vs 65.5% always-guess · n=119')
    expect(c).toHaveTextContent('ECE 8.0% on the holdout')
    expect(c).toHaveTextContent('Last trained')
    expect(c).toHaveTextContent('0.262 vs 0.241 base rate')
    expect(c).toHaveTextContent('no edge beyond chance')
    expect(c).toHaveTextContent('next 3 bars on 15m')
    const rules = within(c).getByRole('heading', { name: 'Rule checklist' })
    expect(rules.parentElement).toHaveTextContent("not the model's reasons")
  })

  it('shows the calibrated P(up) for the horizon when the model has an edge', () => {
    ml.state = {
      status: 'ready',
      symbol: 'BTCUSDT',
      tf: '15m',
      trained: trained({ backtestAccuracy: 0.68, baselineAccuracy: 0.52, backtestN: 200, backtestBrier: 0.22, baseRateBrier: 0.25 }),
      prediction: { direction: 'up', confidence: 0.64 },
    }
    render(<RadarLower />)
    const c = card()
    expect(c).toHaveTextContent('Edge on holdout')
    expect(c).toHaveTextContent('P(UP)')
    expect(c).toHaveTextContent('64.0% up')
    expect(c.querySelector('.rd-gauge-val')).toHaveTextContent('64%')
    expect(c.querySelector('.rd-dm-ring.up')).not.toBeNull()
  })
})
