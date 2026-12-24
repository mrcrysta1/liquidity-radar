// Editing named drawing templates (./templates): save, rename, delete, set
// the default. Pure state transitions — the store wrapper (../drawTools)
// commits what comes back. Kept apart from the read side so only the
// templates menu, which loads on first open, carries this code; the chart
// itself needs just the default lookup and the migration.
import { MAX_TEMPLATES_PER_TOOL, cleanName, cleanStyle, templatesOf } from './templates'
import type { TemplateStore, ToolTemplates } from './templates'

/** Whether `name` can be saved: a usable name, and room for it unless it already exists. */
export function canSaveTemplate(store: TemplateStore, tool: string, name: unknown): boolean {
  const n = cleanName(name)
  if (!n) return false
  const items = templatesOf(store, tool)
  return items.some((x) => x.name === n) || items.length < MAX_TEMPLATES_PER_TOOL
}

/**
 * Save `style` under `name` for `tool`: a new template, or the new style of
 * an existing one of that name. Unchanged (same object) when the name is
 * unusable or the tool is full.
 */
export function saveTemplate(
  store: TemplateStore,
  tool: string,
  name: unknown,
  style: unknown,
): TemplateStore {
  if (!canSaveTemplate(store, tool, name)) return store
  const n = cleanName(name)
  const s = cleanStyle(style)
  const cur = store[tool] || { items: [] }
  const i = cur.items.findIndex((x) => x.name === n)
  const items =
    i === -1
      ? cur.items.concat({ name: n, style: s })
      : cur.items.map((x, j) => (j === i ? { name: n, style: s } : x))
  return { ...store, [tool]: { ...cur, items } }
}

/** Rename a template; the default follows it. Unchanged when `to` is unusable or taken. */
export function renameTemplate(
  store: TemplateStore,
  tool: string,
  from: string,
  to: unknown,
): TemplateStore {
  const cur = store[tool]
  const n = cleanName(to)
  if (!cur || !n || n === from) return store
  if (!cur.items.some((x) => x.name === from) || cur.items.some((x) => x.name === n)) return store
  const items = cur.items.map((x) => (x.name === from ? { ...x, name: n } : x))
  const next: ToolTemplates = { items }
  if (cur.def) next.def = cur.def === from ? n : cur.def
  return { ...store, [tool]: next }
}

/** Delete a template; a tool left with none disappears, and so does a default pointing at it. */
export function deleteTemplate(store: TemplateStore, tool: string, name: string): TemplateStore {
  const cur = store[tool]
  if (!cur || !cur.items.some((x) => x.name === name)) return store
  const items = cur.items.filter((x) => x.name !== name)
  const out = { ...store }
  if (!items.length) {
    delete out[tool]
    return out
  }
  const next: ToolTemplates = { items }
  if (cur.def && cur.def !== name) next.def = cur.def
  out[tool] = next
  return out
}

/** Make `name` the tool's default (null clears it). Unchanged for an unknown name. */
export function setDefaultTemplate(
  store: TemplateStore,
  tool: string,
  name: string | null,
): TemplateStore {
  const cur = store[tool]
  if (!cur) return store
  if (name === null) {
    if (!cur.def) return store
    return { ...store, [tool]: { items: cur.items } }
  }
  if (cur.def === name || !cur.items.some((x) => x.name === name)) return store
  return { ...store, [tool]: { items: cur.items, def: name } }
}
