// "Sync drawings" between the charts of a link group — the pure rules, as
// TradingView's layout option of the same name. No chart, no DOM.
//
// How drawings are shared here: one set per symbol (../drawings/shared,
// 'lr-drawings-v1'), edited on the main chart and mirrored read-only onto
// every layout cell and grid panel showing that symbol (./overlay). So
// "same symbol only" is built in, and a drawing made on BTC 15m lands on a
// BTC 1h cell by time — each cell maps the anchors' times onto its own bars
// (./timeMap: fractional between bars, extrapolated past the ends). What
// this module decides is *whether* a cell mirrors at all, and which
// drawing events a chart should act on.
//
// Undo: the mirrored cells are views, not editors — only the main chart has
// an undo stack (./history), and undoing there rewrites the symbol's set,
// which the cells then repaint. A cell never undoes anything of its own, so
// one chart's undo cannot reach into another chart's history; switching the
// main chart to a cell (making it the editor) starts a fresh stack.
import type { LinkGroup, LinkScope } from '../linkGroupsMath.ts'
import { timeToLogical } from './timeMap'

export interface MirrorInput {
  /** The scope's "Sync drawings" option. */
  on: boolean
  scope: LinkScope
  /** The mirroring chart's link group. */
  cellGroup: LinkGroup
  /** The group of the chart the drawings are made on (the main chart). */
  mainGroup: LinkGroup
}

/**
 * Whether a cell paints the drawings of the symbol it shows.
 *
 * Off: never — the cell is on its own, as a chart on TradingView without
 * drawing sync. On: a layout cell mirrors unless it and the main chart sit
 * in two different colour groups; a cell or main chart in no group counts
 * as part of the one shared workspace, so a layout that never used groups
 * keeps mirroring as it always did. The comparison grid has no editing
 * chart of its own, so there the option alone decides.
 */
export function mirrorsDrawings(i: MirrorInput): boolean {
  if (!i.on) return false
  if (i.scope !== 'layout') return true
  if (i.cellGroup && i.mainGroup && i.cellGroup !== i.mainGroup) return false
  return true
}

/** A change to a symbol's drawings, tagged with the chart that made it. */
export interface DrawingsEvent {
  sym: string
  /** 'main' for the main chart, a cell key ('c2', 'mc1') for a cell, 'storage' for a saved set. */
  origin: string
}

/**
 * Whether a chart with key `self` showing `sym` should act on an event: it
 * must be for its symbol and come from someone else. A chart never applies
 * its own change back onto itself, which is what keeps a round trip from
 * echoing.
 */
export function acceptsEvent(e: DrawingsEvent, self: string, sym: string): boolean {
  return e.origin !== self && e.sym === sym
}

/**
 * Where an anchor time (seconds) sits on another chart's bars (open times,
 * seconds, ascending): its fractional bar index there, so a 15m anchor at
 * 13:15 is a quarter of the way into the 13:00 bar on a 1h chart, and one
 * before the first bar or after the last is extrapolated at the edge
 * spacing. Null only with no bars to measure against.
 */
export function mapAnchor(targetTimes: readonly number[], t: number): number | null {
  return timeToLogical(targetTimes as number[], t)
}

/**
 * Pixel x of a (possibly fractional) bar index, given the chart's own
 * whole-bar mapping. lightweight-charts' logicalToCoordinate answers 0 for
 * anything but an integer, so a 15m anchor on a 1h chart (index 499.25)
 * landed on the left edge; this interpolates between the two bars around it
 * (or extrapolates one bar past the end, where the chart still answers).
 */
export function logicalToX(l: number, coord: (i: number) => number | null): number | null {
  if (!Number.isFinite(l)) return null
  const i = Math.floor(l)
  if (i === l) return coord(i)
  const a = coord(i)
  const b = coord(i + 1)
  if (a == null || b == null) return null
  return a + (l - i) * (b - a)
}
