// The chart legend's gear opens the toolbar picker on that indicator's
// settings (features/charts/indicators/settingsRequest); the catalogue is
// TradingView's search dialog (features/charts/indicators/search).
import { act, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { IndicatorPicker } from './IndicatorPicker'
import {
  addIndicator,
  getIndicators,
  removeIndicator,
} from '../../features/charts/indicators/store'
import { openIndicatorSettings } from '../../features/charts/indicators/settingsRequest'
import { favourites, toggleFavourite } from '../../features/charts/indicators/templates'

afterEach(() => {
  getIndicators().forEach((i) => removeIndicator(i.uid))
})

describe('IndicatorPicker: legend gear', () => {
  it('opens on the requested indicator with its settings expanded', () => {
    addIndicator('sma')
    addIndicator('ema')
    const [, ema] = getIndicators()
    const { container } = render(<IndicatorPicker />)
    expect(container.querySelector('.ind-menu')).toBeNull()

    act(() => openIndicatorSettings(ema.uid))

    expect(container.querySelector('.ind-menu')).not.toBeNull()
    const row = container.querySelector(`[data-ind-uid="${ema.uid}"]`)
    const gear = row?.querySelector('button[title="Settings"]')
    expect(gear?.getAttribute('aria-expanded')).toBe('true')
    const other = container.querySelector(
      `[data-ind-uid="${getIndicators()[0].uid}"] button[title="Settings"]`,
    )
    expect(other?.getAttribute('aria-expanded')).toBe('false')
  })

  it('ignores a uid that is not on the main chart', () => {
    const { container } = render(<IndicatorPicker />)
    act(() => openIndicatorSettings('no-such-uid'))
    expect(container.querySelector('.ind-menu')).toBeNull()
  })
})

const openPicker = () => {
  const r = render(<IndicatorPicker />)
  fireEvent.click(r.getByRole('button', { name: /^Indicators/ }))
  const input = r.container.querySelector<HTMLInputElement>('.ind-search')!
  return { ...r, input }
}
const rowNames = (c: HTMLElement) => [...c.querySelectorAll('.ind-add-name')].map((n) => n.textContent)

describe('IndicatorPicker: search dialog', () => {
  it('opens on Built-ins with the search focused, tabs counted and rows described', () => {
    const { container, input } = openPicker()
    expect(document.activeElement).toBe(input)
    const tabs = [...container.querySelectorAll('.ind-stabs [role="tab"]')].map((b) => b.textContent)
    expect(tabs[1]).toMatch(/^Built-ins\d+$/)
    expect(tabs[2]).toMatch(/^Community\d+$/)
    expect(container.querySelector('.ind-stabs [aria-selected="true"]')?.textContent).toMatch(/^Built-ins/)
    const first = container.querySelector('.ind-add')!
    expect(first.querySelector('.ind-add-name')?.textContent).toBe('SMA')
    expect(first.querySelector('.ind-add-desc')?.textContent).toMatch(/Average/)
    expect(container.querySelector('.ind-group-lbl')?.textContent).toBe('Moving averages')
  })

  it('the Favourites tab counts exactly the starred items', () => {
    favourites().forEach(toggleFavourite)
    toggleFavourite('sma')
    toggleFavourite('rsi')
    try {
      const { container } = openPicker()
      const tabs = [...container.querySelectorAll('.ind-stabs [role="tab"]')].map((b) => b.textContent)
      expect(tabs[0]).toBe('Favourites2')
      fireEvent.click(container.querySelector('.ind-stabs [role="tab"]')!)
      expect(rowNames(container)).toEqual(['SMA', 'RSI'])
    } finally {
      favourites().forEach(toggleFavourite)
    }
  })

  it('searches everything at once, highlights the match and groups the hits', () => {
    const { container, input } = openPicker()
    fireEvent.change(input, { target: { value: 'rsi' } })
    const names = rowNames(container)
    expect(names[0]).toBe('RSI')
    expect(names).toContain('RSI with overbought / oversold signals')
    expect(container.querySelector('.ind-add-name mark')?.textContent).toBe('RSI')
    const groups = [...container.querySelectorAll('.ind-group-lbl')].map((g) => g.textContent)
    expect(groups[0]).toBe('Oscillators')
    expect(groups).toContain('Pine examples')
    // An alias hit says which name matched.
    fireEvent.change(input, { target: { value: 'smc' } })
    expect(rowNames(container)[0]).toMatch(/^Order Blocks/)
    expect(container.querySelector('.ind-alias')?.textContent).toMatch(/SMC/)
  })

  it('adds with Enter and the keyboard cursor, and remembers it under Recent', () => {
    const { container, input } = openPicker()
    fireEvent.change(input, { target: { value: 'macd' } })
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(container.querySelector('.ind-add-row.kb .ind-add-name')?.textContent).toBe('MACD')
    expect(input.getAttribute('aria-activedescendant')).toBe(container.querySelector('.ind-add-row.kb .ind-add')?.id)
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(getIndicators().map((i) => i.type)).toEqual(['macd'])
    fireEvent.change(input, { target: { value: '' } })
    expect(container.querySelector('.ind-group-lbl')?.textContent).toBe('Recent')
    expect(rowNames(container)[0]).toBe('MACD')
  })

  it('adds a Pine example through the store like the editor does', () => {
    const { container, input } = openPicker()
    fireEvent.change(input, { target: { value: 'z-score' } })
    const pine = [...container.querySelectorAll('.ind-add')].find((b) => b.querySelector('.ind-dot-pine'))!
    fireEvent.click(pine)
    const [inst] = getIndicators()
    expect(inst.type).toBe('pine')
    expect(inst.title).toBe('Z-Score')
  })

  it('"/" focuses the search; the info button opens the inputs summary', () => {
    const { container, input } = openPicker()
    input.blur()
    const tab = container.querySelector<HTMLElement>('.ind-stabs [role="tab"]')!
    tab.focus()
    fireEvent.keyDown(tab, { key: '/' })
    expect(document.activeElement).toBe(input)
    fireEvent.click(container.querySelector('.ind-infob')!)
    expect(container.querySelector('.ind-info-pop')?.textContent).toContain('Length 20')
  })
})
