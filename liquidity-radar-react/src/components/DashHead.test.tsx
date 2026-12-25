// DashHead: the one page heading — name, sub and an optional right slot.
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { DashHead } from './DashHead'

describe('DashHead', () => {
  it('renders the name as the page heading with its sub line', () => {
    render(<DashHead zone="chart" name="Signals" sub="Live scanner" />)
    expect(screen.getByRole('heading', { level: 2, name: 'Signals' })).toBeInTheDocument()
    expect(screen.getByText('Live scanner')).toHaveClass('dash-sub')
    // No right slot requested: nothing is rendered for it.
    expect(document.querySelector('.dash-right')).toBeNull()
  })

  it('places the right slot and a custom icon', () => {
    render(
      <DashHead
        name="Bubbles"
        sub="Every coin"
        icon={<svg data-testid="own-icon" />}
        right={<span data-testid="stat">3 now</span>}
      />,
    )
    expect(screen.getByTestId('stat').closest('.dash-right')).not.toBeNull()
    expect(screen.getByTestId('own-icon').closest('.dash-ico')).not.toBeNull()
  })
})
