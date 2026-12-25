// The desktop navigation rail has three states: open (icons + labels), rail
// (icons only) and hidden (slid off screen, chart and pages full width). The
// <body> carries the classes the layout keys off (index.css, Sidebar.css) and
// the choice persists across loads. Phones never use it: they have the bottom
// tab bar, which ignores these classes.
import { useSyncExternalStore } from 'react'
import { storageGetRaw, storageSetRaw } from '../../services/storage'
import { resizeHostedChart } from '../charts/chartHost'

export type NavMode = 'open' | 'rail' | 'hidden'

const KEY = 'lr-nav'
/** The pre-hamburger flag ('1' = rail). Still written: it is what the hamburger
 *  brings back after hidden, and settings sync + older readers know it. */
const LEGACY = 'lr-navCollapsed'
/** The shell's margin transition (index.css header.top,.container). */
export const NAV_MS = 220

const isMode = (v: string | null): v is NavMode => v === 'open' || v === 'rail' || v === 'hidden'
/** open or rail, whichever was last chosen. */
const shown = (): NavMode => (storageGetRaw(LEGACY) === '1' ? 'rail' : 'open')
const read = (): NavMode => {
  const v = storageGetRaw(KEY)
  return isMode(v) ? v : shown() // migration from the old flag
}

type Listener = (m: NavMode) => void
const subs = new Set<Listener>()
let mode: NavMode = read()
let timer = 0

export const getNavMode = (): NavMode => mode

export function subscribeNav(fn: Listener): () => void {
  subs.add(fn)
  return () => {
    subs.delete(fn)
  }
}

/** Mirror the mode on <body>; the Sidebar calls it on mount (re-reading storage). */
export function initNav(): void {
  mode = read()
  apply()
}

function apply(): void {
  document.body.classList.toggle('nav-collapsed', mode === 'rail')
  document.body.classList.toggle('nav-hidden', mode === 'hidden')
  subs.forEach((fn) => fn(mode))
}

export function setNavMode(m: NavMode): void {
  if (m === mode) return
  mode = m
  storageSetRaw(KEY, m)
  if (m !== 'hidden') storageSetRaw(LEGACY, m === 'rail' ? '1' : '0')
  apply()
  // The shell slides for NAV_MS; the chart measures once it has settled, so
  // it is not re-fitted on every frame of the move.
  clearTimeout(timer)
  timer = window.setTimeout(resizeHostedChart, NAV_MS + 40)
}

/** The "<" button: open <-> rail. */
export const toggleNavRail = (): void => setNavMode(mode === 'rail' ? 'open' : 'rail')
/** The hamburger and "\": hidden <-> whatever was showing before. */
export const toggleNavHidden = (): void => setNavMode(mode === 'hidden' ? shown() : 'hidden')

export const useNavMode = (): NavMode => useSyncExternalStore(subscribeNav, getNavMode)
