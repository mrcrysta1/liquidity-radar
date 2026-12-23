import { describe, expect, it } from 'vitest'
import { chartKeyAction, intervalStarter, parseTvInterval, symbolStarter } from './tvKeys'
import type { KeyLike } from './tvKeys'

const key = (k: string, code = '', mods: Partial<KeyLike> = {}): KeyLike => ({
  key: k,
  code,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  ...mods,
})
const alt = (code: string, shift = false) => key('x', code, { altKey: true, shiftKey: shift })

describe('chartKeyAction', () => {
  it('maps TradingView Alt+letter drawing tools by e.code', () => {
    expect(chartKeyAction(alt('KeyT'))).toEqual({ kind: 'tool', id: 'trend' })
    expect(chartKeyAction(alt('KeyH'))).toEqual({ kind: 'tool', id: 'hline' })
    expect(chartKeyAction(alt('KeyJ'))).toEqual({ kind: 'tool', id: 'hray' })
    expect(chartKeyAction(alt('KeyV'))).toEqual({ kind: 'tool', id: 'vline' })
    expect(chartKeyAction(alt('KeyC'))).toEqual({ kind: 'tool', id: 'cross' })
    expect(chartKeyAction(alt('KeyF'))).toEqual({ kind: 'tool', id: 'fibretr' })
    expect(chartKeyAction(alt('KeyR', true))).toEqual({ kind: 'tool', id: 'rect' })
  })

  it('maps scale and chart actions', () => {
    expect(chartKeyAction(alt('KeyR'))).toEqual({ kind: 'reset' })
    expect(chartKeyAction(alt('KeyI'))).toEqual({ kind: 'invert' })
    expect(chartKeyAction(alt('KeyL'))).toEqual({ kind: 'log' })
    expect(chartKeyAction(alt('KeyP'))).toEqual({ kind: 'percent' })
    expect(chartKeyAction(alt('KeyA'))).toEqual({ kind: 'alert' })
    expect(chartKeyAction(alt('KeyW'))).toEqual({ kind: 'watchlist' })
    expect(chartKeyAction(alt('KeyS'))).toEqual({ kind: 'snapshot' })
    expect(chartKeyAction(key('Enter', 'Enter', { altKey: true }))).toEqual({ kind: 'maximize' })
  })

  it('maps Ctrl / Cmd combinations', () => {
    expect(chartKeyAction(key('z', 'KeyZ', { ctrlKey: true }))).toEqual({ kind: 'undo' })
    expect(chartKeyAction(key('Z', 'KeyZ', { ctrlKey: true, shiftKey: true }))).toEqual({ kind: 'redo' })
    expect(chartKeyAction(key('y', 'KeyY', { metaKey: true }))).toEqual({ kind: 'redo' })
    expect(chartKeyAction(key('s', 'KeyS', { ctrlKey: true }))).toEqual({ kind: 'save' })
    expect(chartKeyAction(key('k', 'KeyK', { ctrlKey: true }))).toEqual({ kind: 'symbolSearch' })
    expect(chartKeyAction(key('ArrowUp', 'ArrowUp', { ctrlKey: true }))).toEqual({ kind: 'zoom', dir: 1 })
    expect(chartKeyAction(key('ArrowDown', 'ArrowDown', { ctrlKey: true }))).toEqual({ kind: 'zoom', dir: -1 })
  })

  it('scrolls with bare arrows only', () => {
    expect(chartKeyAction(key('ArrowLeft'))).toEqual({ kind: 'scroll', bars: -1 })
    expect(chartKeyAction(key('ArrowRight'))).toEqual({ kind: 'scroll', bars: 1 })
    // Shift+arrows belong to bar replay.
    expect(chartKeyAction(key('ArrowRight', '', { shiftKey: true }))).toBeNull()
  })

  it('ignores AltGr (Ctrl+Alt), unknown keys and plain letters', () => {
    expect(chartKeyAction(key('x', 'KeyT', { altKey: true, ctrlKey: true }))).toBeNull()
    expect(chartKeyAction(alt('KeyQ'))).toBeNull()
    expect(chartKeyAction(alt('KeyT', true))).toBeNull()
    expect(chartKeyAction(key('b', 'KeyB'))).toBeNull()
  })
})

describe('typing starters', () => {
  it('a letter starts symbol search, a digit or comma the interval box', () => {
    expect(symbolStarter(key('b'))).toBe(true)
    expect(symbolStarter(key('B', '', { shiftKey: true }))).toBe(true)
    expect(symbolStarter(key('b', '', { ctrlKey: true }))).toBe(false)
    expect(symbolStarter(key('5'))).toBe(false)
    expect(symbolStarter(key('Enter'))).toBe(false)
    expect(intervalStarter(key('5'))).toBe(true)
    expect(intervalStarter(key(','))).toBe(true)
    expect(intervalStarter(key('5', '', { altKey: true }))).toBe(false)
    expect(intervalStarter(key('a'))).toBe(false)
  })
})

describe('parseTvInterval', () => {
  it('reads a bare number as minutes and rolls up', () => {
    expect(parseTvInterval('5')).toBe('5m')
    expect(parseTvInterval('15')).toBe('15m')
    expect(parseTvInterval('60')).toBe('1h')
    expect(parseTvInterval('240')).toBe('4h')
    expect(parseTvInterval('1440')).toBe('1d')
    expect(parseTvInterval('90')).toBe('90m')
  })

  it('reads TradingView units', () => {
    expect(parseTvInterval('1H')).toBe('1h')
    expect(parseTvInterval('4h')).toBe('4h')
    expect(parseTvInterval('D')).toBe('1d')
    expect(parseTvInterval('1D')).toBe('1d')
    expect(parseTvInterval('W')).toBe('1w')
    expect(parseTvInterval('1W')).toBe('1w')
    expect(parseTvInterval('7D')).toBe('1w')
    expect(parseTvInterval('M')).toBe('1M')
    expect(parseTvInterval('3M')).toBe('3M')
    expect(parseTvInterval('30S')).toBe('30s')
    expect(parseTvInterval('60s')).toBe('1m')
    expect(parseTvInterval(' 24H ')).toBe('1d')
  })

  it('rejects what is not an interval', () => {
    expect(parseTvInterval('')).toBeNull()
    expect(parseTvInterval('0')).toBeNull()
    expect(parseTvInterval('abc')).toBeNull()
    expect(parseTvInterval('5x')).toBeNull()
    expect(parseTvInterval('1.5h')).toBeNull()
  })
})
