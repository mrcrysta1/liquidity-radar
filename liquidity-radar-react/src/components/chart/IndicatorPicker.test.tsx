// The chart legend's gear opens the toolbar picker on that indicator's
// settings (features/charts/indicators/settingsRequest).
import { act, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { IndicatorPicker } from './IndicatorPicker'
import {
  addIndicator,
  getIndicators,
  removeIndicator,
} from '../../features/charts/indicators/store'
import { openIndicatorSettings } from '../../features/charts/indicators/settingsRequest'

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
