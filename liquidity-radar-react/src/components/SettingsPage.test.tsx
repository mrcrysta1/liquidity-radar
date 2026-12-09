// SettingsPage: the Learning / System tabs (remembered), the data-source
// register with its search and transport filter, and the palette cards that
// re-skin <html> through features/theme.
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./learn/LearningLibrary', () => ({
  LearningLibrary: () => <div data-testid="learning-library">library</div>,
}))
// The theme module re-paints every chart; those modules are not mounted here.
vi.mock('../features/charts/chartRender', () => ({
  applyChartTheme: vi.fn(),
  reweightTimeScale: vi.fn(),
  isLightTheme: () => document.documentElement.getAttribute('data-theme') === 'light',
}))
vi.mock('../features/charts/companionCharts', () => ({
  applyCompanionTheme: vi.fn(),
  companionReweight: vi.fn(),
}))
vi.mock('../features/charts/multiCharts', () => ({ mcApplyTheme: vi.fn(), mcReweight: vi.fn() }))
vi.mock('../features/charts/timezone', () => ({ subscribeChartTz: () => () => {} }))
vi.mock('../features/signals', () => ({ applySigAnaTheme: vi.fn() }))
vi.mock('../features/charts/chartHost', () => ({ placeChartForTab: vi.fn() }))

import { switchTab } from '../features/actions/userActions'
import { PALETTES } from '../features/theme/theme'
import { ALL_SOURCES, SOURCE_GROUPS } from '../services/dataSources'
import { SettingsPage } from './SettingsPage'

const systemTab = () => screen.getByRole('tab', { name: 'Data sources & appearance' })
const learningTab = () => screen.getByRole('tab', { name: 'Learning' })

describe('SettingsPage', () => {
  beforeEach(() => {
    act(() => switchTab('settings'))
  })
  afterEach(() => {
    act(() => switchTab('home'))
  })

  it('opens on the Learning library and remembers a switch to System', async () => {
    render(<SettingsPage />)
    expect(learningTab()).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByTestId('learning-library')).toBeInTheDocument()
    fireEvent.click(systemTab())
    expect(systemTab()).toHaveAttribute('aria-selected', 'true')
    expect(systemTab()).toHaveClass('on')
    expect(learningTab()).not.toHaveClass('on')
    expect(localStorage.getItem('lr-settingsTab')).toBe('"system"')
    expect(screen.queryByTestId('learning-library')).not.toBeInTheDocument()
    expect(screen.getByText('Data Sources')).toBeInTheDocument()
  })

  it('opens on System when that was the last tab', () => {
    localStorage.setItem('lr-settingsTab', '"system"')
    render(<SettingsPage />)
    expect(systemTab()).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText('Appearance')).toBeInTheDocument()
  })

  it('the assistant opening a Learning topic switches back to Learning', async () => {
    localStorage.setItem('lr-settingsTab', '"system"')
    render(<SettingsPage />)
    act(() => {
      window.dispatchEvent(new Event('lr:learn-open'))
    })
    expect(learningTab()).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByTestId('learning-library')).toBeInTheDocument()
  })

  describe('system settings', () => {
    beforeEach(() => {
      localStorage.setItem('lr-settingsTab', '"system"')
    })

    it('lists every registered source in its group, idle before any traffic', () => {
      render(<SettingsPage />)
      expect(document.querySelectorAll('.ds-group')).toHaveLength(SOURCE_GROUPS.length)
      expect(document.querySelectorAll('.ds-table tbody tr')).toHaveLength(ALL_SOURCES.length)
      expect(document.querySelectorAll('.ds-dot.idle')).toHaveLength(ALL_SOURCES.length)
      expect(screen.getByText('Registered sources').parentElement!.parentElement).toHaveTextContent(
        String(ALL_SOURCES.length),
      )
      expect(screen.getByText('HEALTHY')).toBeInTheDocument()
      expect(screen.getByText('CLEAR')).toBeInTheDocument()
    })

    it('search narrows the register and says when nothing matches', () => {
      render(<SettingsPage />)
      const box = screen.getByLabelText('Search data sources')
      fireEvent.change(box, { target: { value: ALL_SOURCES[0].name } })
      expect(document.querySelectorAll('.ds-table tbody tr').length).toBeLessThan(
        ALL_SOURCES.length,
      )
      expect(screen.getByText(ALL_SOURCES[0].name)).toBeInTheDocument()
      fireEvent.change(box, { target: { value: 'zzzz-no-such-source' } })
      expect(document.querySelectorAll('.ds-table tbody tr')).toHaveLength(0)
      expect(screen.getByText(/No source matches/)).toHaveTextContent('zzzz-no-such-source')
    })

    it('the transport filter keeps only streams or only REST', () => {
      render(<SettingsPage />)
      const streams = ALL_SOURCES.filter((s) => s.transport === 'WebSocket').length
      const rest = ALL_SOURCES.filter((s) => s.transport === 'REST').length
      fireEvent.click(screen.getByRole('button', { name: 'Streams' }))
      expect(screen.getByRole('button', { name: 'Streams' })).toHaveClass('on')
      expect(document.querySelectorAll('.ds-table tbody tr')).toHaveLength(streams)
      expect(document.querySelectorAll('.ds-tp.ws')).toHaveLength(streams)
      fireEvent.click(screen.getByRole('button', { name: 'REST' }))
      expect(document.querySelectorAll('.ds-table tbody tr')).toHaveLength(rest)
      fireEvent.click(screen.getByRole('button', { name: 'All' }))
      expect(document.querySelectorAll('.ds-table tbody tr')).toHaveLength(ALL_SOURCES.length)
    })

    it('offers every palette and marks the active one', () => {
      render(<SettingsPage />)
      const cards = document.querySelectorAll('.ds-pal-card')
      expect(cards).toHaveLength(PALETTES.length)
      expect(document.querySelectorAll('.ds-pal-card.on')).toHaveLength(1)
      expect(document.querySelector('.ds-pal-card.on')).toHaveTextContent(PALETTES[0].name)
      expect(screen.getByText(PALETTES[0].name.toUpperCase())).toHaveClass('badge')
    })

    it('picking a palette re-skins <html>, saves the choice and moves the badge', () => {
      vi.useFakeTimers()
      render(<SettingsPage />)
      const ember = PALETTES.find((p) => p.id === 'ember')!
      const card = within(screen.getByText('Appearance').closest('.card') as HTMLElement).getByRole(
        'button',
        {
          name: new RegExp(ember.name),
        },
      )
      fireEvent.click(card)
      const root = document.documentElement
      expect(localStorage.getItem('lr-palette-v3')).toBe('ember')
      expect(root.dataset.palette).toBe('ember')
      expect(root.style.getPropertyValue('--primary')).toBe(ember.dark.primary)
      expect(root.style.getPropertyValue('--bg')).toBe(ember.dark.bg)
      expect(root.style.getPropertyValue('--pRGB')).toBe(ember.rgb.p.replace(/,/g, ' '))
      // The card and badge follow on the panel's next 2 s tick.
      act(() => {
        vi.advanceTimersByTime(2000)
      })
      expect(document.querySelector('.ds-pal-card.on')).toHaveTextContent('Ember')
      expect(screen.getByText('EMBER')).toHaveClass('badge')
    })

    it('a palette applied in light mode uses its light face', () => {
      document.documentElement.setAttribute('data-theme', 'light')
      render(<SettingsPage />)
      const galaxy = PALETTES.find((p) => p.id === 'galaxy')!
      fireEvent.click(screen.getByRole('button', { name: new RegExp(galaxy.name) }))
      const root = document.documentElement
      expect(root.style.getPropertyValue('--bg')).toBe(galaxy.light.bg)
      expect(root.style.getPropertyValue('--primary')).toBe(galaxy.light.primary)
      expect(root.style.getPropertyValue('--pRGB')).toBe(galaxy.rgbLight!.p.replace(/,/g, ' '))
    })
  })
})
