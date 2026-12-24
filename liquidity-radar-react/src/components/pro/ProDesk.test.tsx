// ProDesk: the tab strip follows the WAI-ARIA tabs pattern, the section (and
// coin) come from /pro/<section>?coin=… on mount, the address follows the
// section, and "Copy link" writes that address. Sections are stubbed.
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./sections', () => ({
  PRO_SECTIONS: [
    { id: 'one', label: 'One', sub: 'First section', load: () => Promise.resolve(() => <div>Body one</div>) },
    { id: 'two', label: 'Two', sub: 'Second section', load: () => Promise.resolve(() => <div>Body two</div>) },
    { id: 'three', label: 'Three', sub: 'Third section', load: () => Promise.resolve(() => <div>Body three</div>) },
  ],
}))

const tabApi = vi.hoisted(() => ({ active: 'pro', listeners: [] as Array<(t: string) => void> }))
vi.mock('../../features/actions/userActions', () => ({
  getActiveTab: () => tabApi.active,
  subscribeActiveTab: (fn: (t: string) => void) => {
    tabApi.listeners.push(fn)
    return () => {
      tabApi.listeners.splice(tabApi.listeners.indexOf(fn), 1)
    }
  },
}))

import { ProDesk } from './ProDesk'
import { getRouteCoin, setRouteCoin } from '../../features/pro/shared/proRoute'

const go = (path: string) => window.history.replaceState(null, '', path)
const here = () => location.pathname + location.search
const switchTab = (t: string) => {
  tabApi.active = t
  tabApi.listeners.slice().forEach((fn) => fn(t))
}

describe('ProDesk', () => {
  beforeEach(() => {
    tabApi.active = 'pro'
    tabApi.listeners.length = 0
    setRouteCoin(null)
    go('/pro')
  })
  afterEach(() => go('/'))

  it('marks the strip up as tabs with a roving tabindex and a labelled panel', async () => {
    render(<ProDesk />)
    const tabs = screen.getAllByRole('tab')
    expect(tabs.map((t) => t.textContent)).toEqual(['One', 'Two', 'Three'])
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true')
    expect(tabs[0]).toHaveAttribute('tabindex', '0')
    expect(tabs[1]).toHaveAttribute('tabindex', '-1')
    const panel = screen.getByRole('tabpanel')
    expect(panel.id).toBe(tabs[0].getAttribute('aria-controls'))
    expect(panel).toHaveAttribute('aria-labelledby', tabs[0].id)
    expect(await screen.findByText('Body one')).toBeInTheDocument()
  })

  it('moves focus with the arrows, Home and End, and opens a section on click only', () => {
    render(<ProDesk />)
    const tabs = screen.getAllByRole('tab')
    const list = screen.getByRole('tablist')
    tabs[0].focus()
    fireEvent.keyDown(list, { key: 'ArrowRight' })
    expect(document.activeElement).toBe(tabs[1])
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true') // focus alone does not open
    fireEvent.keyDown(list, { key: 'ArrowLeft' })
    fireEvent.keyDown(list, { key: 'ArrowLeft' })
    expect(document.activeElement).toBe(tabs[2]) // wraps
    fireEvent.keyDown(list, { key: 'Home' })
    expect(document.activeElement).toBe(tabs[0])
    fireEvent.keyDown(list, { key: 'End' })
    expect(document.activeElement).toBe(tabs[2])
    fireEvent.click(tabs[2])
    expect(tabs[2]).toHaveAttribute('aria-selected', 'true')
    expect(tabs[2]).toHaveAttribute('tabindex', '0')
    expect(tabs[0]).toHaveAttribute('tabindex', '-1')
  })

  it('opens the section the address names and takes its coin', async () => {
    go('/pro/two?coin=ethusdt')
    render(<ProDesk />)
    expect(screen.getByRole('tab', { name: 'Two' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText('Second section')).toBeInTheDocument()
    expect(getRouteCoin()).toBe('ETH')
    expect(await screen.findByText('Body two')).toBeInTheDocument()
    expect(here()).toBe('/pro/two?coin=ETH')
  })

  it('falls back to the first section for /pro or an unknown slug', () => {
    go('/pro/nope')
    render(<ProDesk />)
    expect(screen.getByRole('tab', { name: 'One' })).toHaveAttribute('aria-selected', 'true')
    expect(here()).toBe('/pro/one')
  })

  it('keeps the address on the section and coin, and clears it when the tab is left', () => {
    render(<ProDesk />)
    expect(here()).toBe('/pro/one')
    fireEvent.click(screen.getByRole('tab', { name: 'Three' }))
    expect(here()).toBe('/pro/three')
    act(() => setRouteCoin('SOL'))
    expect(here()).toBe('/pro/three?coin=SOL')
    act(() => switchTab('radar'))
    expect(here()).toBe('/')
    // A path the desk does not own is never rewritten.
    go('/c/BTC')
    act(() => switchTab('home'))
    expect(here()).toBe('/c/BTC')
    act(() => switchTab('pro'))
    expect(here()).toBe('/pro/three?coin=SOL')
  })

  it('copies the section link and says so', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    setRouteCoin('ETH')
    render(<ProDesk />)
    fireEvent.click(screen.getByRole('button', { name: 'Copy link to this section' }))
    expect(writeText).toHaveBeenCalledWith(location.origin + '/pro/one?coin=ETH')
    expect(await screen.findByText('Copied')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Copied')
  })
})
