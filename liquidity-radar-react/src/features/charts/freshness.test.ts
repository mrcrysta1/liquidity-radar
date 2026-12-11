import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AMBER_MS,
  RED_MS,
  __resetFreshnessTicker,
  ageClass,
  ageLabel,
  chipFor,
  legendChipHtml,
  noteTick,
  resetFreshness,
  startFreshnessTicker,
  tickAge,
} from './freshness'
import { state } from '../../services/store'

afterEach(() => {
  __resetFreshnessTicker()
  state.wsPolling = false
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('ageLabel', () => {
  it('reads tenths under ten seconds, then seconds, minutes, hours', () => {
    expect(ageLabel(0)).toBe('0.0 s')
    expect(ageLabel(420)).toBe('0.4 s')
    expect(ageLabel(9_949)).toBe('9.9 s')
    expect(ageLabel(12_400)).toBe('12 s')
    expect(ageLabel(59_400)).toBe('59 s')
    expect(ageLabel(61_000)).toBe('1 m')
    expect(ageLabel(3_600_000)).toBe('1 h')
  })
  it('is empty before the first tick', () => {
    expect(ageLabel(null)).toBe('')
    expect(ageLabel(null, true)).toBe('')
  })
  it('names the REST fallback', () => {
    expect(ageLabel(2_500, true)).toBe('2.5 s · polling')
  })
})

describe('ageClass', () => {
  it('turns amber past 5 s and red past 20 s', () => {
    expect(ageClass(null)).toBe('')
    expect(ageClass(0)).toBe('')
    expect(ageClass(AMBER_MS)).toBe('')
    expect(ageClass(AMBER_MS + 1)).toBe('warn')
    expect(ageClass(RED_MS)).toBe('warn')
    expect(ageClass(RED_MS + 1)).toBe('bad')
  })
})

describe('chipFor', () => {
  it('builds the class list and text', () => {
    expect(chipFor(400, false)).toEqual({ text: '0.4 s', cls: 'price-age' })
    expect(chipFor(7_000, true)).toEqual({ text: '7.0 s · polling', cls: 'price-age warn' })
    expect(chipFor(25_000, false)).toEqual({ text: '25 s', cls: 'price-age bad' })
  })
  it('collapses for a symbol with no live source', () => {
    expect(chipFor(400, false, true)).toEqual({ text: '', cls: 'price-age off' })
  })
})

describe('tickAge', () => {
  it('is null before a tick and counts from the last one', () => {
    expect(tickAge(1000)).toBeNull()
    noteTick(1000)
    expect(tickAge(1400)).toBe(400)
    noteTick(2000)
    expect(tickAge(2050)).toBe(50)
    expect(tickAge(1500)).toBe(0)
    resetFreshness()
    expect(tickAge(3000)).toBeNull()
  })
})

describe('startFreshnessTicker', () => {
  it('repaints both chips once a second from the cached chip', () => {
    vi.useFakeTimers()
    vi.setSystemTime(10_000)
    document.body.innerHTML = '<span id="legAge" class="price-age"></span><b id="heroAge"></b>'
    noteTick(10_000)
    startFreshnessTicker()
    expect(document.getElementById('legAge')!.textContent).toBe('0.0 s')
    expect(legendChipHtml()).toBe('<span class="price-age" id="legAge">0.0 s</span>')
    // Ticks in between do not repaint; the one-second tick does.
    vi.advanceTimersByTime(700)
    noteTick(10_100)
    expect(document.getElementById('heroAge')!.textContent).toBe('0.0 s')
    // advanceTimersByTime moves the mocked clock too: the tick lands at 11 000.
    vi.advanceTimersByTime(300)
    expect(document.getElementById('heroAge')!.textContent).toBe('0.9 s')
    expect(document.getElementById('heroAge')!.className).toBe('price-age')
    // Past 5 s while the REST fallback runs: amber, and says so (16 000).
    state.wsPolling = true
    vi.advanceTimersByTime(5_000)
    expect(document.getElementById('legAge')!.textContent).toBe('5.9 s · polling')
    expect(document.getElementById('legAge')!.className).toBe('price-age warn')
    // Past 20 s: red (36 000).
    vi.advanceTimersByTime(20_000)
    expect(document.getElementById('legAge')!.textContent).toBe('26 s · polling')
    expect(document.getElementById('legAge')!.className).toBe('price-age bad')
    // No live source for this symbol: the chip collapses.
    resetFreshness(false)
    vi.advanceTimersByTime(1000)
    expect(document.getElementById('legAge')!.className).toBe('price-age off')
    expect(document.getElementById('legAge')!.textContent).toBe('')
  })
})
