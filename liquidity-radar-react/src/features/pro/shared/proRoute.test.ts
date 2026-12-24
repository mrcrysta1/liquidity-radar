// The Pro Desk address: parsing /pro/<section>?coin=…, formatting it back, and
// the shared route coin the coin sections open on.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getRouteCoin, isProPath, onRouteCoin, parseProUrl, proUrlFor, setRouteCoin } from './proRoute'

const IDS = ['briefing', 'derivatives', 'liqmap', 'tools']

describe('isProPath', () => {
  it('owns /pro and anything under it, nothing that merely starts with pro', () => {
    expect(isProPath('/pro')).toBe(true)
    expect(isProPath('/pro/')).toBe(true)
    expect(isProPath('/PRO/derivatives')).toBe(true)
    expect(isProPath('/profile')).toBe(false)
    expect(isProPath('/pro-x')).toBe(false)
    expect(isProPath('/')).toBe(false)
    expect(isProPath('/c/BTC')).toBe(false)
  })
})

describe('parseProUrl', () => {
  it('returns null for a path that is not a Pro address', () => {
    expect(parseProUrl('/', '', IDS)).toBeNull()
    expect(parseProUrl('/c/BTC', '?tf=15m', IDS)).toBeNull()
    expect(parseProUrl('/profile', '', IDS)).toBeNull()
  })

  it('reads a known section, case-insensitively, ignoring a trailing slash or more path', () => {
    expect(parseProUrl('/pro/derivatives', '', IDS)).toEqual({ section: 'derivatives' })
    expect(parseProUrl('/pro/Derivatives/', '', IDS)).toEqual({ section: 'derivatives' })
    expect(parseProUrl('/pro/liqmap/extra/bits', '', IDS)).toEqual({ section: 'liqmap' })
  })

  it('leaves an unknown or missing section out, so the desk opens where it was', () => {
    expect(parseProUrl('/pro', '', IDS)).toEqual({})
    expect(parseProUrl('/pro/', '', IDS)).toEqual({})
    expect(parseProUrl('/pro/nope', '', IDS)).toEqual({})
    expect(parseProUrl('/pro/%E0%A4%A', '', IDS)).toEqual({}) // malformed escape: no throw
  })

  it('reads ?coin= as a plain ticker, the way the pickers do', () => {
    expect(parseProUrl('/pro/derivatives', '?coin=ETH', IDS)).toEqual({ section: 'derivatives', coin: 'ETH' })
    expect(parseProUrl('/pro', '?coin=ethusdt', IDS)).toEqual({ coin: 'ETH' })
    expect(parseProUrl('/pro', '?coin=1000PEPE', IDS)).toEqual({ coin: 'PEPE' })
    expect(parseProUrl('/pro', '?coin=', IDS)).toEqual({})
    expect(parseProUrl('/pro', '?coin=%20%20', IDS)).toEqual({})
  })
})

describe('proUrlFor', () => {
  it('formats a section with and without a coin, encoding both', () => {
    expect(proUrlFor('derivatives')).toBe('/pro/derivatives')
    expect(proUrlFor('derivatives', 'ETH')).toBe('/pro/derivatives?coin=ETH')
    expect(proUrlFor('derivatives', null)).toBe('/pro/derivatives')
    expect(proUrlFor('a b', 'c&d')).toBe('/pro/a%20b?coin=c%26d')
  })

  it('round-trips through the parser', () => {
    const url = new URL('http://x' + proUrlFor('liqmap', 'SOL'))
    expect(parseProUrl(url.pathname, url.search, IDS)).toEqual({ section: 'liqmap', coin: 'SOL' })
  })
})

describe('route coin', () => {
  afterEach(() => setRouteCoin(null))

  it('starts empty, normalises what is set, and tells listeners only on a change', () => {
    expect(getRouteCoin()).toBeNull()
    const fn = vi.fn()
    const off = onRouteCoin(fn)
    setRouteCoin('ethusdt')
    expect(getRouteCoin()).toBe('ETH')
    expect(fn).toHaveBeenCalledTimes(1)
    setRouteCoin('ETH')
    expect(fn).toHaveBeenCalledTimes(1)
    setRouteCoin('')
    expect(getRouteCoin()).toBeNull()
    expect(fn).toHaveBeenCalledTimes(2)
    off()
    setRouteCoin('BTC')
    expect(fn).toHaveBeenCalledTimes(2)
  })
})
