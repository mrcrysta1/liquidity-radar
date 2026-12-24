// Journal: the exchange-CSV import flow end to end in jsdom — pick a file,
// preview the grouped round trips with duplicates flagged, confirm, and see
// the trades and the new stats. Nothing is fetched.
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { JOURNAL_KEY, loadTrades } from '../../../features/pro/tools/journal'
import { Journal } from './Journal'

const CSV = `Date(UTC),Symbol,Side,Price,Quantity,Amount,Fee,Realized Profit
2026-12-01 10:00:00,BTCUSDT,BUY,100000,0.01,1000,-0.4,0
2026-12-01 12:30:00,BTCUSDT,SELL,101000,0.01,1010,-0.404,10
2026-12-03 08:00:00,ETHUSDT,SELL,3000,1,3000,-1.2,0
2026-12-03 09:00:00,ETHUSDT,BUY,2900,1,2900,-1.16,100
`

const pick = (text: string, name = 'trades.csv') => {
  const input = screen.getByTestId('journal-csv') as HTMLInputElement
  fireEvent.change(input, { target: { files: [new File([text], name, { type: 'text/csv' })] } })
}

describe('Journal CSV import', () => {
  afterEach(() => localStorage.removeItem(JOURNAL_KEY))

  it('previews grouped trades, imports them, then flags a re-import as duplicates', async () => {
    render(<Journal />)
    expect(screen.getByText('Import exchange CSV')).toBeInTheDocument()
    pick(CSV)
    await screen.findByText(/Import preview — trades.csv \(Binance fills\)/)
    expect(screen.getByText(/4 rows → 2 trades/)).toBeInTheDocument()
    expect(screen.getByText(/not uploaded anywhere/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Import 2 trades' }))
    await screen.findByText('Imported 2 trades from Binance.')
    expect(loadTrades()).toHaveLength(2)
    expect(loadTrades()[0]).toMatchObject({ symbol: 'BTCUSDT', side: 'long', entry: 100000, exit: 101000, size: 0.01 })
    expect(loadTrades()[0].exitDate).toBeTruthy()
    // Stats that need an exit time now have one.
    expect(screen.getByText(/Avg hold \(2 with exit time\)/)).toBeInTheDocument()
    expect(screen.getByText('By symbol')).toBeInTheDocument()
    expect(screen.getByText(/Longest win \/ loss streak/)).toBeInTheDocument()

    // Same file again: both rows are duplicates and skipped by default.
    pick(CSV)
    await screen.findByText(/2 already in the journal/)
    expect(screen.getByRole('button', { name: 'Import 0 trades' })).toBeDisabled()
    fireEvent.click(screen.getByLabelText(/Skip duplicates/))
    expect(screen.getByRole('button', { name: 'Import 2 trades' })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByText(/Import preview/)).not.toBeInTheDocument())
    expect(loadTrades()).toHaveLength(2)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('explains an unknown file instead of importing it', async () => {
    render(<Journal />)
    pick('a,b\n1,2\n', 'other.csv')
    await screen.findByText(/Couldn't import: Unrecognised columns/)
    expect(loadTrades()).toHaveLength(0)
  })
})
