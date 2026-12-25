// Indicator dropdown for the price-action chart: everything active on the left
// with its settings, and on the right TradingView's indicator dialog — one
// search across the built-in catalogue, the Pine examples, the TradingView
// ports and "My scripts" (features/charts/indicators/search), with
// Favourites / Built-ins / Community / My scripts tabs, a Recent section,
// a description per row and an info popover — plus a Pine editor tab (see
// PinePanel).
//
// It works against one chart's store: the main chart's by default, or a
// multi-chart panel's (variant 'panel': a small header button whose menu
// floats over the page, since panel cells clip their contents).
//
// An instance's settings have TradingView's three tabs: Inputs (params,
// source), Style (per-output colour / width / line style / visibility,
// precision, levels) and Visibility (interval groups). Templates save and
// re-apply a whole set; the star on a catalogue row makes it a favourite.
import { Fragment, lazy, Suspense, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, RefObject } from 'react'
import { revealLegend } from '../../features/charts/legendState'
import { createPortal } from 'react-dom'
import { SOURCES, instanceLabel, takesMtf, valueOutputs } from '../../features/charts/indicators/registry'
import { MTF_OPTIONS } from '../../features/charts/indicators/mtf'
import type { IndicatorDef } from '../../features/charts/indicators/registry'
import { STATUS_PARTS, TF_GROUPS, instanceDef, mainIndicatorStore } from '../../features/charts/indicators/store'
import type {
  IndicatorInstance,
  IndicatorStore,
  LineStyleName,
} from '../../features/charts/indicators/store'
import { outputLook } from '../../features/charts/indicators/render'
import {
  applyTemplate,
  cleanTemplateName,
  deleteTemplate,
  favourites,
  listTemplates,
  pushRecent,
  recents,
  saveTemplate,
  subscribeTemplates,
  toggleFavourite,
} from '../../features/charts/indicators/templates'
import {
  EXAMPLES_GROUP,
  buildIndex,
  highlight,
  inputsSummary,
  pineInputTitles,
  search,
} from '../../features/charts/indicators/search'
import type { SearchHit, SearchItem } from '../../features/charts/indicators/search'
import { PINE_TYPE, pineStatus, subscribePine } from '../../features/charts/pine/indicator'
// Saved Pine scripts (PinePanel's "My scripts", with their stars) are in the
// dialog's index; scripts.ts is light — the Pine entry module above is
// already imported here. The bundled examples are a few KB of source; the
// TradingView ports (~110 KB) load on demand when the dialog opens.
import { savedScripts, subscribeSavedScripts, toggleScriptFav } from '../../features/charts/pine/scripts'
import { PINE_EXAMPLES } from '../../features/charts/pine/examples'
import type { PineExample } from '../../features/charts/pine/examples'
import type { PineInput } from '../../features/charts/pine/runtime'
import { editPineInstance } from '../../features/charts/pine/draft'
import { onIndicatorSettingsRequest } from '../../features/charts/indicators/settingsRequest'
import { useFitMenu } from './useFitMenu'
import { useDismiss } from '../common/useDismiss'
// The Pine editor and its example scripts load on first open of the Pine tab,
// not with the first screen.
const PinePanel = lazy(() => import('./PinePanel').then((m) => ({ default: m.PinePanel })))

/**
 * A number setting that can be retyped. Clamping on every keystroke snapped a
 * cleared field straight back to the minimum, so selecting "14" and typing
 * "21" gave "121". The text is kept as typed; a value in range applies at
 * once, anything else is clamped (or restored) when the field loses focus.
 */
function NumberField({
  value,
  min,
  max,
  step,
  int,
  onCommit,
}: {
  value: number
  min?: number
  max?: number
  step?: number | 'any'
  int?: boolean
  onCommit: (v: number) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const clamp = (v: number) => {
    if (int) v = Math.round(v)
    if (min != null) v = Math.max(min, v)
    if (max != null) v = Math.min(max, v)
    return v
  }
  return (
    <input
      type="number"
      min={min}
      max={max}
      step={step}
      value={draft ?? String(value)}
      onChange={(e) => {
        const text = e.target.value
        setDraft(text)
        const v = Number(text)
        if (text !== '' && isFinite(v) && clamp(v) === v) onCommit(v)
      }}
      onBlur={() => {
        if (draft == null) return
        const v = Number(draft)
        if (draft !== '' && isFinite(v) && clamp(v) !== value) onCommit(clamp(v))
        setDraft(null)
      }}
    />
  )
}

/**
 * A source dropdown's options: the price fields, then every output of the
 * other indicators and scripts on the chart (indicator-on-indicator), as
 * the store offers them (options that would loop back are already left out).
 */
function SourceOptions({ options }: { options: Array<{ key: string; label: string }> }) {
  const isPrice = (k: string) => SOURCES.some((s) => s.key === k)
  const price = options.filter((o) => isPrice(o.key))
  const inds = options.filter((o) => !isPrice(o.key))
  const opt = (o: { key: string; label: string }) => (
    <option key={o.key} value={o.key}>
      {o.label}
    </option>
  )
  return (
    <>
      <optgroup label="Price">{price.map(opt)}</optgroup>
      {inds.length > 0 && <optgroup label="Indicators">{inds.map(opt)}</optgroup>}
    </>
  )
}

/** One Pine input, in the same settings grid as a built-in's params. */
function PineInputField({
  store,
  inst,
  input,
}: {
  store: IndicatorStore
  inst: IndicatorInstance
  input: PineInput
}) {
  const cur = inst.pineInputs?.[input.key] ?? input.def
  const set = (v: number | boolean | string) => store.setPineInput(inst.uid, input.key, v)
  let field: React.ReactNode
  if (input.type === 'bool')
    field = <input type="checkbox" checked={!!cur} onChange={(e) => set(e.target.checked)} />
  else if (input.type === 'source')
    field = (
      <select value={String(cur)} onChange={(e) => set(e.target.value)}>
        <SourceOptions options={store.sourceOptions(inst.uid)} />
      </select>
    )
  else if (input.options)
    field = (
      <select value={String(cur)} onChange={(e) => set(e.target.value)}>
        {input.options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    )
  else if (input.type === 'string' || input.type === 'color')
    field = (
      <input
        type={input.type === 'color' && /^#[0-9a-f]{6}$/i.test(String(cur)) ? 'color' : 'text'}
        value={String(cur)}
        maxLength={200}
        onChange={(e) => set(e.target.value)}
      />
    )
  else
    field = (
      <NumberField
        min={input.min}
        max={input.max}
        step={input.step ?? (input.type === 'int' ? 1 : 'any')}
        int={input.type === 'int'}
        value={Number(cur)}
        onCommit={set}
      />
    )
  return (
    <label className={input.type === 'bool' ? 'pine-check' : undefined}>
      <span title={input.title}>{input.title}</span>
      {field}
    </label>
  )
}

/** A script's inputs; group= starts a heading that folds its section (long scripts on a phone). */
function PineInputList({
  store,
  inst,
  inputs,
}: {
  store: IndicatorStore
  inst: IndicatorInstance
  inputs: PineInput[]
}) {
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set())
  const toggle = (g: string) =>
    setFolded((s) => {
      const next = new Set(s)
      if (!next.delete(g)) next.add(g)
      return next
    })
  return inputs.map((input, i) => {
    const g = input.group
    const heading = g && g !== inputs[i - 1]?.group
    return (
      <Fragment key={input.key}>
        {heading && (
          <button
            type="button"
            className="pine-span pine-group"
            aria-expanded={!folded.has(g)}
            onClick={() => toggle(g)}
          >
            {folded.has(g) ? '▸' : '▾'} {g}
          </button>
        )}
        {!(g && folded.has(g)) && <PineInputField store={store} inst={inst} input={input} />}
      </Fragment>
    )
  })
}

/** `#rrggbb` for a colour input; rgba()/#rgb read, anything else grey. */
function toHex(c: string): string {
  const h = /^#([0-9a-f]{3}|[0-9a-f]{6})\b/i.exec(c)
  if (h)
    return h[1].length === 3
      ? '#' + h[1].split('').map((x) => x + x).join('')
      : '#' + h[1].toLowerCase()
  const r = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i.exec(c)
  if (!r) return '#888888'
  return (
    '#' +
    [r[1], r[2], r[3]]
      .map((x) => Math.round(Math.min(255, Number(x))).toString(16).padStart(2, '0'))
      .join('')
  )
}

/**
 * A picked colour, keeping the translucency the old one had: a band fill or a
 * faded basis line stays faded when only its hue is changed.
 */
function keepAlpha(hex: string, prev: string): string {
  const a = /rgba\([^)]*,\s*([\d.]+)\s*\)/i.exec(prev)
  if (!a || Number(a[1]) >= 1) return hex
  const n = parseInt(hex.slice(1), 16)
  return 'rgba(' + [(n >> 16) & 255, (n >> 8) & 255, n & 255].join(',') + ',' + a[1] + ')'
}

/** Guide levels as a comma list; applied when the field loses focus. */
function LevelsField({ value, onCommit }: { value: number[]; onCommit: (v: number[]) => void }) {
  const text = value.join(', ')
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <input
      type="text"
      value={draft ?? text}
      placeholder="none"
      aria-label="Levels"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft == null) return
        const next = draft
          .split(/[,;\s]+/)
          .filter(Boolean)
          .map(Number)
          .filter((x) => isFinite(x))
        if (next.join(', ') !== text) onCommit(next)
        setDraft(null)
      }}
    />
  )
}

const STYLE_NAMES: LineStyleName[] = ['solid', 'dashed', 'dotted']

/** The Style tab: how each output draws, the axis precision, guide levels. */
function StyleSettings({
  store,
  inst,
  def,
}: {
  store: IndicatorStore
  inst: IndicatorInstance
  def: IndicatorDef
}) {
  // Levels belong to a pane (on the price pane they would be prices).
  const hasLevels = def.placement === 'pane' || !!def.guides || !!def.hlines || !!inst.levels
  const levels = inst.levels ?? def.guides ?? (def.hlines || []).map((x) => x.price)
  return (
    <div className="ind-style pine-span">
      {def.outputs.map((o) => {
        const lk = outputLook(inst, o)
        const kind = o.kind || 'line'
        const lined = kind === 'line' || kind === 'step'
        const st = inst.styles?.[o.key]
        return (
          <div className="ind-style-row" key={o.key}>
            <input
              type="checkbox"
              checked={lk.visible}
              aria-label={'Show ' + o.label}
              onChange={(e) =>
                store.setStyle(inst.uid, o.key, { visible: e.target.checked ? undefined : false })
              }
            />
            <span className="ind-style-name" title={o.label}>
              {o.label}
            </span>
            <input
              type="color"
              value={toHex(lk.color)}
              aria-label={o.label + ' colour'}
              onChange={(e) =>
                store.setStyle(inst.uid, o.key, { color: keepAlpha(e.target.value, lk.color) })
              }
            />
            {lined ? (
              <>
                <select
                  value={lk.width}
                  aria-label={o.label + ' width'}
                  onChange={(e) => store.setStyle(inst.uid, o.key, { width: Number(e.target.value) })}
                >
                  {[1, 2, 3, 4].map((w) => (
                    <option key={w} value={w}>
                      {w}px
                    </option>
                  ))}
                </select>
                <select
                  value={st?.style ?? (o.dashed ? 'dashed' : 'solid')}
                  aria-label={o.label + ' line style'}
                  onChange={(e) =>
                    store.setStyle(inst.uid, o.key, { style: e.target.value as LineStyleName })
                  }
                >
                  {STYLE_NAMES.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </>
            ) : (
              <span className="ind-style-kind">{kind}</span>
            )}
          </div>
        )
      })}
      <div className="ind-style-opts">
        <label>
          <span>Precision</span>
          <select
            value={inst.precision ?? ''}
            onChange={(e) =>
              store.setPrecision(inst.uid, e.target.value === '' ? null : Number(e.target.value))
            }
          >
            <option value="">Default</option>
            {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        {hasLevels && (
          <label>
            <span>Levels</span>
            <LevelsField value={levels} onCommit={(v) => store.setLevels(inst.uid, v)} />
          </label>
        )}
        <button type="button" className="pine-btn sm" onClick={() => store.resetLook(inst.uid)}>
          Defaults
        </button>
      </div>
    </div>
  )
}

/** The Visibility tab: which interval groups the indicator shows on, and
 *  which parts of its legend row (TradingView's status line) are shown. */
function VisibilitySettings({ store, inst }: { store: IndicatorStore; inst: IndicatorInstance }) {
  return (
    <div className="ind-vis pine-span">
      {TF_GROUPS.map((g) => (
        <label key={g.key} className="pine-check">
          <input
            type="checkbox"
            checked={inst.tfVisibility?.[g.key] !== false}
            onChange={(e) => store.setTfVisible(inst.uid, g.key, e.target.checked)}
          />
          <span>{g.label}</span>
        </label>
      ))}
      <div className="ind-vis-sec">Status line</div>
      {STATUS_PARTS.map((part) => (
        <label key={part.key} className="pine-check">
          <input
            type="checkbox"
            checked={inst.status?.[part.key] !== false}
            onChange={(e) => store.setStatusLine(inst.uid, part.key, e.target.checked)}
          />
          <span>{part.label}</span>
        </label>
      ))}
    </div>
  )
}

/** Save the chart's set under a name, or apply / delete a saved one. */
function TemplateBar({ store, count }: { store: IndicatorStore; count: number }) {
  const [sel, setSel] = useState('')
  const [name, setName] = useState('')
  const [msg, setMsg] = useState('')
  const list = listTemplates()
  const chosen = list.some((t) => t.name === sel) ? sel : ''
  const save = () => {
    const n = cleanTemplateName(name)
    if (!n) return
    if (saveTemplate(n, store.getIndicators())) {
      setSel(n)
      setName('')
      setMsg('Saved')
    } else setMsg('Template list is full')
  }
  return (
    <div className="ind-tpl">
      <div className="ind-tpl-row">
        <select
          value={chosen}
          aria-label="Indicator templates"
          onChange={(e) => {
            setSel(e.target.value)
            setMsg('')
          }}
        >
          <option value="">Templates ({list.length})</option>
          {list.map((t) => (
            <option key={t.name} value={t.name}>
              {t.name} · {t.items.length}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="pine-btn sm"
          disabled={!chosen}
          title="Replace this chart's indicators with the template"
          onClick={() => {
            if (applyTemplate(store, chosen)) setMsg('Applied')
          }}
        >
          Apply
        </button>
        <button
          type="button"
          className="ind-icon danger"
          disabled={!chosen}
          title="Delete template"
          aria-label="Delete template"
          onClick={() => {
            deleteTemplate(chosen)
            setSel('')
            setMsg('')
          }}
        >
          <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
            <path d="M6 6 18 18M18 6 6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>
      </div>
      <div className="ind-tpl-row">
        <input
          type="text"
          value={name}
          maxLength={60}
          placeholder="Save current set as…"
          aria-label="Template name"
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') save()
          }}
        />
        <button
          type="button"
          className="pine-btn sm"
          disabled={!count || !cleanTemplateName(name)}
          onClick={save}
        >
          Save
        </button>
      </div>
      {msg && <div className="ind-tpl-msg">{msg}</div>}
    </div>
  )
}

function Star({ on }: { on: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
      <path
        d="m12 3.2 2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 17l-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8Z"
        fill={on ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function Eye({ on }: { on: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
      <path
        d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="12" r="2.6" fill="currentColor" />
      {!on && <path d="M4 20 20 4" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />}
    </svg>
  )
}

type Scope = 'all' | 'fav' | 'builtin' | 'community' | 'mine'
const SCOPES: Array<[Scope, string]> = [
  ['fav', 'Favourites'],
  ['builtin', 'Built-ins'],
  ['community', 'Community'],
  ['mine', 'My scripts'],
]

/** The TradingView ports, once their chunk has arrived (shared by every picker). */
let tvCache: PineExample[] | null = null

const inScope = (it: SearchItem, scope: Scope, favs: string[]): boolean => {
  switch (scope) {
    case 'all':
      return true
    case 'fav':
      return favs.indexOf(it.key) !== -1
    case 'builtin':
      return it.kind === 'builtin'
    case 'community':
      return it.kind === 'example' || it.kind === 'tv'
    default:
      return it.kind === 'mine'
  }
}

/** Hits bucketed under their group label, groups in order of their best hit. */
function groupHits(hits: SearchHit[]): Array<[string, SearchHit[]]> {
  const out = new Map<string, SearchHit[]>()
  for (const h of hits) {
    const arr = out.get(h.item.group)
    if (arr) arr.push(h)
    else out.set(h.item.group, [h])
  }
  return [...out.entries()]
}

function Info() {
  return (
    <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="1.7" />
      <path d="M12 11v6M12 7.6v.2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

/**
 * The catalogue column: TradingView's indicator dialog. One search box over
 * everything, scope tabs with counts, grouped and ranked rows (star, name
 * with the match highlighted, one-line description, kind), an info popover
 * per row and a Recent section. Up / Down / Enter pick from the keyboard.
 */
function SearchCatalogue({
  store,
  full,
  searchRef,
  focusKey,
}: {
  store: IndicatorStore
  full: boolean
  searchRef: RefObject<HTMLInputElement | null>
  /** Changes when the dialog opens from its button or "/": focus the search. */
  focusKey: number
}) {
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<Scope>('builtin')
  const [active, setActive] = useState(-1)
  const [info, setInfo] = useState<string | null>(null)
  const [tv, setTv] = useState<PineExample[] | null>(tvCache)
  const [savedGen, setSavedGen] = useState(0)
  const listId = useId()
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => subscribeSavedScripts(() => setSavedGen((n) => n + 1)), [])
  useEffect(() => {
    if (tv) return
    let on = true
    import('../../features/charts/pine/tvExamples')
      .then((m) => {
        tvCache = m.TV_EXAMPLES
        if (on) setTv(tvCache)
      })
      .catch(() => {
        /* the rest of the catalogue still works */
      })
    return () => {
      on = false
    }
  }, [tv])
  useEffect(() => {
    if (focusKey) searchRef.current?.focus()
  }, [focusKey, searchRef])

  // eslint-disable-next-line react-hooks/exhaustive-deps -- savedGen stands for the saved-scripts list
  const index = useMemo(() => buildIndex({ examples: PINE_EXAMPLES, tv: tv || [], mine: savedScripts() }), [tv, savedGen])
  // Starred: built-ins and community items in templates' favourites, saved scripts by their own star.
  const favs = favourites().concat(savedScripts().filter((s) => s.fav).map((s) => 'my:' + s.id))
  const q = query.trim()
  const hits = useMemo(() => search(index, query), [index, query])
  const counts = SCOPES.map(([s]) => hits.filter((h) => inScope(h.item, s, favs)).length)
  const shown = hits.filter((h) => inScope(h.item, scope, favs))
  // Recent (no query): the last eight added, whichever tab is open.
  const byKey = new Map(index.map((it) => [it.key, it]))
  const recent: SearchHit[] = q
    ? []
    : recents()
        .map((k) => byKey.get(k))
        .filter((it): it is SearchItem => !!it)
        .map((item) => ({ item, score: 0, ranges: [] }))
  const sections: Array<[string, SearchHit[]]> = recent.length ? [['Recent', recent], ...groupHits(shown)] : groupHits(shown)
  // The flat row order, for the keyboard.
  const rows = sections.flatMap(([, list]) => list)

  const add = (item: SearchItem) => {
    if (full) return
    if (item.def) store.addIndicator(item.def.id)
    // Pine: the same call PinePanel's "Add to chart" makes; the engine compiles it.
    else if (item.script && !store.addPineIndicator(item.script, item.name)) return
    pushRecent(item.key)
    // A folded legend showed nothing for the new one.
    if (store === mainIndicatorStore) revealLegend()
  }
  const star = (item: SearchItem) => {
    if (item.kind === 'mine') toggleScriptFav(item.key.slice(3))
    else toggleFavourite(item.key)
  }
  const move = (d: number) => {
    if (!rows.length) return
    const next = active < 0 ? (d > 0 ? 0 : rows.length - 1) : (active + d + rows.length) % rows.length
    setActive(next)
    listRef.current?.querySelector(`[data-row="${next}"]`)?.scrollIntoView?.({ block: 'nearest' })
  }
  const rowId = (i: number) => listId + 'r' + i

  return (
    <div className="ind-catalog">
      <input
        ref={searchRef}
        className="ind-search"
        type="search"
        placeholder="Search indicators, scripts…"
        value={query}
        role="combobox"
        aria-expanded="true"
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={active >= 0 && rows[active] ? rowId(active) : undefined}
        onChange={(e) => {
          const v = e.target.value
          // Typing searches everything; clearing goes back to a tab.
          if (v.trim() && !q) setScope('all')
          else if (!v.trim() && scope === 'all') setScope('builtin')
          setQuery(v)
          setActive(-1)
          setInfo(null)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            move(e.key === 'ArrowDown' ? 1 : -1)
          } else if (e.key === 'Enter') {
            const hit = rows[active] || (q ? rows[0] : undefined)
            if (hit) add(hit.item)
          }
        }}
        aria-label="Search indicators"
      />
      <div className="ind-tabs ind-stabs" role="tablist" aria-label="Indicator sources">
        {q && (
          <button type="button" role="tab" aria-selected={scope === 'all'} className={scope === 'all' ? 'on' : ''} onClick={() => setScope('all')}>
            All<span>{hits.length}</span>
          </button>
        )}
        {SCOPES.map(([s, label], i) => (
          <button
            key={s}
            type="button"
            role="tab"
            aria-selected={scope === s}
            className={scope === s ? 'on' : ''}
            onClick={() => {
              setScope(s)
              setActive(-1)
            }}
          >
            {label}
            <span>{counts[i]}</span>
          </button>
        ))}
      </div>
      <div className="ind-list" ref={listRef} id={listId} role="listbox" aria-label="Indicators">
        {!rows.length && (
          <div className="ind-empty">
            {q
              ? 'Nothing matches "' + q + '".'
              : scope === 'fav'
                ? 'Star an indicator or script to keep it here.'
                : scope === 'mine'
                  ? 'Nothing saved yet — the Pine editor’s Save keeps scripts here.'
                  : 'Nothing here yet.'}
          </div>
        )}
        {(() => {
          let i = -1
          return sections.map(([group, list]) => (
            <div key={group}>
              <div className="ind-group-lbl">{group}</div>
              {list.map((h) => {
                i++
                const it = h.item
                const idx = i
                const fav = favs.indexOf(it.key) !== -1
                const open = info === it.key
                return (
                  <Fragment key={group + '/' + it.key}>
                    <div className={'ind-add-row' + (active === idx ? ' kb' : '')} data-row={idx}>
                      <button
                        type="button"
                        id={rowId(idx)}
                        role="option"
                        aria-selected={active === idx}
                        className="ind-add"
                        disabled={full}
                        title={full ? 'Limit reached' : 'Add ' + it.name}
                        onClick={() => add(it)}
                        onMouseEnter={() => setActive(idx)}
                      >
                        <span className={'ind-dot' + (it.def ? '' : ' ind-dot-pine')} style={it.def ? { background: it.def.outputs[0]?.color } : undefined} />
                        <span className="ind-add-txt">
                          <span className="ind-add-name">
                            {highlight(it.name, h.ranges).map((p, k) =>
                              p.hit ? <mark key={k}>{p.text}</mark> : <Fragment key={k}>{p.text}</Fragment>,
                            )}
                            {h.via && <i className="ind-alias"> {h.via}</i>}
                          </span>
                          {it.desc && <span className="ind-add-desc">{it.desc}</span>}
                        </span>
                        <span className="ind-add-kind">{it.tag}</span>
                      </button>
                      <button
                        type="button"
                        className={'ind-icon ind-infob' + (open ? ' active' : '')}
                        aria-expanded={open}
                        aria-label={'About ' + it.name}
                        title="Details"
                        onClick={() => setInfo(open ? null : it.key)}
                      >
                        <Info />
                      </button>
                      <button
                        type="button"
                        className={'ind-icon ind-fav' + (fav ? ' on' : '')}
                        aria-pressed={fav}
                        aria-label={(fav ? 'Unstar ' : 'Star ') + it.name}
                        title={fav ? 'Remove from favourites' : 'Add to favourites'}
                        onClick={() => star(it)}
                      >
                        <Star on={fav} />
                      </button>
                    </div>
                    {open && (
                      <div className="ind-info-pop">
                        {it.desc && <div>{it.desc}</div>}
                        <div>
                          <b>Inputs</b>{' '}
                          {it.def ? inputsSummary(it.def) : pineInputTitles(it.script || '').join(' · ') || 'none'}
                        </div>
                        {it.def && (
                          <div>
                            <b>Plots</b> {valueOutputs(it.def).slice(0, 5).map((o) => o.label).join(' · ') || '—'}
                          </div>
                        )}
                        <div>
                          <b>{it.def ? (it.def.placement === 'pane' ? 'Own pane' : 'Price overlay') : 'Pine script'}</b>
                          {it.def ? '' : ' · ' + (it.group === EXAMPLES_GROUP ? 'bundled example' : it.group)}
                          {it.script && /^\s*strategy\s*\(/m.test(it.script) ? ' · strategy' : ''}
                        </div>
                      </div>
                    )}
                  </Fragment>
                )
              })}
            </div>
          ))
        })()}
      </div>
    </div>
  )
}

interface PickerProps {
  /** The chart's indicator set; the main chart's by default. */
  store?: IndicatorStore
  /** 'rail' is the main chart's toolbar button; 'panel' a panel header's. */
  variant?: 'rail' | 'panel'
  /** Names the chart in the button's label (panel variant). */
  chartLabel?: string
}

export function IndicatorPicker({
  store = mainIndicatorStore,
  variant = 'rail',
  chartLabel,
}: PickerProps = {}) {
  const {
    getIndicators,
    indicatorCount,
    maxIndicators,
    removeIndicator,
    resetIndicators,
    resetPineInputs,
    setParam,
    setSource,
    sourceOptions,
    toggleIndicator,
  } = store
  const panel = variant === 'panel'
  const [, force] = useState(0)
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<'catalog' | 'pine'>('catalog')
  // Bumped when the dialog opens to search (button, "/"): the search box takes focus.
  const [focusKey, setFocusKey] = useState(0)
  const [editing, setEditing] = useState<string | null>(null)
  const [settingsTab, setSettingsTab] = useState<'inputs' | 'style' | 'vis'>('inputs')
  const [pos, setPos] = useState<CSSProperties | null>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const openToSearch = () => {
    setTab('catalog')
    setEditing(null)
    setOpen(true)
    setFocusKey((n) => n + 1)
  }

  useEffect(() => store.subscribe(() => force((n) => n + 1)), [store])
  useEffect(() => subscribePine(() => force((n) => n + 1)), [])
  useEffect(() => subscribeTemplates(() => force((n) => n + 1)), [])
  useEffect(() => subscribeSavedScripts(() => force((n) => n + 1)), [])
  // The chart legend's gear (main chart only): open on that indicator's
  // settings, Inputs tab, and bring its row into view.
  useEffect(() => {
    if (store !== mainIndicatorStore) return
    return onIndicatorSettingsRequest((uid) => {
      if (!store.getIndicators().some((i) => i.uid === uid)) return
      setTab('catalog')
      setEditing(uid)
      setSettingsTab('inputs')
      setOpen(true)
      requestAnimationFrame(() =>
        requestAnimationFrame(() =>
          menuRef.current
            ?.querySelector(`[data-ind-uid="${CSS.escape(uid)}"]`)
            ?.scrollIntoView({ block: 'nearest' }),
        ),
      )
    })
  }, [store])

  // "/" on the chart (features/keyboard) opens the main chart's picker, as on TradingView.
  useEffect(() => {
    if (store !== mainIndicatorStore || panel) return
    const onOpen = () => openToSearch()
    window.addEventListener('lr:chart-indicators', onOpen)
    return () => window.removeEventListener('lr:chart-indicators', onOpen)
  }, [store, panel])

  // A panel's menu floats (position: fixed) under its button, kept on screen.
  useLayoutEffect(() => {
    if (!open || !panel) return
    const place = (e?: Event) => {
      // Scrolling the menu's own lists does not move its anchor.
      if (e && menuRef.current?.contains(e.target as Node)) return
      const r = wrapRef.current?.getBoundingClientRect()
      if (!r) return
      const w = Math.min(560, window.innerWidth - 16)
      const left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8))
      const top = Math.min(r.bottom + 6, Math.max(8, window.innerHeight - 200))
      setPos({ left, top, width: w, maxHeight: Math.max(200, window.innerHeight - top - 12) })
    }
    place()
    window.addEventListener('resize', place)
    // Passive: it only re-measures, so scrolling never waits on it.
    window.addEventListener('scroll', place, { capture: true, passive: true })
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, { capture: true })
    }
  }, [open, panel])

  // The toolbar's menu opens left-aligned under its button, which ran past
  // the right edge at 1366px. A panel's menu places itself (above).
  useFitMenu(menuRef, open && !panel, [tab])

  // A panel's menu is portalled away from the button: both count as inside.
  useDismiss(open, () => setOpen(false), {
    inside: [wrapRef, menuRef],
    // The Pine editor's completion list and find bar own the first Escape
    // (they mark their box with data-esc-own while up); the next one closes the menu.
    escape: (e) => {
      if ((e.target as HTMLElement | null)?.closest?.('[data-esc-own]')) return
      e.stopPropagation()
      setOpen(false)
    },
  })

  const items = getIndicators()
  const full = indicatorCount() >= maxIndicators()

  // The engine's global key handler owns Escape and the letter shortcuts.
  const onKeyDown = (e: React.KeyboardEvent) => {
    e.stopPropagation()
    if (e.key === 'Escape') {
      setOpen(false)
      return
    }
    // "/" anywhere in the dialog (outside a field) jumps to the search, as on TradingView.
    const t = e.target as HTMLElement
    if (e.key === '/' && tab === 'catalog' && !/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && !t.isContentEditable) {
      e.preventDefault()
      searchRef.current?.focus()
    }
  }

  const menu = open ? (
    <div
      ref={menuRef}
      className={'ind-menu' + (tab === 'pine' ? ' pine-on' : '') + (panel ? ' ind-menu-float' : '')}
      style={panel ? pos || { visibility: 'hidden' } : undefined}
      onKeyDown={onKeyDown}
    >
      <div className="ind-menu-head">
        <div className="ind-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'catalog'}
            className={tab === 'catalog' ? 'on' : ''}
            onClick={() => setTab('catalog')}
          >
            Indicators
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'pine'}
            className={tab === 'pine' ? 'on' : ''}
            onClick={() => setTab('pine')}
          >
            Pine editor
          </button>
        </div>
        {tab === 'catalog' && (
          <button type="button" className="ind-reset" onClick={resetIndicators}>
            Reset
          </button>
        )}
      </div>

      {tab === 'pine' && (
        <Suspense fallback={null}>
          <PinePanel store={store} />
        </Suspense>
      )}
      {tab === 'catalog' && (
        <div className="ind-cols">
          <div className="ind-active">
            <div className="ind-col-lbl">
              On chart <span>{items.length}</span>
            </div>
            {!items.length && <div className="ind-empty">Nothing added yet.</div>}
            {items.map((inst) => {
              const def = instanceDef(inst)
              if (!def) return null
              const isEditing = editing === inst.uid
              const pine = inst.type === PINE_TYPE ? pineStatus(inst) : null
              // Every indicator has a Style and a Visibility tab.
              const canEdit = true
              return (
                <div
                  className={'ind-item' + (inst.visible ? '' : ' off')}
                  key={inst.uid}
                  data-ind-uid={inst.uid}
                >
                  <div className="ind-item-row">
                    <span className="ind-dot" style={{ background: def.outputs[0]?.color }} />
                    <span className="ind-item-name">{instanceLabel(def, inst.params)}</span>
                    {pine && (
                      <span
                        className={'pine-tag' + (pine.error ? ' err' : '')}
                        title={pine.error || 'Pine script'}
                      >
                        {pine.error ? 'error' : 'pine'}
                      </span>
                    )}
                    <button
                      type="button"
                      className="ind-icon"
                      aria-pressed={inst.visible}
                      title={inst.visible ? 'Hide' : 'Show'}
                      onClick={() => toggleIndicator(inst.uid)}
                    >
                      <Eye on={inst.visible} />
                    </button>
                    {canEdit && (
                      <button
                        type="button"
                        className={'ind-icon' + (isEditing ? ' active' : '')}
                        aria-expanded={isEditing}
                        title="Settings"
                        onClick={() => {
                          setEditing(isEditing ? null : inst.uid)
                          setSettingsTab('inputs')
                        }}
                      >
                        <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
                          <circle cx="12" cy="12" r="3.1" fill="none" stroke="currentColor" strokeWidth="1.8" />
                          <path
                            d="M19.1 14.2a1.5 1.5 0 0 0 .3 1.7l.1.1a1.8 1.8 0 1 1-2.6 2.6l-.1-.1a1.5 1.5 0 0 0-2.6 1.1v.3a1.8 1.8 0 1 1-3.6 0v-.2a1.5 1.5 0 0 0-2.7-1 1.8 1.8 0 1 1-2.6-2.6l.1-.1a1.5 1.5 0 0 0-1.1-2.6h-.3a1.8 1.8 0 1 1 0-3.6h.2a1.5 1.5 0 0 0 1-2.7l-.1-.1A1.8 1.8 0 1 1 7.7 4.4l.1.1a1.5 1.5 0 0 0 1.7.3h.1a1.5 1.5 0 0 0 .9-1.4v-.3a1.8 1.8 0 1 1 3.6 0v.2a1.5 1.5 0 0 0 2.6 1.1l.1-.1a1.8 1.8 0 1 1 2.6 2.6l-.1.1a1.5 1.5 0 0 0 1.1 2.6h.3a1.8 1.8 0 1 1 0 3.6h-.2a1.5 1.5 0 0 0-1.4.9Z"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.6"
                            strokeLinejoin="round"
                          />
                        </svg>
                      </button>
                    )}
                    <button
                      type="button"
                      className="ind-icon danger"
                      title="Remove"
                      onClick={() => removeIndicator(inst.uid)}
                    >
                      <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
                        <path
                          d="M6 6 18 18M18 6 6 18"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                        />
                      </svg>
                    </button>
                  </div>
                  {isEditing && (
                    <div className="ind-set-tabs" role="tablist">
                      {(
                        [
                          ['inputs', 'Inputs'],
                          ['style', 'Style'],
                          ['vis', 'Visibility'],
                        ] as const
                      ).map(([k, label]) => (
                        <button
                          key={k}
                          type="button"
                          role="tab"
                          aria-selected={settingsTab === k}
                          className={settingsTab === k ? 'on' : ''}
                          onClick={() => setSettingsTab(k)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  )}
                  {isEditing && settingsTab === 'style' && (
                    <div className="ind-settings">
                      <StyleSettings store={store} inst={inst} def={def} />
                    </div>
                  )}
                  {isEditing && settingsTab === 'vis' && (
                    <div className="ind-settings">
                      <VisibilitySettings store={store} inst={inst} />
                    </div>
                  )}
                  {isEditing && settingsTab === 'inputs' && pine && (
                    <div className="ind-settings">
                      {pine.error && <div className="pine-msg err pine-span">{pine.error}</div>}
                      <PineInputList store={store} inst={inst} inputs={pine.inputs} />
                      {!pine.inputs.length && !pine.error && (
                        <div className="ind-empty pine-span">This script has no inputs.</div>
                      )}
                      {pine.warnings.length > 0 && (
                        <div className="ind-empty pine-span">
                          Ignored: {pine.warnings.join(', ')}
                        </div>
                      )}
                      <div className="pine-span pine-row">
                        <button
                          type="button"
                          className="pine-btn sm"
                          onClick={() => {
                            editPineInstance(inst.uid, getIndicators())
                            setTab('pine')
                          }}
                        >
                          Edit source
                        </button>
                        {pine.inputs.length > 0 && (
                          <button
                            type="button"
                            className="pine-btn sm"
                            onClick={() => resetPineInputs(inst.uid)}
                          >
                            Defaults
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                  {isEditing && settingsTab === 'inputs' && !pine && (
                    <div className="ind-settings">
                      {!def.params.length && !def.sourced && !takesMtf(def) && (
                        <div className="ind-empty pine-span">No inputs.</div>
                      )}
                      {def.params.map((p) => (
                        <label key={p.key}>
                          <span>{p.label}</span>
                          {p.options ? (
                            <select
                              value={inst.params[p.key]}
                              onChange={(e) => setParam(inst.uid, p.key, Number(e.target.value))}
                            >
                              {p.options.map((o, k) =>
                                // An empty name is a value the choice does not start at (1-based lists).
                                o ? (
                                  <option key={o} value={k}>
                                    {o}
                                  </option>
                                ) : null,
                              )}
                            </select>
                          ) : (
                            <NumberField
                              min={p.min}
                              max={p.max}
                              step={p.step}
                              value={inst.params[p.key]}
                              onCommit={(v) => setParam(inst.uid, p.key, v)}
                            />
                          )}
                        </label>
                      ))}
                      {def.sourced && (
                        <label>
                          <span>Source</span>
                          <select
                            value={inst.source}
                            onChange={(e) => setSource(inst.uid, e.target.value)}
                          >
                            <SourceOptions options={sourceOptions(inst.uid)} />
                          </select>
                        </label>
                      )}
                      {takesMtf(def) && (
                        <label>
                          <span>Timeframe</span>
                          <select
                            value={inst.tf ?? ''}
                            onChange={(e) => store.setTimeframe(inst.uid, e.target.value || null)}
                          >
                            {MTF_OPTIONS.map((o) => (
                              <option key={o.key} value={o.key}>
                                {o.label}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      {takesMtf(def) && inst.tf && (
                        <label className="ind-mtf-wait">
                          <span>Wait for bar close</span>
                          <input
                            type="checkbox"
                            checked={!!inst.tfWait}
                            onChange={(e) => store.setWaitClose(inst.uid, e.target.checked)}
                          />
                        </label>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
            {full && <div className="ind-empty">Limit of {maxIndicators()} reached.</div>}
            <TemplateBar store={store} count={items.length} />
          </div>

          <SearchCatalogue store={store} full={full} searchRef={searchRef} focusKey={focusKey} />
        </div>
      )}
    </div>
  ) : null

  return (
    <div className={'ind-picker' + (panel ? ' ind-picker-panel' : '')} ref={wrapRef}>
      {panel ? (
        <button
          type="button"
          className={'rc-ind-btn' + (open ? ' on' : '')}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={
            'Indicators' + (chartLabel ? ' for ' + chartLabel : '') + ' (' + items.length + ')'
          }
          title="Indicators"
          onClick={() => (open ? setOpen(false) : openToSearch())}
        >
          <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
            <path
              d="M3 17.5 9 11l4 4 8-9"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          {items.length > 0 && <span className="rc-ind-count">{items.length}</span>}
        </button>
      ) : (
        <>
          <button
            type="button"
            className={'chart-tool-btn tvb-text ind-open' + (open ? ' open' : '')}
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-label={'Indicators (' + items.length + ')'}
            onClick={() => (open ? setOpen(false) : openToSearch())}
          >
            {/* TradingView's "fx": an italic f and an x. */}
            <svg viewBox="0 0 28 28" width="20" height="20" aria-hidden="true">
              <path
                d="M8.5 22.5 11 9.2C11.4 7 12.6 6 14.6 6.3M8 12h5.5M14.5 13l5.5 8M20 13l-5.5 8"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span className="tvb-label">Indicators</span>
            {items.length > 0 && <span className="rail-count">{items.length}</span>}
            <span className="tvb-tip">Indicators &amp; strategies</span>
          </button>
        </>
      )}
      {panel ? menu && createPortal(menu, document.body) : menu}
    </div>
  )
}
