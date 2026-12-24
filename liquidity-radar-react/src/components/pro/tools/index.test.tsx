// ToolsPanel: the calculators and the journal render with no network at all
// (the only market input is the store's live price, absent here).
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ToolsPanel } from './index'

describe('ToolsPanel', () => {
  it('renders the four calculators and the journal without fetching', () => {
    render(<ToolsPanel />)
    expect(screen.getByText('Position size')).toBeInTheDocument()
    expect(screen.getByText('Liquidation price')).toBeInTheDocument()
    expect(screen.getByText('PnL / ROE')).toBeInTheDocument()
    expect(screen.getByText('Funding cost')).toBeInTheDocument()
    expect(screen.getByText('Trade journal')).toBeInTheDocument()
    expect(fetch).not.toHaveBeenCalled()
  })
})
