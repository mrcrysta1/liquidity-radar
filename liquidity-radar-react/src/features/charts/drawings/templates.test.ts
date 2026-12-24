// Named drawing templates per tool: save / apply / rename / delete / default,
// the 20-per-tool cap and the migration of the old single default.
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_TEMPLATE_NAME,
  MAX_TEMPLATES_PER_TOOL,
  cleanStyle,
  defaultTemplate,
  defaultTemplateName,
  migrateTemplates,
  parseTemplateStore,
  templatesOf,
} from './templates'
import {
  canSaveTemplate,
  deleteTemplate,
  renameTemplate,
  saveTemplate,
  setDefaultTemplate,
} from './templatesEdit'
import type { TemplateStore } from './templates'

const red = { color: '#FF1744', width: 2, dash: 'dashed' as const }
const blue = { color: '#2962FF', width: 1, dash: 'solid' as const, fontSize: 14 }

describe('drawing templates: save and apply', () => {
  it('saves a named style and lists it, without making it the default', () => {
    const s = saveTemplate({}, 'trend', 'Red dashed', red)
    expect(templatesOf(s, 'trend')).toEqual([{ name: 'Red dashed', style: red }])
    expect(defaultTemplate(s, 'trend')).toBeNull()
    expect(templatesOf(s, 'hline')).toEqual([])
  })

  it('saving under an existing name replaces that style in place', () => {
    let s = saveTemplate({}, 'trend', 'A', red)
    s = saveTemplate(s, 'trend', 'B', blue)
    s = saveTemplate(s, 'trend', 'A', blue)
    expect(templatesOf(s, 'trend').map((t) => t.name)).toEqual(['A', 'B'])
    expect(templatesOf(s, 'trend')[0].style).toEqual(blue)
  })

  it('trims the name and refuses an empty one (store unchanged)', () => {
    const s0: TemplateStore = {}
    expect(saveTemplate(s0, 'trend', '   ', red)).toBe(s0)
    const s = saveTemplate(s0, 'trend', '  Mine  ', red)
    expect(templatesOf(s, 'trend')[0].name).toBe('Mine')
  })

  it('keeps only known, well-typed style fields', () => {
    expect(cleanStyle({ color: '#fff', width: -1, dash: 'wavy', fontSize: 12, junk: 1 })).toEqual({
      color: '#fff',
      fontSize: 12,
    })
    expect(cleanStyle(null)).toEqual({})
  })

  it('the default is the style new drawings start with', () => {
    let s = saveTemplate({}, 'trend', 'A', red)
    s = saveTemplate(s, 'trend', 'B', blue)
    s = setDefaultTemplate(s, 'trend', 'B')
    expect(defaultTemplateName(s, 'trend')).toBe('B')
    expect(defaultTemplate(s, 'trend')).toEqual(blue)
    const cleared = setDefaultTemplate(s, 'trend', null)
    expect(defaultTemplate(cleared, 'trend')).toBeNull()
    expect(templatesOf(cleared, 'trend')).toHaveLength(2)
    // Unknown names and no-ops leave the store object alone.
    expect(setDefaultTemplate(s, 'trend', 'nope')).toBe(s)
    expect(setDefaultTemplate(s, 'trend', 'B')).toBe(s)
    expect(setDefaultTemplate(s, 'other', 'B')).toBe(s)
  })
})

describe('drawing templates: rename and delete', () => {
  const base = setDefaultTemplate(
    saveTemplate(saveTemplate({}, 'trend', 'A', red), 'trend', 'B', blue),
    'trend',
    'A',
  )

  it('renames and the default follows', () => {
    const s = renameTemplate(base, 'trend', 'A', 'Alpha')
    expect(templatesOf(s, 'trend').map((t) => t.name)).toEqual(['Alpha', 'B'])
    expect(defaultTemplateName(s, 'trend')).toBe('Alpha')
  })

  it('refuses a taken, empty or unknown name', () => {
    expect(renameTemplate(base, 'trend', 'A', 'B')).toBe(base)
    expect(renameTemplate(base, 'trend', 'A', '  ')).toBe(base)
    expect(renameTemplate(base, 'trend', 'Z', 'Y')).toBe(base)
    expect(renameTemplate(base, 'trend', 'A', 'A')).toBe(base)
  })

  it('deleting the default clears it; deleting the last one removes the tool', () => {
    const s = deleteTemplate(base, 'trend', 'A')
    expect(templatesOf(s, 'trend').map((t) => t.name)).toEqual(['B'])
    expect(defaultTemplate(s, 'trend')).toBeNull()
    const gone = deleteTemplate(s, 'trend', 'B')
    expect(gone).toEqual({})
    expect(deleteTemplate(base, 'trend', 'nope')).toBe(base)
  })

  it('deleting a non-default keeps the default', () => {
    const s = deleteTemplate(base, 'trend', 'B')
    expect(defaultTemplateName(s, 'trend')).toBe('A')
  })
})

describe('drawing templates: limits', () => {
  it('holds at most 20 per tool; an existing name can still be updated', () => {
    let s: TemplateStore = {}
    for (let i = 0; i < MAX_TEMPLATES_PER_TOOL; i++) s = saveTemplate(s, 'trend', 'T' + i, red)
    expect(templatesOf(s, 'trend')).toHaveLength(20)
    expect(canSaveTemplate(s, 'trend', 'T20')).toBe(false)
    expect(saveTemplate(s, 'trend', 'T20', red)).toBe(s)
    expect(canSaveTemplate(s, 'trend', 'T3')).toBe(true)
    expect(templatesOf(saveTemplate(s, 'trend', 'T3', blue), 'trend')[3].style).toEqual(blue)
    // Another tool has its own 20.
    expect(canSaveTemplate(s, 'hline', 'X')).toBe(true)
  })

  it('a stored list over the cap, with duplicates or junk, is cut down on read', () => {
    const items = Array.from({ length: 25 }, (_, i) => ({ name: 'T' + (i % 22), style: red }))
    items.push({ name: '', style: red }, null as never, { style: red } as never)
    const s = parseTemplateStore({ trend: { items, def: 'T1' }, bad: 'x', empty: { items: [] } })
    expect(templatesOf(s, 'trend')).toHaveLength(20)
    expect(defaultTemplateName(s, 'trend')).toBe('T1')
    expect(Object.keys(s)).toEqual(['trend'])
    // A default naming nothing is dropped.
    expect(
      defaultTemplateName(
        parseTemplateStore({ trend: { items: [{ name: 'A', style: red }], def: 'Z' } }),
        'trend',
      ),
    ).toBeNull()
  })
})

describe('drawing templates: migration', () => {
  it('an old single default becomes a "Default" template that is the default', () => {
    const s = migrateTemplates({ trend: red, ray: { color: '#0f0' } }, null)
    expect(templatesOf(s, 'trend')).toEqual([{ name: DEFAULT_TEMPLATE_NAME, style: red }])
    expect(defaultTemplate(s, 'trend')).toEqual(red)
    expect(defaultTemplate(s, 'ray')).toEqual({ color: '#0f0' })
  })

  it('v2 wins for a tool it knows; old-only tools are still brought over', () => {
    const v2 = saveTemplate({}, 'trend', 'Mine', blue)
    const s = migrateTemplates({ trend: red, ray: red }, v2)
    expect(templatesOf(s, 'trend')).toEqual([{ name: 'Mine', style: blue }])
    expect(defaultTemplate(s, 'trend')).toBeNull()
    expect(defaultTemplate(s, 'ray')).toEqual(red)
  })

  it('garbage in either key is ignored', () => {
    expect(migrateTemplates('x', [1, 2])).toEqual({})
    expect(migrateTemplates({ trend: { junk: 1 } }, null)).toEqual({})
  })
})
