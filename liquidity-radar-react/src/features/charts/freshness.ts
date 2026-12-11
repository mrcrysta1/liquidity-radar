// How old the price on screen is.
//
// A frozen price and a live one look the same; the status pill says whether a
// socket is open, not whether this symbol's last tick was half a second ago or
// twenty seconds ago. The chart legend and the Radar hero carry a small muted
// chip with the age of the last tick ("0.4 s"; "2.5 s · polling" while the
// REST fallback is moving the price), amber past 5 s and red past 20 s.
//
// services/streams records every tick here (ticker frame, trade print, kline
// frame, REST poll row); the chips are repainted once a second by the shared
// pollScheduler, never per tick.
import { state } from '../../services/store'
import { poll } from '../../services/pollScheduler'
import { $ } from '../../utils/dom'

export const AMBER_MS = 5_000
export const RED_MS = 20_000
/** The `id`s of the chips the ticker repaints when they are on the page. */
const CHIP_IDS = ['legAge', 'heroAge']

/** Device time of the last tick; 0 before the first one (or after a reset). */
let lastTickAt = 0
/** False for a symbol with no live source (a Yahoo-priced instrument, a ratio): no chip. */
let streamed = true

/** Called by the stream layer whenever the focused symbol's price moved. */
export function noteTick(at = Date.now()): void {
  lastTickAt = at
}

/** A new symbol: forget the old one's ticks; `hasStream` false hides the chip. */
export function resetFreshness(hasStream = true): void {
  lastTickAt = 0
  streamed = hasStream
}

/** Milliseconds since the last tick, or null before the first. */
export function tickAge(now = Date.now()): number | null {
  return lastTickAt ? Math.max(0, now - lastTickAt) : null
}

/** "0.4 s" under ten seconds, then whole seconds, minutes, hours; "" with no tick yet. */
export function ageLabel(ageMs: number | null, polling = false): string {
  if (ageMs == null) return ''
  const s = ageMs / 1000
  const base = s < 10 ? s.toFixed(1) + ' s' : s < 60 ? Math.round(s) + ' s' : s < 3600 ? Math.floor(s / 60) + ' m' : Math.floor(s / 3600) + ' h'
  return polling ? base + ' · polling' : base
}

/** '' while fresh, 'warn' past AMBER_MS, 'bad' past RED_MS. */
export function ageClass(ageMs: number | null): '' | 'warn' | 'bad' {
  if (ageMs == null) return ''
  return ageMs > RED_MS ? 'bad' : ageMs > AMBER_MS ? 'warn' : ''
}

export interface Chip {
  text: string
  cls: string
}

/** The chip for an age, as class list and text (pure; `hidden` collapses it). */
export function chipFor(ageMs: number | null, polling: boolean, hidden = false): Chip {
  if (hidden) return { text: '', cls: 'price-age off' }
  const c = ageClass(ageMs)
  return { text: ageLabel(ageMs, polling), cls: 'price-age' + (c ? ' ' + c : '') }
}

let chip: Chip = chipFor(null, false)

/** What the chips read now; computed by the one-second tick, cached between. */
export function currentChip(): Chip {
  return chip
}

/** The legend's chip markup, for renderLegend: the cached text, so a rebuild between ticks does not blank it. */
export function legendChipHtml(): string {
  return '<span class="' + chip.cls + '" id="legAge">' + chip.text + '</span>'
}

function paint(): void {
  chip = chipFor(tickAge(), !!state.wsPolling, !streamed)
  for (const id of CHIP_IDS) {
    const el = $(id)
    if (!el) continue
    if (el.className !== chip.cls) el.className = chip.cls
    if (el.textContent !== chip.text) el.textContent = chip.text
  }
}

let stop: (() => void) | null = null

/** Repaint the chips once a second (paused while the page is hidden). */
export function startFreshnessTicker(): void {
  if (stop) return
  stop = poll(paint, 1000)
  paint()
}

/** Tests only. */
export function __resetFreshnessTicker(): void {
  if (stop) stop()
  stop = null
  lastTickAt = 0
  streamed = true
  chip = chipFor(null, false)
}
