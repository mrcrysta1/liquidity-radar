// Named drawing templates per tool, as TradingView's "Save as template" on
// the drawing toolbar: a tool keeps a list of styles under names the user
// gave them, any one of which can be applied to the selected drawing, and
// one of which can be the default new drawings start with. Pure — plain
// data in, plain data out — so the store wrapper (../drawTools) and the
// tests agree. Storage is the wrapper's job; the edits (save, rename,
// delete, default) are in ./templatesEdit, loaded with the templates menu.
//
// The previous shape (one unnamed default style per tool under
// 'lr-drawTemplates') is read once and becomes a template called "Default"
// that is also the tool's default, so nothing the user saved is lost.

export const TEMPLATES_KEY_V1 = 'lr-drawTemplates'
export const TEMPLATES_KEY_V2 = 'lr-drawTemplates-v2'
export const MAX_TEMPLATES_PER_TOOL = 20
export const DEFAULT_TEMPLATE_NAME = 'Default'
export const TEMPLATE_NAME_MAX = 40

export type TemplateDash = 'solid' | 'dashed' | 'dotted'

/** The style a template carries — the fields the selection toolbar edits. */
export interface DrawStyle {
  color?: string
  width?: number
  dash?: TemplateDash
  fontSize?: number
}

export interface NamedTemplate {
  name: string
  style: DrawStyle
}

export interface ToolTemplates {
  items: NamedTemplate[]
  /** Name of the template new drawings of the tool start with, if any. */
  def?: string
}

/** Tool id -> its templates. Tools without templates are absent. */
export type TemplateStore = Record<string, ToolTemplates>

const DASHES: readonly TemplateDash[] = ['solid', 'dashed', 'dotted']

/** A style with only the known, well-typed fields. */
export function cleanStyle(raw: unknown): DrawStyle {
  const s = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const out: DrawStyle = {}
  if (typeof s.color === 'string' && s.color) out.color = s.color
  if (typeof s.width === 'number' && Number.isFinite(s.width) && s.width > 0) out.width = s.width
  if (typeof s.dash === 'string' && (DASHES as readonly string[]).includes(s.dash))
    out.dash = s.dash as TemplateDash
  if (typeof s.fontSize === 'number' && Number.isFinite(s.fontSize) && s.fontSize > 0)
    out.fontSize = s.fontSize
  return out
}

/** A usable template name: trimmed, capped; '' when there is none. */
export function cleanName(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().slice(0, TEMPLATE_NAME_MAX) : ''
}

function cleanTool(raw: unknown): ToolTemplates | null {
  const t = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null
  if (!t || !Array.isArray(t.items)) return null
  const seen = new Set<string>()
  const items: NamedTemplate[] = []
  for (const it of t.items) {
    const name = cleanName((it as Record<string, unknown> | null)?.name)
    if (!name || seen.has(name)) continue
    seen.add(name)
    items.push({ name, style: cleanStyle((it as Record<string, unknown>).style) })
    if (items.length >= MAX_TEMPLATES_PER_TOOL) break
  }
  if (!items.length) return null
  const def = cleanName(t.def)
  return seen.has(def) ? { items, def } : { items }
}

/** Stored v2 state, whatever shape it is in, as a valid store. */
export function parseTemplateStore(raw: unknown): TemplateStore {
  const src =
    raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const out: TemplateStore = {}
  for (const [tool, v] of Object.entries(src)) {
    const t = cleanTool(v)
    if (t) out[tool] = t
  }
  return out
}

/**
 * The store to start from: the saved v2 list, plus every tool the old
 * single-default key knew that v2 does not — each becomes a "Default"
 * template that is also the tool's default, exactly what it did before.
 */
export function migrateTemplates(v1: unknown, v2: unknown): TemplateStore {
  const out = parseTemplateStore(v2)
  const old =
    v1 && typeof v1 === 'object' && !Array.isArray(v1) ? (v1 as Record<string, unknown>) : {}
  for (const [tool, raw] of Object.entries(old)) {
    if (out[tool]) continue
    const style = cleanStyle(raw)
    if (!Object.keys(style).length) continue
    out[tool] = { items: [{ name: DEFAULT_TEMPLATE_NAME, style }], def: DEFAULT_TEMPLATE_NAME }
  }
  return out
}

export function templatesOf(store: TemplateStore, tool: string): NamedTemplate[] {
  return store[tool]?.items || []
}

export function defaultTemplateName(store: TemplateStore, tool: string): string | null {
  return store[tool]?.def || null
}

/** The style new drawings of `tool` start with, or null for the catalogue style. */
export function defaultTemplate(store: TemplateStore, tool: string): DrawStyle | null {
  const t = store[tool]
  if (!t || !t.def) return null
  const it = t.items.find((x) => x.name === t.def)
  return it ? it.style : null
}
