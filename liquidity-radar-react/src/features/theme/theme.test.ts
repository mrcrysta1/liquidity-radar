// features/theme: the header's sun / moon button writes data-theme on <html>
// and remembers it; the palette follows the mode; the picker lists every
// palette and selecting one closes the modal.
import { fireEvent } from '@testing-library/dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../charts/chartRender', () => ({
  applyChartTheme: vi.fn(),
  reweightTimeScale: vi.fn(),
  isLightTheme: () => document.documentElement.getAttribute('data-theme') === 'light',
}))
vi.mock('../charts/companionCharts', () => ({
  applyCompanionTheme: vi.fn(),
  companionReweight: vi.fn(),
}))
vi.mock('../charts/multiCharts', () => ({ mcApplyTheme: vi.fn(), mcReweight: vi.fn() }))
const tz = { subs: [] as Array<() => void> }
vi.mock('../charts/timezone', () => ({
  subscribeChartTz: (fn: () => void) => {
    tz.subs.push(fn)
    return () => {}
  },
}))
vi.mock('../signals', () => ({ applySigAnaTheme: vi.fn() }))

import { applyChartTheme, reweightTimeScale } from '../charts/chartRender'
import {
  PALETTES,
  activePalette,
  applyPalette,
  initTheme,
  renderPalettePicker,
  selectPalette,
} from './theme'

function mountHeader(): void {
  document.body.innerHTML = `
    <button id="paletteBtn"></button>
    <button id="themeBtn"></button>
    <div class="modal-overlay" id="thModal"><div id="palGrid"></div></div>
    <meta name="theme-color" content="">`
  const meta = document.createElement('meta')
  meta.setAttribute('name', 'theme-color')
  document.head.appendChild(meta)
}

const root = () => document.documentElement
const themeBtn = () => document.getElementById('themeBtn')!
const navy = PALETTES[0]

describe('theme', () => {
  beforeEach(() => {
    tz.subs = []
    mountHeader()
  })
  afterEach(() => {
    document.head.querySelectorAll('meta[name=theme-color]').forEach((m) => m.remove())
  })

  it('starts dark with the reference palette when nothing is saved', () => {
    initTheme()
    expect(root().hasAttribute('data-theme')).toBe(false)
    expect(activePalette().id).toBe('navy')
    expect(root().dataset.palette).toBe('navy')
    expect(root().style.getPropertyValue('--bg')).toBe(navy.dark.bg)
    expect(document.querySelector('meta[name=theme-color]')).toHaveAttribute(
      'content',
      navy.dark.bg,
    )
  })

  it('restores a saved light mode and palette before painting', () => {
    localStorage.setItem('lr-theme', 'light')
    localStorage.setItem('lr-palette-v3', 'solar')
    initTheme()
    expect(root().getAttribute('data-theme')).toBe('light')
    expect(activePalette().id).toBe('solar')
    const solar = PALETTES.find((p) => p.id === 'solar')!
    expect(root().style.getPropertyValue('--bg')).toBe(solar.light.bg)
    expect(root().style.getPropertyValue('--txt')).toBe(solar.light.txt)
  })

  it('the sun / moon button toggles data-theme, saves it and re-applies the palette', () => {
    initTheme()
    fireEvent.click(themeBtn())
    expect(root().getAttribute('data-theme')).toBe('light')
    expect(localStorage.getItem('lr-theme')).toBe('light')
    expect(root().style.getPropertyValue('--bg')).toBe(navy.light.bg)
    expect(root().style.getPropertyValue('--primary')).toBe(navy.light.primary)
    expect(root().style.getPropertyValue('--pRGB')).toBe(navy.rgbLight!.p.replace(/,/g, ' '))
    fireEvent.click(themeBtn())
    expect(root().hasAttribute('data-theme')).toBe(false)
    expect(localStorage.getItem('lr-theme')).toBe('dark')
    expect(root().style.getPropertyValue('--bg')).toBe(navy.dark.bg)
    expect(root().style.getPropertyValue('--pRGB')).toBe(navy.rgb.p.replace(/,/g, ' '))
    expect(applyChartTheme).toHaveBeenCalled()
  })

  it('an unknown palette id falls back to the reference palette', () => {
    applyPalette('no-such-palette')
    expect(activePalette().id).toBe('navy')
    expect(localStorage.getItem('lr-palette-v3')).toBe('navy')
  })

  it('a palette without light tints keeps its dark tints in light mode', () => {
    root().setAttribute('data-theme', 'light')
    const classic = PALETTES.find((p) => p.id === 'classic')!
    expect(classic.rgbLight).toBeUndefined()
    applyPalette('classic')
    expect(root().style.getPropertyValue('--bg')).toBe(classic.light.bg)
    expect(root().style.getPropertyValue('--pRGB')).toBe(classic.rgb.p.replace(/,/g, ' '))
  })

  it('the picker lists every palette and marks the active one', () => {
    applyPalette('cyber')
    renderPalettePicker()
    const cards = document.querySelectorAll('#palGrid .pal-card')
    expect(cards).toHaveLength(PALETTES.length)
    expect(document.querySelectorAll('#palGrid .pal-card.active')).toHaveLength(1)
    expect(document.querySelector('#palGrid .pal-card.active')).toHaveAttribute(
      'data-palette',
      'cyber',
    )
    expect(cards[0]).toHaveTextContent(PALETTES[0].name)
  })

  it('selecting a palette applies it and closes the modal', () => {
    initTheme()
    const modal = document.getElementById('thModal')!
    modal.classList.add('open')
    selectPalette('emerald')
    expect(activePalette().id).toBe('emerald')
    expect(root().dataset.palette).toBe('emerald')
    expect(modal).not.toHaveClass('open')
    expect(document.querySelector('#palGrid .pal-card.active')).toHaveAttribute(
      'data-palette',
      'emerald',
    )
  })

  it('a chart time-zone change re-applies the chart theme and tick weights', () => {
    initTheme()
    expect(tz.subs).toHaveLength(1)
    vi.mocked(applyChartTheme).mockClear()
    tz.subs[0]()
    expect(applyChartTheme).toHaveBeenCalledTimes(1)
    expect(reweightTimeScale).toHaveBeenCalledTimes(1)
  })
})
