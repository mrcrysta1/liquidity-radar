// Pine drawing objects — label.*, line.*, box.* and table.* — for the
// runtime (./runtime). Pure: no chart, no DOM, so Node runs it in the
// engine tests.
//
// Objects are references, as in Pine: `label.new` returns an id the script
// keeps (`var label lb = na`, then `label.set_xy(lb, …)` or `lb.set_xy(…)`),
// and an object lives until it is deleted. Past max_labels_count /
// max_lines_count / max_boxes_count (50 by default, 500 at most) the oldest
// go, as Pine's garbage collection does. X positions are bar indexes
// (xloc.bar_index, the default) or times (xloc.bar_time); at the end of a
// run they are turned into times, so the renderer can place them on any
// chart carrying those bars — and past the last bar, into the future.

/** A drawing id, as the script holds it. */
export class DrawRef {
  kind: DrawKind
  id: number
  constructor(kind: DrawKind, id: number) {
    this.kind = kind
    this.id = id
  }
}
export type DrawKind = 'label' | 'line' | 'box' | 'table' | 'linefill' | 'polyline'
type XLoc = 'bar_index' | 'bar_time'
type Extend = 'none' | 'left' | 'right' | 'both'

interface LabelObj {
  x: number
  y: number
  xloc: XLoc
  yloc: 'price' | 'abovebar' | 'belowbar'
  text: string
  color: string
  textcolor: string
  style: string
  size: string
  textalign: string
  tooltip: string
  /** font.family_default | font.family_monospace. */
  font: string
  /** text.format_bold / text.format_italic, joined ('' = none). */
  formatting: string
}
interface LineObj {
  x1: number
  y1: number
  x2: number
  y2: number
  xloc: XLoc
  extend: Extend
  color: string
  style: string
  width: number
}
interface BoxObj {
  left: number
  top: number
  right: number
  bottom: number
  xloc: XLoc
  extend: Extend
  border_color: string
  border_width: number
  border_style: string
  bgcolor: string
  text: string
  text_color: string
  text_size: string
  text_halign: string
  text_valign: string
  /** text.wrap_none | text.wrap_auto (wrap to the box width). */
  text_wrap: string
  font: string
  formatting: string
}
export interface PineTableCell {
  text: string
  bgcolor: string
  text_color: string
  text_size: string
  text_halign: string
  text_valign: string
  tooltip: string
  font: string
  formatting: string
  /** table.merge_cells: this cell spans more than one column / row … */
  colspan?: number
  rowspan?: number
  /** … and this one is covered by a span (the renderer skips it). */
  covered?: true
}
/** polyline.new(points, curved, closed, …): a Catmull-Rom curve or segments, optionally filled. */
interface PolyObj {
  pts: Array<{ x: number; y: number }>
  xloc: XLoc
  closed: boolean
  curved: boolean
  color: string
  fill: string
  style: string
  width: number
}
/** linefill.new(line1, line2, color): the area between two lines, shaded. */
interface FillObj {
  line1: number
  line2: number
  color: string
}
interface TableObj {
  position: string
  columns: number
  rows: number
  bgcolor: string
  frame_color: string
  frame_width: number
  border_color: string
  border_width: number
  cells: Map<string, PineTableCell>
  /** table.merge_cells ranges (inclusive, in table coordinates). */
  merges: Array<{ c0: number; r0: number; c1: number; r1: number }>
}

// ---- what a run hands the renderer (times in ms) ----
export interface PineLabelOut {
  t: number
  y: number
  yloc: LabelObj['yloc']
  text: string
  color: string
  textcolor: string
  style: string
  size: string
  textalign: string
  tooltip: string
  font: string
  formatting: string
}
export interface PineLineOut {
  t1: number
  y1: number
  t2: number
  y2: number
  extend: Extend
  color: string
  style: string
  width: number
}
export interface PineBoxOut {
  t1: number
  t2: number
  top: number
  bottom: number
  extend: Extend
  border_color: string
  border_width: number
  border_style: string
  bgcolor: string
  text: string
  text_color: string
  text_size: string
  text_halign: string
  text_valign: string
  text_wrap: string
  font: string
  formatting: string
}
export interface PineTableOut {
  position: string
  columns: number
  rows: number
  bgcolor: string
  frame_color: string
  frame_width: number
  border_color: string
  border_width: number
  /** rows × columns; null = an empty cell. */
  cells: Array<Array<PineTableCell | null>>
}
export interface PineLinefillOut {
  a: PineLineOut
  b: PineLineOut
  color: string
}
export interface PinePolylineOut {
  pts: Array<{ t: number; y: number }>
  closed: boolean
  curved: boolean
  color: string
  /** '' = no fill. */
  fill: string
  style: string
  width: number
}
export interface PineDrawingsOut {
  labels: PineLabelOut[]
  lines: PineLineOut[]
  boxes: PineBoxOut[]
  tables: PineTableOut[]
  linefills?: PineLinefillOut[]
  polylines?: PinePolylineOut[]
}

/**
 * A uniform Catmull-Rom spline through `pts`, as polyline.new(curved = true)
 * draws, `steps` samples per segment. An open curve has (n-1)·steps+1 points
 * and passes through every control point at a multiple of `steps`; a closed
 * one wraps around with n·steps+1 points, the last equal to the first. Fewer
 * than three points come back as they are.
 */
export function catmullRom<P extends { x: number; y: number }>(
  pts: P[],
  steps = 8,
  closed = false,
): Array<{ x: number; y: number }> {
  const n = pts.length
  if (n < 3) return closed && n === 2 ? [pts[0], pts[1], pts[0]] : pts.slice()
  const at = (i: number) => (closed ? pts[((i % n) + n) % n] : pts[Math.max(0, Math.min(n - 1, i))])
  const out: Array<{ x: number; y: number }> = []
  const segs = closed ? n : n - 1
  for (let s = 0; s < segs; s++) {
    const p0 = at(s - 1)
    const p1 = at(s)
    const p2 = at(s + 1)
    const p3 = at(s + 2)
    for (let k = 0; k < steps; k++) {
      const t = k / steps
      const t2 = t * t
      const t3 = t2 * t
      // the four Catmull-Rom basis weights
      const w0 = -t3 + 2 * t2 - t
      const w1 = 3 * t3 - 5 * t2 + 2
      const w2 = -3 * t3 + 4 * t2 + t
      const w3 = t3 - t2
      out.push({
        x: 0.5 * (w0 * p0.x + w1 * p1.x + w2 * p2.x + w3 * p3.x),
        y: 0.5 * (w0 * p0.y + w1 * p1.y + w2 * p2.y + w3 * p3.y),
      })
    }
  }
  const end = closed ? pts[0] : pts[n - 1]
  out.push({ x: end.x, y: end.y })
  return out
}

/** How the runtime reads a call's arguments: positional index, then name. */
export type ArgFn = (i: number, name: string) => unknown
interface Helpers {
  /** A colour value, normalised; '' for na / not a colour. */
  color(v: unknown): string
  num(v: unknown): number
  fail(msg: string): never
}
interface Bar {
  t: number
  h: number
  l: number
}

export const MAX_TABLES = 20
export const DEFAULT_DRAW_LIMIT = 50
export const MAX_DRAW_LIMIT = 500

/** Not a drawing call: the runtime carries on looking. */
export const NOT_DRAWING = Symbol('not-drawing')

const LABEL_SET: Record<string, Array<keyof LabelObj>> = {
  set_x: ['x'],
  set_y: ['y'],
  set_xy: ['x', 'y'],
  set_text: ['text'],
  set_color: ['color'],
  set_textcolor: ['textcolor'],
  set_style: ['style'],
  set_size: ['size'],
  set_textalign: ['textalign'],
  set_tooltip: ['tooltip'],
  set_xloc: ['x', 'xloc'],
  set_yloc: ['yloc'],
  set_text_font_family: ['font'],
  set_text_formatting: ['formatting'],
}
const LINE_SET: Record<string, Array<keyof LineObj>> = {
  set_x1: ['x1'],
  set_y1: ['y1'],
  set_x2: ['x2'],
  set_y2: ['y2'],
  set_xy1: ['x1', 'y1'],
  set_xy2: ['x2', 'y2'],
  set_color: ['color'],
  set_width: ['width'],
  set_style: ['style'],
  set_extend: ['extend'],
  set_xloc: ['x1', 'x2', 'xloc'],
}
const BOX_SET: Record<string, Array<keyof BoxObj>> = {
  set_left: ['left'],
  set_top: ['top'],
  set_right: ['right'],
  set_bottom: ['bottom'],
  set_lefttop: ['left', 'top'],
  set_rightbottom: ['right', 'bottom'],
  set_border_color: ['border_color'],
  set_border_width: ['border_width'],
  set_border_style: ['border_style'],
  set_bgcolor: ['bgcolor'],
  set_extend: ['extend'],
  set_text: ['text'],
  set_text_color: ['text_color'],
  set_text_size: ['text_size'],
  set_text_halign: ['text_halign'],
  set_text_valign: ['text_valign'],
  set_text_wrap: ['text_wrap'],
  set_text_font_family: ['font'],
  set_text_formatting: ['formatting'],
}
const TABLE_SET: Record<string, Array<keyof TableObj>> = {
  set_position: ['position'],
  set_bgcolor: ['bgcolor'],
  set_frame_color: ['frame_color'],
  set_frame_width: ['frame_width'],
  set_border_color: ['border_color'],
  set_border_width: ['border_width'],
}
const CELL_SET: Record<string, keyof PineTableCell> = {
  cell_set_text: 'text',
  cell_set_bgcolor: 'bgcolor',
  cell_set_text_color: 'text_color',
  cell_set_text_size: 'text_size',
  cell_set_text_halign: 'text_halign',
  cell_set_text_valign: 'text_valign',
  cell_set_tooltip: 'tooltip',
  cell_set_text_font_family: 'font',
  cell_set_text_formatting: 'formatting',
}

const isColorField = (k: string) => /color$/.test(k)
const NUM_FIELDS = new Set(['x', 'y', 'x1', 'y1', 'x2', 'y2', 'left', 'top', 'right', 'bottom', 'width', 'border_width', 'frame_width', 'columns', 'rows'])

/** A run's drawing objects. */
export function createDrawings(h: Helpers) {
  let seq = 0
  const labels = new Map<number, LabelObj>()
  const lines = new Map<number, LineObj>()
  const boxes = new Map<number, BoxObj>()
  const tables = new Map<number, TableObj>()
  const fills = new Map<number, FillObj>()
  const polys = new Map<number, PolyObj>()
  const limit = {
    label: DEFAULT_DRAW_LIMIT,
    line: DEFAULT_DRAW_LIMIT,
    box: DEFAULT_DRAW_LIMIT,
    polyline: DEFAULT_DRAW_LIMIT,
  }
  const mapOf = (k: DrawKind): Map<number, object> =>
    k === 'label'
      ? labels
      : k === 'line'
        ? lines
        : k === 'box'
          ? boxes
          : k === 'linefill'
            ? fills
            : k === 'polyline'
              ? polys
              : tables

  const str = (v: unknown, def = '') => (v == null || (typeof v === 'number' && Number.isNaN(v)) ? def : String(v))
  const field = (k: string, v: unknown): unknown =>
    isColorField(k) ? h.color(v) : NUM_FIELDS.has(k) ? h.num(v) : str(v)

  function add<T extends object>(kind: DrawKind, m: Map<number, T>, o: T): DrawRef {
    const id = ++seq
    m.set(id, o)
    if (kind !== 'table') {
      // Pine's garbage collection: the oldest objects past the limit go.
      const max = kind === 'linefill' ? MAX_DRAW_LIMIT : limit[kind]
      while (m.size > max) m.delete(m.keys().next().value as number)
    } else if (m.size > MAX_TABLES) h.fail(`More than ${MAX_TABLES} tables`)
    return new DrawRef(kind, id)
  }
  /** The object behind a ref; null for na or a deleted object. */
  function obj<T>(ref: unknown, kind: DrawKind): T | null {
    if (!(ref instanceof DrawRef)) {
      if (ref == null || (typeof ref === 'number' && Number.isNaN(ref))) return null
      h.fail(`${kind}.* expects a ${kind} id`)
    }
    const r = ref as DrawRef
    if (r.kind !== kind) h.fail(`Expected a ${kind} id but got a ${r.kind}`)
    return (mapOf(kind).get(r.id) as T) ?? null
  }
  const xlocOf = (v: unknown): XLoc => (v === 'bar_time' ? 'bar_time' : 'bar_index')
  const extendOf = (v: unknown): Extend =>
    v === 'left' || v === 'right' || v === 'both' ? v : 'none'

  /** Handle one `label.*` / `line.*` / `box.*` / `table.*` call. */
  function call(f: string, a: ArgFn): unknown {
    const dot = f.indexOf('.')
    const kind = f.slice(0, dot) as DrawKind
    const fn = f.slice(dot + 1)
    if (!['label', 'line', 'box', 'table', 'linefill', 'polyline'].includes(kind)) return NOT_DRAWING
    if (kind === 'linefill') return fillCall(fn, a)
    if (kind === 'polyline') {
      if (fn === 'new') {
        const pts = a(0, 'points')
        const fill = a(5, 'fill_color')
        return add('polyline', polys, {
          pts: Array.isArray(pts) ? (pts as Array<{ x: number; y: number }>) : [],
          curved: a(1, 'curved') === true || a(1, 'curved') === 1,
          closed: a(2, 'closed') === true || a(2, 'closed') === 1,
          xloc: xlocOf(a(3, 'xloc')),
          color: a(4, 'line_color') === undefined ? '#2962ff' : h.color(a(4, 'line_color')),
          fill: fill === undefined ? '' : h.color(fill),
          style: str(a(6, 'line_style'), 'solid'),
          width: Math.max(1, h.num(a(7, 'line_width')) || 1),
        })
      }
      if (fn === 'delete') {
        const ref = a(0, 'id')
        if (ref instanceof DrawRef && ref.kind === 'polyline') polys.delete(ref.id)
        return null
      }
      return NOT_DRAWING
    }
    if (fn === 'new') {
      if (kind === 'label') {
        const yloc = a(4, 'yloc')
        return add('label', labels, {
          x: h.num(a(0, 'x')),
          y: h.num(a(1, 'y')),
          text: str(a(2, 'text')),
          xloc: xlocOf(a(3, 'xloc')),
          yloc: yloc === 'abovebar' || yloc === 'belowbar' ? yloc : 'price',
          color: a(5, 'color') === undefined ? '#2962ff' : h.color(a(5, 'color')),
          style: str(a(6, 'style'), 'label_down'),
          textcolor: a(7, 'textcolor') === undefined ? '#ffffff' : h.color(a(7, 'textcolor')),
          size: str(a(8, 'size'), 'normal'),
          textalign: str(a(9, 'textalign'), 'center'),
          tooltip: str(a(10, 'tooltip')),
          font: str(a(11, 'text_font_family'), 'default'),
          formatting: str(a(12, 'text_formatting')),
        })
      }
      if (kind === 'line')
        return add('line', lines, {
          x1: h.num(a(0, 'x1')),
          y1: h.num(a(1, 'y1')),
          x2: h.num(a(2, 'x2')),
          y2: h.num(a(3, 'y2')),
          xloc: xlocOf(a(4, 'xloc')),
          extend: extendOf(a(5, 'extend')),
          color: a(6, 'color') === undefined ? '#2962ff' : h.color(a(6, 'color')),
          style: str(a(7, 'style'), 'solid'),
          width: Math.max(1, h.num(a(8, 'width')) || 1),
        })
      if (kind === 'box')
        return add('box', boxes, {
          left: h.num(a(0, 'left')),
          top: h.num(a(1, 'top')),
          right: h.num(a(2, 'right')),
          bottom: h.num(a(3, 'bottom')),
          border_color: a(4, 'border_color') === undefined ? '#2962ff' : h.color(a(4, 'border_color')),
          border_width: a(5, 'border_width') === undefined ? 1 : h.num(a(5, 'border_width')) || 0,
          border_style: str(a(6, 'border_style'), 'solid'),
          extend: extendOf(a(7, 'extend')),
          xloc: xlocOf(a(8, 'xloc')),
          bgcolor: a(9, 'bgcolor') === undefined ? 'rgba(41,98,255,0.20)' : h.color(a(9, 'bgcolor')),
          text: str(a(10, 'text')),
          text_size: str(a(11, 'text_size'), 'auto'),
          text_color: a(12, 'text_color') === undefined ? '#000000' : h.color(a(12, 'text_color')),
          text_halign: str(a(13, 'text_halign'), 'center'),
          text_valign: str(a(14, 'text_valign'), 'center'),
          text_wrap: str(a(15, 'text_wrap'), 'none'),
          font: str(a(16, 'text_font_family'), 'default'),
          formatting: str(a(17, 'text_formatting')),
        })
      return add('table', tables, {
        position: str(a(0, 'position'), 'top_right'),
        columns: Math.max(1, Math.min(100, Math.floor(h.num(a(1, 'columns'))) || 1)),
        rows: Math.max(1, Math.min(500, Math.floor(h.num(a(2, 'rows'))) || 1)),
        bgcolor: h.color(a(3, 'bgcolor')),
        frame_color: h.color(a(4, 'frame_color')),
        frame_width: h.num(a(5, 'frame_width')) || 0,
        border_color: h.color(a(6, 'border_color')),
        border_width: h.num(a(7, 'border_width')) || 0,
        cells: new Map(),
        merges: [],
      })
    }
    const ref = a(0, 'id')
    if (fn === 'delete') {
      if (ref instanceof DrawRef && ref.kind === kind) mapOf(kind).delete(ref.id)
      return null
    }
    if (fn === 'copy') {
      const o = obj<object>(ref, kind)
      if (!o) return NaN
      const c =
        kind === 'table'
          ? { ...o, cells: new Map((o as TableObj).cells), merges: (o as TableObj).merges.slice() }
          : { ...o }
      return add(kind, mapOf(kind) as Map<number, object>, c)
    }
    if (kind === 'table') return tableCall(fn, ref, a)
    const setters: Record<string, string[]> = kind === 'label' ? LABEL_SET : kind === 'line' ? LINE_SET : BOX_SET
    const fields = setters[fn]
    if (fields) {
      const o = obj<Record<string, unknown>>(ref, kind)
      if (!o) return null
      fields.forEach((k, i) => {
        // Named forms differ by setter (`box.set_bgcolor(id, color=…)`).
        let v = a(i + 1, k)
        if (v === undefined && isColorField(k)) v = a(-1, 'color')
        if (k === 'xloc') o.xloc = xlocOf(v)
        else if (k === 'extend') o.extend = extendOf(v)
        else o[k] = field(k, v)
      })
      return null
    }
    if (fn.startsWith('get_')) {
      const k = fn.slice(4)
      const o = obj<Record<string, unknown>>(ref, kind)
      if (kind === 'line' && k === 'price') {
        if (!o) return NaN
        const l = o as unknown as LineObj
        const x = h.num(a(1, 'x'))
        return l.x2 === l.x1 ? l.y1 : l.y1 + ((l.y2 - l.y1) * (x - l.x1)) / (l.x2 - l.x1)
      }
      if (!o || !(k in o)) return NaN
      return o[k]
    }
    return NOT_DRAWING
  }

  function fillCall(fn: string, a: ArgFn): unknown {
    const lineId = (v: unknown): number => {
      if (v instanceof DrawRef && v.kind === 'line') return v.id
      if (v == null || (typeof v === 'number' && Number.isNaN(v))) return -1
      return h.fail('linefill.new expects two line ids')
    }
    if (fn === 'new')
      return add('linefill', fills, {
        line1: lineId(a(0, 'line1')),
        line2: lineId(a(1, 'line2')),
        color: a(2, 'color') === undefined ? 'rgba(41,98,255,0.20)' : h.color(a(2, 'color')),
      })
    const ref = a(0, 'id')
    if (fn === 'delete') {
      if (ref instanceof DrawRef && ref.kind === 'linefill') fills.delete(ref.id)
      return null
    }
    const o = obj<FillObj>(ref, 'linefill')
    if (fn === 'set_color') {
      if (o) o.color = h.color(a(1, 'color'))
      return null
    }
    if (fn === 'get_line1' || fn === 'get_line2') {
      const id = o ? (fn === 'get_line1' ? o.line1 : o.line2) : -1
      return lines.has(id) ? new DrawRef('line', id) : NaN
    }
    return NOT_DRAWING
  }

  function tableCall(fn: string, ref: unknown, a: ArgFn): unknown {
    const t = obj<TableObj>(ref, 'table')
    if (fn === 'cell') {
      if (!t) return null
      const col = Math.floor(h.num(a(1, 'column')))
      const row = Math.floor(h.num(a(2, 'row')))
      if (!(col >= 0 && col < t.columns && row >= 0 && row < t.rows))
        h.fail(`table.cell: cell (${col}, ${row}) is outside the ${t.columns}×${t.rows} table`)
      t.cells.set(col + ',' + row, {
        text: str(a(3, 'text')),
        text_color: a(6, 'text_color') === undefined ? '#000000' : h.color(a(6, 'text_color')),
        text_halign: str(a(7, 'text_halign'), 'center'),
        text_valign: str(a(8, 'text_valign'), 'center'),
        text_size: str(a(9, 'text_size'), 'normal'),
        bgcolor: h.color(a(10, 'bgcolor')),
        tooltip: str(a(11, 'tooltip')),
        font: str(a(12, 'text_font_family'), 'default'),
        formatting: str(a(13, 'text_formatting')),
      })
      return null
    }
    const cellField = CELL_SET[fn]
    if (cellField) {
      if (!t) return null
      const key = Math.floor(h.num(a(1, 'column'))) + ',' + Math.floor(h.num(a(2, 'row')))
      const cell = t.cells.get(key)
      const v = a(3, cellField)
      if (cell) cell[cellField] = (isColorField(cellField) ? h.color(v) : str(v)) as never
      return null
    }
    if (fn === 'clear') {
      if (!t) return null
      const c0 = Math.floor(h.num(a(1, 'start_column')) || 0)
      const r0 = Math.floor(h.num(a(2, 'start_row')) || 0)
      const c1v = a(3, 'end_column')
      const r1v = a(4, 'end_row')
      const c1 = c1v === undefined ? c0 : Math.floor(h.num(c1v))
      const r1 = r1v === undefined ? r0 : Math.floor(h.num(r1v))
      for (let c = c0; c <= c1; c++) for (let r = r0; r <= r1; r++) t.cells.delete(c + ',' + r)
      return null
    }
    if (fn === 'merge_cells') {
      if (!t) return null
      const c0 = Math.floor(h.num(a(1, 'start_column')))
      const r0 = Math.floor(h.num(a(2, 'start_row')))
      const c1 = Math.floor(h.num(a(3, 'end_column')))
      const r1 = Math.floor(h.num(a(4, 'end_row')))
      if (!(c0 >= 0 && r0 >= 0 && c1 >= c0 && r1 >= r0 && c1 < t.columns && r1 < t.rows))
        h.fail(`table.merge_cells: range (${c0}, ${r0})–(${c1}, ${r1}) is not inside the ${t.columns}×${t.rows} table`)
      // As on TradingView, merged ranges may not overlap.
      for (const m of t.merges)
        if (c0 <= m.c1 && c1 >= m.c0 && r0 <= m.r1 && r1 >= m.r0) h.fail('table.merge_cells: the ranges overlap')
      if (c0 !== c1 || r0 !== r1) t.merges.push({ c0, r0, c1, r1 })
      return null
    }
    const fields = TABLE_SET[fn]
    if (fields) {
      if (!t) return null
      const k = fields[0]
      ;(t as unknown as Record<string, unknown>)[k] = field(k, a(1, k))
      return null
    }
    return NOT_DRAWING
  }

  /** `label.all` & co: the live objects' ids, oldest first. */
  function all(kind: DrawKind): DrawRef[] {
    return [...mapOf(kind).keys()].map((id) => new DrawRef(kind, id))
  }

  function setLimits(l: { label?: number; line?: number; box?: number; polyline?: number }): void {
    const clamp = (v: number | undefined, d: number) =>
      v == null || !isFinite(v) ? d : Math.max(1, Math.min(MAX_DRAW_LIMIT, Math.floor(v)))
    limit.label = clamp(l.label, limit.label)
    limit.line = clamp(l.line, limit.line)
    limit.box = clamp(l.box, limit.box)
    limit.polyline = clamp(l.polyline, limit.polyline)
  }

  /** Everything still alive, x positions as times over `bars`. */
  function output(bars: Bar[]): PineDrawingsOut | undefined {
    if (!labels.size && !lines.size && !boxes.size && !tables.size && !polys.size) return undefined
    const lineOut = new Map<number, PineLineOut>()
    const n = bars.length
    const step = n > 1 ? bars[n - 1].t - bars[n - 2].t : 60000
    const timeOf = (x: number, xloc: XLoc): number => {
      if (xloc === 'bar_time') return x
      const i = Math.round(x)
      if (i >= 0 && i < n) return bars[i].t
      return i >= n ? bars[n - 1].t + (i - n + 1) * step : bars[0].t + i * step
    }
    const barAt = (x: number, xloc: XLoc): Bar | undefined => {
      if (xloc === 'bar_index') return bars[Math.round(x)]
      let lo = 0
      let hi = n - 1
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1
        if (bars[mid].t <= x) lo = mid
        else hi = mid - 1
      }
      return bars[lo]?.t === x ? bars[lo] : undefined
    }
    const ok = (...v: number[]) => v.every((x) => isFinite(x))
    const out: PineDrawingsOut = { labels: [], lines: [], boxes: [], tables: [] }
    for (const l of labels.values()) {
      let y = l.y
      if (l.yloc !== 'price') {
        const b = barAt(l.x, l.xloc)
        y = b ? (l.yloc === 'abovebar' ? b.h : b.l) : NaN
      }
      if (!ok(l.x, y)) continue
      out.labels.push({
        t: timeOf(l.x, l.xloc),
        y,
        yloc: l.yloc,
        text: l.text,
        color: l.color,
        textcolor: l.textcolor,
        style: l.style,
        size: l.size,
        textalign: l.textalign,
        tooltip: l.tooltip,
        font: l.font,
        formatting: l.formatting,
      })
    }
    for (const [id, l] of lines) {
      if (!ok(l.x1, l.y1, l.x2, l.y2)) continue
      const lo: PineLineOut = {
        t1: timeOf(l.x1, l.xloc),
        y1: l.y1,
        t2: timeOf(l.x2, l.xloc),
        y2: l.y2,
        extend: l.extend,
        color: l.color,
        style: l.style,
        width: l.width,
      }
      out.lines.push(lo)
      lineOut.set(id, lo)
    }
    for (const pl of polys.values()) {
      // Points with a na coordinate drop out, as on TradingView.
      const pts = pl.pts.filter((p) => ok(p.x, p.y)).map((p) => ({ t: timeOf(p.x, pl.xloc), y: p.y }))
      if (pts.length < 2) continue
      ;(out.polylines ??= []).push({
        pts,
        closed: pl.closed,
        curved: pl.curved,
        color: pl.color,
        fill: pl.fill,
        style: pl.style,
        width: pl.width,
      })
    }
    for (const fl of fills.values()) {
      const la = lineOut.get(fl.line1)
      const lb = lineOut.get(fl.line2)
      if (la && lb && fl.color) (out.linefills ??= []).push({ a: la, b: lb, color: fl.color })
    }
    for (const b of boxes.values()) {
      if (!ok(b.left, b.top, b.right, b.bottom)) continue
      out.boxes.push({
        t1: timeOf(b.left, b.xloc),
        t2: timeOf(b.right, b.xloc),
        top: b.top,
        bottom: b.bottom,
        extend: b.extend,
        border_color: b.border_color,
        border_width: b.border_width,
        border_style: b.border_style,
        bgcolor: b.bgcolor,
        text: b.text,
        text_color: b.text_color,
        text_size: b.text_size,
        text_halign: b.text_halign,
        text_valign: b.text_valign,
        text_wrap: b.text_wrap,
        font: b.font,
        formatting: b.formatting,
      })
    }
    for (const t of tables.values()) {
      const cells: Array<Array<PineTableCell | null>> = []
      for (let r = 0; r < t.rows; r++) {
        const row: Array<PineTableCell | null> = []
        for (let c = 0; c < t.columns; c++) row.push(t.cells.get(c + ',' + r) ?? null)
        cells.push(row)
      }
      // Merged ranges: the first cell carries the span (an unset one becomes
      // an empty cell), the rest are covered — which also keeps their rows
      // and columns in the layout below.
      for (const m of t.merges) {
        const head: PineTableCell = cells[m.r0][m.c0] ?? {
          text: '',
          bgcolor: '',
          text_color: '',
          text_size: 'normal',
          text_halign: 'center',
          text_valign: 'center',
          tooltip: '',
          font: 'default',
          formatting: '',
        }
        cells[m.r0][m.c0] = { ...head, colspan: m.c1 - m.c0 + 1, rowspan: m.r1 - m.r0 + 1 }
        for (let r = m.r0; r <= m.r1; r++)
          for (let c = m.c0; c <= m.c1; c++)
            if (r !== m.r0 || c !== m.c0) cells[r][c] = { ...(cells[r][c] ?? head), covered: true }
      }
      // Rows and columns no cell was ever set in take no room, as on
      // TradingView (a script that skips its "no data" rows leaves gaps in
      // its row numbering; they must not render as empty striped rows).
      const filled = cells.filter((row) => row.some((x) => !!x))
      cells.length = 0
      cells.push(...filled)
      let cols = t.columns
      while (cols > 0 && cells.every((row) => !row[cols - 1])) cols--
      if (!cells.length || !cols) continue
      out.tables.push({
        position: t.position,
        columns: cols,
        rows: cells.length,
        bgcolor: t.bgcolor,
        frame_color: t.frame_color,
        frame_width: t.frame_width,
        border_color: t.border_color,
        border_width: t.border_width,
        cells: cells.map((row) => row.slice(0, cols)),
      })
    }
    return out
  }

  return { call, all, setLimits, output }
}
export type Drawings = ReturnType<typeof createDrawings>
