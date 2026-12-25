// navState: the three rail modes, their <body> classes, persistence (new key
// plus the legacy collapse flag), migration, and the settled-chart resize.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../charts/chartHost', () => ({ resizeHostedChart: vi.fn() }))

import { resizeHostedChart } from '../charts/chartHost'
import {
  NAV_MS,
  getNavMode,
  initNav,
  setNavMode,
  subscribeNav,
  toggleNavHidden,
  toggleNavRail,
} from './navState'

describe('navState', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    initNav()
  })
  afterEach(() => {
    setNavMode('open')
  })

  it('defaults to open and mirrors the mode on <body>', () => {
    expect(getNavMode()).toBe('open')
    expect(document.body.className).toBe('')
    setNavMode('rail')
    expect(document.body).toHaveClass('nav-collapsed')
    expect(document.body).not.toHaveClass('nav-hidden')
    setNavMode('hidden')
    expect(document.body).toHaveClass('nav-hidden')
    expect(document.body).not.toHaveClass('nav-collapsed')
  })

  it('persists lr-nav and keeps the legacy flag tracking open vs rail', () => {
    toggleNavRail()
    expect(localStorage.getItem('lr-nav')).toBe('rail')
    expect(localStorage.getItem('lr-navCollapsed')).toBe('1')
    toggleNavHidden()
    expect(localStorage.getItem('lr-nav')).toBe('hidden')
    // Hidden does not forget which of open / rail to come back to.
    expect(localStorage.getItem('lr-navCollapsed')).toBe('1')
    toggleNavHidden()
    expect(getNavMode()).toBe('rail')
    toggleNavRail()
    expect(getNavMode()).toBe('open')
    expect(localStorage.getItem('lr-navCollapsed')).toBe('0')
  })

  it('migrates the old collapse flag and prefers the new key when both exist', () => {
    localStorage.setItem('lr-navCollapsed', '1')
    initNav()
    expect(getNavMode()).toBe('rail')
    localStorage.setItem('lr-nav', 'hidden')
    initNav()
    expect(getNavMode()).toBe('hidden')
    expect(document.body).toHaveClass('nav-hidden')
    localStorage.setItem('lr-nav', 'junk')
    initNav()
    expect(getNavMode()).toBe('rail')
  })

  it('notifies subscribers and resizes the chart once the shell has settled', () => {
    const seen: string[] = []
    const off = subscribeNav((m) => seen.push(m))
    vi.mocked(resizeHostedChart).mockClear()
    setNavMode('hidden')
    setNavMode('hidden') // no-op: same mode
    expect(seen).toEqual(['hidden'])
    expect(resizeHostedChart).not.toHaveBeenCalled()
    vi.advanceTimersByTime(NAV_MS + 50)
    expect(resizeHostedChart).toHaveBeenCalledTimes(1)
    off()
    setNavMode('open')
    expect(seen).toEqual(['hidden'])
  })
})
