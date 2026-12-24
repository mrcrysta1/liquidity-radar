// LiqMapPanel: the estimate card goes loading → data → error without
// throwing; the live feed hook is mocked so no socket is opened.
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({ fetchMapData: vi.fn() }))
vi.mock('../../../features/pro/liqmap/api', () => api)

const live = vi.hoisted(() => ({
  snap: {
    book: { binance: new Map(), bybit: new Map(), okx: new Map() },
    tape: [],
    big: null,
    since: 1_700_000_000_000,
    status: { binance: 'open', bybit: 'connecting', okx: 'unavailable' },
    bybitSyms: ['BTCUSDT'],
    now: 1_700_000_060_000,
    version: 1,
  },
}))
vi.mock('../../../features/pro/liqmap/liveFeed', () => ({ useLiveLiqs: () => live.snap }))

import { LiqMapPanel } from './index'

function mapData() {
  const t0 = 1_700_000_000_000
  const candles = Array.from({ length: 30 }, (_, i) => {
    const c = 100 + Math.sin(i / 3) * 5
    return { t: t0 + i * 900_000, h: c + 1, l: c - 1, c }
  })
  const oi = candles.map((k, i) => ({ t: k.t, coins: 1000 + i * 10 }))
  const longShare = new Map(candles.map((k) => [k.t, 0.55]))
  return { candles, oi, longShare, split: 'taker' as const, price: candles[candles.length - 1].c, oiUsd: 1.3e5 }
}

describe('LiqMapPanel', () => {
  beforeEach(() => {
    api.fetchMapData.mockReset()
  })

  it('shows loading until the first answer, with the live card already up', () => {
    api.fetchMapData.mockReturnValue(new Promise(() => {}))
    render(<LiqMapPanel />)
    expect(screen.getByText('Loading BTC…')).toBeInTheDocument()
    expect(screen.getByText(/Liquidation map · BTC/)).toBeInTheDocument()
    expect(api.fetchMapData).toHaveBeenCalledWith('BTC', '15m')
  })

  it('renders the estimate from the data', async () => {
    api.fetchMapData.mockResolvedValue(mapData())
    render(<LiqMapPanel />)
    expect(await screen.findByText(/^Updated /)).toBeInTheDocument()
    expect(screen.getByText('Estimated in range')).toBeInTheDocument()
    expect(screen.getByText(/OI \$130\.0K/)).toBeInTheDocument()
    expect(screen.getByText(/taker buy\/sell volume/)).toBeInTheDocument()
  })

  it('Binance down: an error line, no crash', async () => {
    api.fetchMapData.mockRejectedValue(new Error('HTTP 451'))
    render(<LiqMapPanel />)
    expect(await screen.findByText("Couldn't load BTC from Binance futures — retrying")).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
