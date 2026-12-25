// Sidebar + the real switchTab: the rail and the phone bar carry `.tab-btn`
// / `data-tab` buttons the engine and the keyboard map rely on; the active
// highlight follows the tab pub/sub, and switchTab itself toggles the
// `.tab-section.active` class the sections are shown by.
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The chart card hop between tabs (and the re-measure after the rail moves)
// needs the chart modules; not under test here.
vi.mock('../features/charts/chartHost', () => ({
  placeChartForTab: vi.fn(),
  resizeHostedChart: vi.fn(),
}))

import { getActiveTab, switchTab } from '../features/actions/userActions'
import { placeChartForTab, resizeHostedChart } from '../features/charts/chartHost'
import { getNavMode, setNavMode } from '../features/nav/navState'
import { state } from '../services/store'
import { NavToggle, Sidebar } from './Sidebar'

const TABS = [
  'home',
  'radar',
  'multichart',
  'signals',
  'screener',
  'market',
  'bubbles',
  'analysis',
  'news',
  'neuralnet',
  'selflearn',
  'pro',
  'settings',
]

/** The sections the engine toggles; the Shell renders these in the real app. */
function mountSections(): HTMLElement {
  const main = document.createElement('main')
  for (const id of TABS) {
    const s = document.createElement('section')
    s.className = 'tab-section' + (id === 'home' ? ' active' : '')
    s.id = 'tab-' + id
    main.appendChild(s)
  }
  document.body.appendChild(main)
  return main
}

const rail = () => document.querySelector('aside.sidenav') as HTMLElement
const railBtn = (tab: string) =>
  rail().querySelector(`.tab-btn[data-tab="${tab}"]`) as HTMLButtonElement
const activeSections = () => [...document.querySelectorAll('.tab-section.active')].map((s) => s.id)

describe('Sidebar', () => {
  beforeEach(() => {
    act(() => switchTab('home'))
  })
  afterEach(() => {
    act(() => switchTab('home'))
    act(() => setNavMode('open'))
  })

  it('renders every section as a rail button with data-tab, grouped with labels', () => {
    render(<Sidebar />)
    const btns = [...rail().querySelectorAll('.tab-btn')] as HTMLElement[]
    expect(btns.map((b) => b.dataset.tab).sort()).toEqual([...TABS].sort())
    expect(rail().querySelectorAll('.sidenav-group-label')).toHaveLength(4)
    expect(within(rail()).getByLabelText('Dashboard tab')).toBeInTheDocument()
    expect(within(rail()).getByLabelText('Self Learning tab')).toBeInTheDocument()
    // Keyboard hints are shown for the tabs that have one.
    expect(railBtn('home').querySelector('.sidenav-key')).toHaveTextContent('H')
    expect(railBtn('settings').querySelector('.sidenav-key')).toBeNull()
  })

  it('phone bar carries the four primary tabs plus More', () => {
    render(<Sidebar />)
    const bar = screen.getByRole('navigation', { name: 'Primary' })
    const quick = [...bar.querySelectorAll('.tab-btn')] as HTMLElement[]
    expect(quick.map((b) => b.dataset.tab)).toEqual(['home', 'radar', 'multichart', 'signals'])
    expect(within(bar).getByRole('button', { name: 'More sections' })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
  })

  it('highlights the active tab on mount and follows switchTab', () => {
    render(<Sidebar />)
    expect(railBtn('home')).toHaveClass('active')
    expect(railBtn('radar')).not.toHaveAttribute('aria-current')
    expect(railBtn('radar')).not.toHaveClass('active')
    const bar = screen.getByRole('navigation', { name: 'Primary' })
    expect(bar.querySelector('.tab-btn[data-tab="home"]')).toHaveAttribute('aria-current', 'page')

    act(() => switchTab('signals'))
    expect(getActiveTab()).toBe('signals')
    expect(railBtn('signals')).toHaveClass('active')
    expect(railBtn('home')).not.toHaveClass('active')
    expect(document.querySelectorAll('.tab-btn.active')).toHaveLength(2) // rail + phone bar
    expect(bar.querySelector('.tab-btn[data-tab="signals"]')).toHaveAttribute(
      'aria-current',
      'page',
    )
  })

  it('clicking a rail button switches the tab, the sections and the app state', () => {
    mountSections()
    render(<Sidebar />)
    expect(activeSections()).toEqual(['tab-home'])
    fireEvent.click(railBtn('analysis'))
    expect(getActiveTab()).toBe('analysis')
    expect(state.tab).toBe('analysis')
    expect(activeSections()).toEqual(['tab-analysis'])
    expect(railBtn('analysis')).toHaveClass('active')
    expect(placeChartForTab).toHaveBeenCalledWith('analysis')
    fireEvent.click(railBtn('news'))
    expect(activeSections()).toEqual(['tab-news'])
    expect(rail().querySelectorAll('.tab-btn[aria-current="page"]')).toHaveLength(1)
    expect(railBtn('news')).toHaveAttribute('aria-current', 'page')
  })

  it('switchTab tolerates a tab with no section and keeps buttons consistent', () => {
    mountSections()
    render(<Sidebar />)
    act(() => switchTab('nope'))
    expect(activeSections()).toEqual([])
    expect(document.querySelectorAll('.tab-btn.active')).toHaveLength(0)
  })

  it('collapse toggle is remembered and mirrored on <body>', () => {
    render(<Sidebar />)
    const btn = screen.getByRole('button', { name: 'Collapse navigation' })
    expect(document.body).not.toHaveClass('nav-collapsed')
    fireEvent.click(btn)
    expect(document.body).toHaveClass('nav-collapsed')
    expect(localStorage.getItem('lr-navCollapsed')).toBe('1')
    expect(screen.getByRole('button', { name: 'Expand navigation' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Expand navigation' }))
    expect(document.body).not.toHaveClass('nav-collapsed')
    expect(localStorage.getItem('lr-navCollapsed')).toBe('0')
  })

  it('starts collapsed when the stored flag says so', () => {
    localStorage.setItem('lr-navCollapsed', '1')
    render(<Sidebar />)
    expect(document.body).toHaveClass('nav-collapsed')
    expect(getNavMode()).toBe('rail')
    expect(screen.getByRole('button', { name: 'Expand navigation' })).toBeInTheDocument()
  })

  it('starts hidden from the new key and the hamburger brings the rail back', () => {
    localStorage.setItem('lr-nav', 'hidden')
    render(
      <>
        <NavToggle />
        <Sidebar />
      </>,
    )
    expect(document.body).toHaveClass('nav-hidden')
    expect(rail()).toHaveAttribute('id', 'sidenav')
    const ham = screen.getByRole('button', { name: 'Show navigation' })
    expect(ham).toHaveAttribute('aria-expanded', 'false')
    expect(ham).toHaveAttribute('aria-controls', 'sidenav')
    fireEvent.click(ham)
    expect(document.body).not.toHaveClass('nav-hidden')
    expect(getNavMode()).toBe('open')
    expect(localStorage.getItem('lr-nav')).toBe('open')
    expect(screen.getByRole('button', { name: 'Hide navigation' })).toHaveAttribute('aria-expanded', 'true')
  })

  it('hiding keeps the open / rail choice and re-measures the chart once settled', () => {
    vi.useFakeTimers()
    render(
      <>
        <NavToggle />
        <Sidebar />
      </>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Collapse navigation' }))
    expect(document.body).toHaveClass('nav-collapsed')
    fireEvent.click(screen.getByRole('button', { name: 'Hide navigation' }))
    expect(document.body).toHaveClass('nav-hidden')
    expect(document.body).not.toHaveClass('nav-collapsed')
    expect(localStorage.getItem('lr-nav')).toBe('hidden')
    // The old flag still says "rail", so that is what comes back.
    expect(localStorage.getItem('lr-navCollapsed')).toBe('1')
    fireEvent.click(screen.getByRole('button', { name: 'Show navigation' }))
    expect(getNavMode()).toBe('rail')
    expect(document.body).toHaveClass('nav-collapsed')
    vi.mocked(resizeHostedChart).mockClear()
    act(() => {
      vi.advanceTimersByTime(300)
    })
    // One settled resize for the last move, not one per frame of it.
    expect(resizeHostedChart).toHaveBeenCalledTimes(1)
  })

  it('More opens the sheet; a sheet item navigates and closes it', () => {
    render(<Sidebar />)
    const more = screen.getByRole('button', { name: 'More sections' })
    const sheet = screen.getByRole('dialog', { name: 'More sections' })
    expect(sheet).not.toHaveClass('show')
    fireEvent.click(more)
    expect(sheet).toHaveClass('show')
    expect(more).toHaveAttribute('aria-expanded', 'true')
    expect(document.body).toHaveClass('sheet-open')
    // The eight remaining sections live in the sheet.
    expect(sheet.querySelectorAll('.navsheet-item')).toHaveLength(9)
    fireEvent.click(within(sheet).getByRole('button', { name: /Settings/ }))
    expect(getActiveTab()).toBe('settings')
    expect(sheet).not.toHaveClass('show')
    expect(document.body).not.toHaveClass('sheet-open')
    // A tab tucked in the sheet lights up More.
    expect(more).toHaveClass('active')
    expect(sheet.querySelector('.navsheet-item.active')).toHaveTextContent('Settings')
  })

  it('Escape closes the sheet', () => {
    render(<Sidebar />)
    fireEvent.click(screen.getByRole('button', { name: 'More sections' }))
    const sheet = screen.getByRole('dialog', { name: 'More sections' })
    expect(sheet).toHaveClass('show')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(sheet).not.toHaveClass('show')
  })
})
