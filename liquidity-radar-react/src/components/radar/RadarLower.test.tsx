// The direction model card's headline follows the holdout evidence: a model
// that does not beat always-guessing shows "No edge", never a LONG/SHORT call;
// one with an edge shows its calibrated P(up) for the stated horizon. The
// card is the headline only: the evidence table and the rule checklist are on
// the Neural Net page, which "Details →" opens.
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
    // One-line holdout summary; the full evidence table lives on the Neural Net page.
    expect(c).toHaveTextContent('Holdout accuracy 47.1% on 119 bars vs 65.5% always-guessing — no edge beyond chance')
    expect(c).toHaveTextContent('next 3 bars on 15m')
    expect(c).not.toHaveTextContent('Rule checklist')
    expect(c).not.toHaveTextContent('ECE')
    expect(within(c).getByRole('button', { name: 'Details →' })).toBeInTheDocument()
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
