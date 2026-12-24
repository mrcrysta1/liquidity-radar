// OptionsPanel: loading → analytics → error without throwing; Deribit is
// mocked with a tiny book parsed by the real optionsMath.
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({ fetchOptionsSnapshot: vi.fn(), fetchVolSnapshot: vi.fn() }))
vi.mock('../../../features/pro/options/deribit', () => api)

import { parseBookSummary } from '../../../features/pro/options/optionsMath'
import { OptionsPanel } from './index'

// Expiries in 2027 so they are still in the future whenever this runs.
const book = parseBookSummary(
  [90_000, 100_000, 110_000].flatMap((k) =>
    ['C', 'P'].map((t) => ({
      instrument_name: `BTC-25JUN27-${k}-${t}`,
      open_interest: t === 'C' ? 120 : 80,
      volume: 10,
      mark_iv: 55 + (k - 100_000) / 10_000,
      underlying_price: 96_000,
    })),
  ),
)

describe('OptionsPanel', () => {
  beforeEach(() => {
    api.fetchOptionsSnapshot.mockReset()
    api.fetchVolSnapshot.mockReset()
  })

  it('shows loading until the book arrives', () => {
    api.fetchOptionsSnapshot.mockReturnValue(new Promise(() => {}))
    api.fetchVolSnapshot.mockReturnValue(new Promise(() => {}))
    render(<OptionsPanel />)
    expect(screen.getByText('Loading Deribit BTC options…')).toBeInTheDocument()
    expect(api.fetchOptionsSnapshot).toHaveBeenCalledWith('BTC')
  })

  it('renders max pain, ratios and charts from the book; DVOL failing alone is a badge', async () => {
    api.fetchOptionsSnapshot.mockResolvedValue({ currency: 'BTC', rows: book, spot: 95_000, fetchedAt: Date.now() })
    api.fetchVolSnapshot.mockRejectedValue(new Error('HTTP 500'))
    render(<OptionsPanel />)
    expect(await screen.findByText(/Max pain · 25JUN27/)).toBeInTheDocument()
    expect(screen.getByText('$95,000')).toBeInTheDocument()
    expect(screen.getByText('Put/Call OI · all expiries')).toBeInTheDocument()
    expect(await screen.findByText("Couldn't load DVOL / realised vol — retrying")).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Open interest by strike' })).toBeInTheDocument()
  })

  it('Deribit down: an error line, no crash', async () => {
    api.fetchOptionsSnapshot.mockRejectedValue(new Error('HTTP 451'))
    api.fetchVolSnapshot.mockRejectedValue(new Error('HTTP 451'))
    render(<OptionsPanel />)
    expect(await screen.findByText("Couldn't load Deribit BTC options — retrying")).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
