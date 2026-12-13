// Indicator-on-indicator evaluation (the Pro terminal's computeAll, with cycle
// protection). An instance's `source` is either a price field ('close',
// 'volume', …) or another instance's output, written `uid.outputKey` — an RSI
// of an OBV, an SMA of Volume, a Z-score of MACD.
//
// Every instance has at most one source, so the dependencies form chains, and
// a cycle is found by walking a chain until it repeats. Kept free of runtime
// imports (defs and base sources are passed in) so the engine tests can run
// it directly under Node.
import type { CandleFlat } from '../../../services/market'
import type { Series } from './math'
import type { IndicatorDef, SourceKey } from './registry'
import { mapAligned } from './mtf.ts'

/**
 * Higher-timeframe bars an instance computes on (multi-timeframe input), and
 * the alignIndex map from chart bars to them (see ./mtf).
 */
export interface Frame {
  candles: CandleFlat[]
  idx: number[]
}

export interface GraphInstance {
  uid: string
  type: string
  params: Record<string, number>
  source: string
  visible: boolean
}

export interface Computed<I extends GraphInstance = GraphInstance> {
  inst: I
  def: IndicatorDef
  outputs: Record<string, Series>
  /** uid of the pane this instance draws in; null for the price pane. */
  host: string | null
}

export function sourceRef(source: string): { uid: string; key: string } | null {
  const dot = source.indexOf('.')
  return dot > 0 ? { uid: source.slice(0, dot), key: source.slice(dot + 1) } : null
}

/**
 * True when giving `uid` this source would make it depend on itself, directly
 * or through a chain. A chain that already loops (bad saved state) counts too.
 */
export function createsCycle(items: GraphInstance[], uid: string, source: string): boolean {
  const seen = new Set<string>()
  let ref = sourceRef(source)
  while (ref) {
    if (ref.uid === uid || seen.has(ref.uid)) return true
    seen.add(ref.uid)
    const id = ref.uid
    const next = items.find((i) => i.uid === id)
    if (!next) return false
    ref = sourceRef(next.source)
  }
  return false
}

/**
 * Compute every visible instance, plus any hidden ones a visible instance
 * reads from. Instances in a cycle, or reading a missing instance/output,
 * are skipped rather than thrown on.
 */
export function computeAll<I extends GraphInstance>(
  items: I[],
  candles: CandleFlat[],
  /** The def for an instance: a catalogue lookup by type, or — for a Pine
   *  script — one built from the script's run over these candles. */
  defOf: (inst: I, candles: CandleFlat[]) => IndicatorDef | null,
  baseSource: (key: SourceKey, c: CandleFlat[]) => number[],
  /** A higher timeframe to compute an instance on, or null for the chart's. */
  frameOf?: (inst: I, def: IndicatorDef) => Frame | null,
): Array<Computed<I>> {
  const byUid = new Map<string, I>()
  items.forEach((i) => byUid.set(i.uid, i))
  const done = new Map<string, Computed<I> | null>()
  const visiting = new Set<string>()

  const get = (uid: string): Computed<I> | null => {
    if (done.has(uid)) return done.get(uid) as Computed<I> | null
    const inst = byUid.get(uid)
    const def = inst ? defOf(inst, candles) : null
    if (!inst || !def || visiting.has(uid)) return null
    visiting.add(uid)
    let result: Computed<I> | null
    try {
      result = evaluate(inst, def)
    } finally {
      visiting.delete(uid)
    }
    done.set(uid, result)
    return result
  }

  const evaluate = (inst: I, def: IndicatorDef): Computed<I> | null => {
    const p: Record<string, number> = {}
    def.params.forEach((x) => (p[x.key] = inst.params[x.key] ?? x.default))
    const ref = def.sourced ? sourceRef(inst.source) : null
    let host: string | null = def.placement === 'pane' ? inst.uid : null
    if (!candles.length) return { inst, def, outputs: {}, host }
    if (!ref) {
      const key = (def.sourced ? inst.source : 'close') as SourceKey
      // A price overlay fed volume would squash the candles; give it a pane.
      if (def.placement === 'overlay' && key === 'volume') host = inst.uid
      const frame = frameOf ? frameOf(inst, def) : null
      if (frame && frame.candles.length) {
        const raw = def.compute(baseSource(key, frame.candles), frame.candles, p)
        // Markers (and the codes naming them) once per higher-timeframe bar.
        const once = new Set<string>()
        def.outputs.forEach((o) => {
          if (o.kind === 'signal') once.add(o.key)
          if (o.labelFrom) once.add(o.labelFrom.key)
        })
        const outputs: Record<string, Series> = {}
        for (const k in raw) outputs[k] = mapAligned(raw[k], frame.idx, once.has(k))
        return { inst, def, outputs, host }
      }
      return { inst, def, outputs: def.compute(baseSource(key, candles), candles, p), host }
    }
    const dep = get(ref.uid)
    const series = dep?.outputs[ref.key]
    if (!dep || !series) return null
    // An overlay draws where its source lives; a pane indicator gets its own.
    if (def.placement === 'overlay') host = dep.host
    // Interior gaps carry the last value forward (see onDefined); leading
    // warm-up stays NaN and is trimmed below.
    let last = NaN
    const src = series.map((v) => (v == null || !Number.isFinite(v) ? last : (last = v)))
    // Trim the source's warm-up so the dependent seeds on real values, then
    // pad back so indices keep lining up with candles.
    let f = src.findIndex((v) => Number.isFinite(v))
    if (f < 0) f = src.length
    const raw = def.compute(src.slice(f), candles.slice(f), p)
    const outputs: Record<string, Series> = {}
    for (const k in raw) {
      const pad: Series = Array(f).fill(null)
      outputs[k] = pad.concat(raw[k].map((v) => (v == null || !Number.isFinite(v) ? null : v)))
    }
    return { inst, def, outputs, host }
  }

  const out: Array<Computed<I>> = []
  items.forEach((inst) => {
    if (!inst.visible) return
    let c: Computed<I> | null = null
    try {
      c = get(inst.uid)
    } catch (e) {
      console.warn('indicator', inst.type, e)
    }
    if (c) out.push(c)
  })
  return out
}

// ---------------------------------------------------------------- placement

/**
 * Where the user put an instance (the pane menu's "Move to"), overriding the
 * pane its def gives it: 'main' = an overlay on the price pane, 'new' = a
 * pane of its own (even for an overlay), `{ with }` = into the pane owned by
 * that instance. Unset = the def's placement, exactly as before.
 */
export type PanePlacement = 'main' | 'new' | { with: string }

const UID_RE = /^[a-z0-9]{1,32}$/i

/** A stored placement back to a usable one; anything else is unset. */
export function cleanPlacement(raw: unknown): PanePlacement | undefined {
  if (raw === 'main' || raw === 'new') return raw
  if (raw && typeof raw === 'object') {
    const w = (raw as { with?: unknown }).with
    if (typeof w === 'string' && UID_RE.test(w)) return { with: w }
  }
  return undefined
}

/** One instance as the placement resolver sees it. */
export interface PlaceEntry {
  uid: string
  def: Pick<IndicatorDef, 'placement' | 'sourced'>
  source: string
  pane?: PanePlacement
}

/**
 * Where an instance draws: `host` = uid of the pane's owner (null = the price
 * pane), `scale` = the price scale in that pane ('right' = the pane's own
 * axis; 'ov_<uid>' = an overlay scale of its own, so an RSI moved onto the
 * candles or into the MACD pane keeps its 0–100 range).
 */
export interface Placed {
  host: string | null
  scale: string
}

/** The pane the def alone gives an instance: what computeAll's `host` is. */
export function naturalHost(
  uid: string,
  byUid: Map<string, PlaceEntry>,
  seen: Set<string> = new Set(),
): string | null {
  const e = byUid.get(uid)
  if (!e) return null
  if (e.def.placement === 'pane') return uid
  const ref = e.def.sourced ? sourceRef(e.source) : null
  if (!ref) return e.def.sourced && e.source === 'volume' ? uid : null
  if (seen.has(uid)) return null
  seen.add(uid)
  return byUid.has(ref.uid) ? naturalHost(ref.uid, byUid, seen) : null
}

/**
 * Resolve every instance's pane and scale, honouring the placements.
 *
 * `entries` are all the chart's instances (hidden ones included: an overlay
 * reading a hidden RSI still draws where that RSI would). `drawn` are the
 * ones on the chart now: `{ with }` an instance that is not drawn falls back
 * to the def's placement. An overlay reading another instance follows that
 * instance (pane and scale) unless it was placed itself, so moving RSI to
 * the price pane takes its SMA along. Cycles fall back to the def's pane.
 */
export function resolvePlacements(entries: PlaceEntry[], drawn?: Set<string>): Map<string, Placed> {
  const byUid = new Map<string, PlaceEntry>()
  entries.forEach((e) => byUid.set(e.uid, e))
  const done = new Map<string, Placed>()
  const visiting = new Set<string>()
  const own = (uid: string): Placed => ({ host: naturalHost(uid, byUid), scale: 'right' })

  const place = (uid: string): Placed => {
    const hit = done.get(uid)
    if (hit) return hit
    if (visiting.has(uid)) return own(uid)
    visiting.add(uid)
    let r: Placed
    try {
      r = decide(uid)
    } finally {
      visiting.delete(uid)
    }
    done.set(uid, r)
    return r
  }

  /** The def's placement, following a source instance like computeAll does. */
  const fallback = (e: PlaceEntry): Placed => {
    const ref = e.def.placement === 'overlay' && e.def.sourced ? sourceRef(e.source) : null
    if (ref && byUid.has(ref.uid) && !visiting.has(ref.uid)) return place(ref.uid)
    return own(e.uid)
  }

  const decide = (uid: string): Placed => {
    const e = byUid.get(uid)!
    const p = e.pane
    if (p === 'main') {
      const base = fallback(e)
      return { host: null, scale: base.host === null ? base.scale : 'ov_' + uid }
    }
    if (p === 'new') return { host: uid, scale: 'right' }
    if (p && typeof p === 'object' && p.with !== uid && byUid.has(p.with) && (!drawn || drawn.has(p.with))) {
      const t = place(p.with)
      const base = fallback(e)
      if (t.host !== null && t.host !== base.host) return { host: t.host, scale: 'ov_' + uid }
      return base
    }
    return fallback(e)
  }

  entries.forEach((e) => place(e.uid))
  return done
}

/**
 * The placement to store for a move, or null when the move lands where the
 * def would put the instance anyway (so storage keeps its old shape).
 */
export function normalizePlacement(
  entries: PlaceEntry[],
  uid: string,
  want: PanePlacement | null,
): PanePlacement | null {
  if (!want) return null
  const self = entries.find((e) => e.uid === uid)
  if (!self) return null
  const bare = entries.map((e) => (e.uid === uid ? { ...e, pane: undefined } : e))
  const base = resolvePlacements(bare).get(uid)!
  const next = resolvePlacements(bare.map((e) => (e.uid === uid ? { ...e, pane: want } : e))).get(uid)!
  return base.host === next.host && base.scale === next.scale ? null : want
}
