// The Pine tab of the indicator menu: the code editor (pine-editor/CodeEditor:
// syntax colours, autocomplete, find, error markers), Compile / Add to chart /
// Save, the built-in examples, "My scripts", and beside the editor the Pine
// Logs and the saved script's version history. Adapted from the Pro
// terminal's IndicatorMenu editor tab.
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { PINE_EXAMPLES, PINE_TEMPLATE } from '../../features/charts/pine/examples'
import type { PineExample } from '../../features/charts/pine/examples'
import {
  checkScript,
  pineStatus,
  scriptTitle,
  subscribePine,
} from '../../features/charts/pine/indicator'
import { parse } from '../../features/charts/pine/parser'
import { libraryFailure, retryLibraries } from '../../features/charts/pine/libraries'
import {
  deleteScript,
  saveScript,
  savedScripts,
  savedScriptsFull,
  subscribeSavedScripts,
  toggleScriptFav,
} from '../../features/charts/pine/scripts'
import { deleteVersions, pushVersion } from '../../features/charts/pine/editor/versions'
import { exportPine, importPine, openInNewChart, shareText } from '../../features/charts/pine/editor/files'
import { getPineLogs, onPineLog } from '../../features/charts/pine/logs'
import { mainIndicatorStore } from '../../features/charts/indicators/store'
import type { IndicatorStore } from '../../features/charts/indicators/store'
// The examples are found through the indicator dialog's index (same ranking,
// same aliases) — a filter box beside the Examples select.
import { buildIndex, highlight, search } from '../../features/charts/indicators/search'
import { getDraft, setDraft } from '../../features/charts/pine/draft'
import { revealLegend } from '../../features/charts/legendState'
import { openStrategyTester } from './mountStrategyTester'
import { CodeEditor } from './pine-editor/CodeEditor'
import type { CodeEditorHandle, Problem } from './pine-editor/CodeEditor'
import { PineLogs } from './pine-editor/PineLogs'
// The History tab (diff view) is opened rarely: its own chunk keeps this one under budget.
const VersionHistory = lazy(() => import('./pine-editor/VersionHistory').then((m) => ({ default: m.VersionHistory })))

interface Msg {
  kind: 'ok' | 'err'
  text: string
  line?: number
}

type Tab = 'editor' | 'logs' | 'history'

/** The example list in sections: built-ins first, then each TradingView group in order of appearance. */
function groupExamples(list: PineExample[]): Array<[string, PineExample[]]> {
  const out = new Map<string, PineExample[]>()
  for (const x of list) {
    const k = x.group || 'Built-in examples'
    const arr = out.get(k)
    if (arr) arr.push(x)
    else out.set(k, [x])
  }
  return [...out.entries()]
}

/** The favourite star, as drawn in the indicator catalogue (IndicatorPicker). */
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

/** "Line 12, col 4: msg" → a problem on that line. */
function errorProblem(text: string): Problem {
  const m = /^Line (\d+)(?:, col (\d+))?: ?/.exec(text)
  return {
    level: 'error',
    msg: m ? text.slice(m[0].length) : text,
    line: m ? Number(m[1]) : undefined,
    col: m && m[2] ? Number(m[2]) : undefined,
  }
}

/** The runtime's "accepted but ignored" names, placed on their first use. */
function warningProblems(code: string, warnings: string[]): Problem[] {
  return warnings.map((w) => {
    const name = w.replace(/\(.*$/, '')
    const re = new RegExp('(^|[^\\w.])' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\w])')
    const lines = code.split('\n')
    const i = lines.findIndex((l) => re.test(l.replace(/\/\/.*$/, '')))
    const ranOn = /^Ran on/.test(w)
    return {
      level: 'warn',
      msg: ranOn ? w : w + ' is accepted but has no effect here',
      line: i === -1 ? undefined : i + 1,
    }
  })
}

/** Full probe-compile below 40 KB; syntax only above it, where a run would stall typing. */
const LIVE_CHECK_MAX = 40_000
function liveCheck(code: string): Problem[] {
  if (!code.trim()) return []
  try {
    if (code.length > LIVE_CHECK_MAX) {
      parse(code)
      return []
    }
    const r = checkScript(code)
    if (r.loading) return [] // libraries downloading: Compile reports the outcome
    if (r.error) return [libraryProblem(code) ?? errorProblem(r.error)]
    return warningProblems(code, r.result!.warnings)
  } catch (e) {
    return [errorProblem(e instanceof Error ? e.message : String(e))]
  }
}

/** An import that failed to load → a "Library check" problem on its import line (the strip adds a Retry). */
function libraryProblem(code: string): Problem | null {
  const f = libraryFailure(code)
  if (!f) return null
  const i = code.split('\n').findIndex((l) => l.includes('import ' + f.path))
  return { level: 'error', msg: LIB_CHECK + f.reason, line: i === -1 ? undefined : i + 1 }
}
const LIB_CHECK = 'Library check: '

/** `store` is the chart the scripts go onto (the main chart by default). */
export function PinePanel({ store = mainIndicatorStore }: { store?: IndicatorStore } = {}) {
  const { addPineIndicator, getIndicators, indicatorCount, maxIndicators, updatePineScript } = store
  const [code, setCodeState] = useState(() => getDraft().code)
  const [name, setNameState] = useState(() => getDraft().name)
  const [savedId, setSavedId] = useState(() => getDraft().savedId)
  const [uid, setUid] = useState(() => getDraft().uid)
  const [msg, setMsg] = useState<Msg | null>(null)
  const [tab, setTab] = useState<Tab>('editor')
  const [problems, setProblems] = useState<Problem[]>([])
  // The bundled examples, plus the owner's TradingView ports once their
  // (large, on-demand) module has loaded. Shown in sections (see groupExamples).
  const [examples, setExamples] = useState<PineExample[]>(PINE_EXAMPLES)
  useEffect(() => {
    let on = true
    import('../../features/charts/pine/tvExamples')
      .then((m) => {
        if (on) setExamples([...PINE_EXAMPLES, ...m.TV_EXAMPLES])
      })
      .catch(() => {
        /* the built-in list still works */
      })
    return () => {
      on = false
    }
  }, [])
  const [, force] = useState(0)
  const editor = useRef<CodeEditorHandle>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  // Examples filter: the dialog's index over the example list, ranked; the top six show under the bar.
  const [exQuery, setExQuery] = useState('')
  const exIndex = useMemo(() => buildIndex({ examples }), [examples])
  const exHits = exQuery.trim() ? search(exIndex, exQuery).filter((h) => h.item.kind === 'example').slice(0, 6) : []
  const loadExample = (id: string) => {
    const ex = examples.find((x) => x.id === id)
    if (ex) {
      load(ex.script, ex.name, {})
      setExQuery('')
    }
  }

  useEffect(() => subscribeSavedScripts(() => force((n) => n + 1)), [])
  useEffect(() => subscribePine(() => force((n) => n + 1)), [])
  useEffect(() => onPineLog(() => force((n) => n + 1)), [])

  // Problems follow the text: a syntax / runtime check half a second after the last keystroke.
  useEffect(() => {
    const id = setTimeout(() => setProblems(liveCheck(code)), 500)
    return () => clearTimeout(id)
  }, [code])

  const setName = (v: string) => {
    setDraft({ name: v })
    setNameState(v)
  }
  const setCode = (v: string) => {
    setDraft({ code: v })
    setCodeState(v)
    // The name follows the script's indicator("…") title, as on TradingView
    // (a pasted script used to land as "My Indicator"), until typed over.
    const auto = !name.trim() || name === 'My Indicator' || name === scriptTitle(code)
    const next = scriptTitle(v)
    if (auto && next !== 'Pine script' && next !== name) setName(next)
  }
  const setTarget = (next: { savedId?: string; uid?: string }) => {
    setDraft(next)
    if ('savedId' in next) setSavedId(next.savedId)
    if ('uid' in next) setUid(next.uid)
  }
  const load = (script: string, title: string, target: { savedId?: string; uid?: string }) => {
    setDraft({ code: script, name: title, ...target }, true)
    setCodeState(script)
    setNameState(title)
    setSavedId(target.savedId)
    setUid(target.uid)
    setMsg(null)
    setTab('editor')
  }

  // The instance being edited may have been removed from the chart meanwhile.
  const inst = uid ? getIndicators().find((i) => i.uid === uid) : undefined
  const live = inst ? pineStatus(inst) : null

  /** The problems strip's Retry: forget the failed imports, fetch again, compile again. */
  const retryLibs = () => {
    setMsg({ kind: 'ok', text: 'Retrying TradingView libraries…' })
    void retryLibraries(code).then(() => compile())
  }
  /** The last compile was a strategy() (Add then opens the tester). */
  const isStrategy = useRef(false)
  /** `retry` runs again once the TradingView libraries the script imports have downloaded. */
  const compile = (retry?: () => void): boolean => {
    const r = checkScript(code)
    if (r.loading) {
      setMsg({ kind: 'ok', text: r.error || 'Loading TradingView libraries…' })
      void r.loading.then(() => (retry ? retry() : compile()))
      return false
    }
    if (r.error) {
      const p = libraryProblem(code) ?? errorProblem(r.error)
      setProblems([p])
      setMsg({ kind: 'err', text: r.error, line: p.line })
      return false
    }
    const res = r.result!
    const parts = [
      res.plots.length + ' plot' + (res.plots.length === 1 ? '' : 's'),
      res.hlines.length ? res.hlines.length + ' hline' + (res.hlines.length === 1 ? '' : 's') : '',
      res.inputs.length ? res.inputs.length + ' input' + (res.inputs.length === 1 ? '' : 's') : '',
      res.overlay ? 'price overlay' : 'own pane',
      res.strategy ? 'strategy' : '',
      res.alertconditions?.length
        ? res.alertconditions.length + ' alert condition' + (res.alertconditions.length === 1 ? '' : 's')
        : '',
    ].filter(Boolean)
    isStrategy.current = !!res.strategy
    setProblems(warningProblems(code, res.warnings))
    const ignored = res.warnings.length ? ' · ignored: ' + res.warnings.join(', ') : ''
    setMsg({ kind: 'ok', text: 'Compiled — ' + parts.join(' · ') + ignored })
    return true
  }
  const title = () => name.trim() || scriptTitle(code)
  const add = () => {
    if (!compile(add)) return
    if (indicatorCount() >= maxIndicators()) {
      setMsg({ kind: 'err', text: 'Indicator limit reached — remove one first.' })
      return
    }
    const id = addPineIndicator(code, title())
    if (id) {
      if (store === mainIndicatorStore) revealLegend()
      setTarget({ uid: id })
      setMsg({ kind: 'ok', text: 'Added "' + title() + '" to the chart.' })
      // As on TradingView, a strategy added to the chart opens its results.
      if (isStrategy.current) openStrategyTester(store, id)
    }
  }
  const update = () => {
    if (!inst || !compile(update)) return
    updatePineScript(inst.uid, code, title())
    setMsg({ kind: 'ok', text: 'Updated "' + title() + '" on the chart.' })
  }
  const save = () => {
    if (!compile(save)) return
    const it = saveScript(title(), code, savedId)
    if (!it) {
      setMsg({ kind: 'err', text: 'My scripts is full — delete one first.' })
      return
    }
    // Every save is a version (identical text is not repeated).
    pushVersion(it.id, it.script)
    setTarget({ savedId: it.id })
    setMsg({ kind: 'ok', text: 'Saved "' + it.name + '" to My scripts.' })
  }
  const run = () => (inst ? update() : add())

  const jumpTo = (line: number) => {
    setTab('editor')
    requestAnimationFrame(() => editor.current?.jumpTo(line))
  }
  const copyShare = async () => {
    try {
      await navigator.clipboard.writeText(shareText(title(), code))
      setMsg({ kind: 'ok', text: 'Copied the script with its title — paste it anywhere.' })
    } catch {
      setMsg({ kind: 'err', text: 'Could not copy — select the code and copy it by hand.' })
    }
  }
  const newChart = async () => {
    if (!compile()) return
    const ok = await openInNewChart(code, title())
    setMsg(
      ok
        ? { kind: 'ok', text: 'Opened "' + title() + '" on a new chart in the Charts grid.' }
        : { kind: 'err', text: 'The Charts grid is full — remove a chart first.' },
    )
  }
  const onImport = async (file: File | undefined) => {
    if (!file) return
    try {
      const { script, name: n } = await importPine(file)
      load(script, n, {})
      setMsg({ kind: 'ok', text: 'Imported ' + file.name + '.' })
    } catch {
      setMsg({ kind: 'err', text: 'Could not read ' + file.name + '.' })
    }
    if (fileRef.current) fileRef.current.value = ''
  }

  const saved = savedScripts()
  const logCount = getPineLogs().length
  const errors = problems.filter((p) => p.level === 'error').length
  const warns = problems.length - errors

  return (
    <div className="pine-panel">
      <div className="pine-bar">
        <input
          className="ind-search pine-name"
          value={name}
          maxLength={60}
          onChange={(e) => setName(e.target.value)}
          placeholder="Script name"
          aria-label="Script name"
        />
        <input
          className="ind-search pine-exq"
          type="search"
          value={exQuery}
          placeholder="Find example"
          aria-label="Find an example"
          onChange={(e) => setExQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && exHits[0]) loadExample(exHits[0].item.key.slice(3))
          }}
        />
        <select
          className="pine-examples"
          value=""
          aria-label="Load an example"
          onChange={(e) => loadExample(e.target.value)}
        >
          <option value="">Examples…</option>
          {groupExamples(examples).map(([label, list]) => (
            <optgroup key={label} label={label}>
              {list.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <button
          type="button"
          className="ind-reset"
          onClick={() => load(PINE_TEMPLATE, 'My Indicator', {})}
        >
          New
        </button>
      </div>
      {exQuery.trim() ? (
        <div className="pine-exlist" role="list">
          {!exHits.length && <div className="ind-empty">No example matches "{exQuery.trim()}".</div>}
          {exHits.map((h) => (
            <button
              key={h.item.key}
              type="button"
              role="listitem"
              className="ind-add"
              title={'Open ' + h.item.name + ' in the editor'}
              onClick={() => loadExample(h.item.key.slice(3))}
            >
              <span className="ind-dot ind-dot-pine" />
              <span className="ind-add-txt">
                <span className="ind-add-name">
                  {highlight(h.item.name, h.ranges).map((p, k) => (p.hit ? <mark key={k}>{p.text}</mark> : p.text))}
                </span>
                <span className="ind-add-desc">{h.item.desc}</span>
              </span>
              <span className="ind-add-kind">{h.item.group}</span>
            </button>
          ))}
        </div>
      ) : null}

      <div className="pine-tabs" role="tablist" aria-label="Pine editor views">
        {(
          [
            ['editor', 'Editor', problems.length ? (errors ? errors + ' ✕' : warns + ' !') : ''],
            ['logs', 'Pine Logs', logCount ? String(logCount) : ''],
            ['history', 'History', ''],
          ] as Array<[Tab, string, string]>
        ).map(([k, label, badge]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            className={tab === k ? 'on' : ''}
            onClick={() => setTab(k)}
          >
            {label}
            {badge ? <span className={'pine-tab-n' + (k === 'editor' && errors ? ' err' : '')}>{badge}</span> : null}
          </button>
        ))}
        <span className="pine-tabs-spacer" />
        <button
          type="button"
          className="pine-btn sm"
          title="Find (Ctrl+F)"
          onClick={() => {
            setTab('editor')
            requestAnimationFrame(() => editor.current?.openFind())
          }}
        >
          Find
        </button>
      </div>

      {tab === 'editor' ? (
        <>
          <CodeEditor ref={editor} value={code} onChange={setCode} problems={problems} onRun={run} />
          {problems.length ? (
            <div className="pine-problems" role="list">
              {problems.slice(0, 6).map((p, i) =>
                p.msg.startsWith(LIB_CHECK) ? (
                  // A failed import: the reason plus a Retry (fetch again, compile again).
                  <div key={i} role="listitem" className={'pine-problem ' + p.level}>
                    <span className="pine-problem-ln">{p.line ? 'L' + p.line : '—'}</span>
                    <span>{p.msg}</span>
                    <button type="button" className="pine-btn sm" onClick={retryLibs}>
                      Retry
                    </button>
                  </div>
                ) : (
                  <button
                    key={i}
                    type="button"
                    role="listitem"
                    className={'pine-problem ' + p.level}
                    onClick={() => (p.line ? jumpTo(p.line) : undefined)}
                    title={p.line ? 'Go to line ' + p.line : undefined}
                  >
                    <span className="pine-problem-ln">{p.line ? 'L' + p.line : '—'}</span>
                    {p.msg}
                  </button>
                ),
              )}
              {problems.length > 6 ? <div className="pine-problem">+{problems.length - 6} more</div> : null}
            </div>
          ) : null}
        </>
      ) : tab === 'logs' ? (
        <PineLogs script={title()} />
      ) : (
        <Suspense fallback={null}>
          <VersionHistory
            savedId={savedId && saved.some((s) => s.id === savedId) ? savedId : undefined}
            current={code}
            onRestore={(script) => {
              load(script, name, { savedId, uid })
              setMsg({ kind: 'ok', text: 'Restored the version into the editor — Save keeps it.' })
            }}
          />
        </Suspense>
      )}

      <div className="pine-actions">
        <button type="button" className="pine-btn" onClick={() => compile()}>
          Compile
        </button>
        {inst ? (
          <button type="button" className="pine-btn primary" onClick={update} title="Ctrl+Enter">
            Update on chart
          </button>
        ) : null}
        <button
          type="button"
          className={'pine-btn' + (inst ? '' : ' primary')}
          onClick={() => {
            setTarget({ uid: undefined })
            add()
          }}
          title={inst ? 'Add another copy' : 'Ctrl+Enter'}
        >
          Add to chart
        </button>
        <button type="button" className="pine-btn" onClick={save}>
          {savedId && saved.some((s) => s.id === savedId) ? 'Save' : 'Save to My scripts'}
        </button>
        {inst && live?.strategy ? (
          <button
            type="button"
            className="pine-btn"
            onClick={() => openStrategyTester(store, inst.uid)}
          >
            Strategy Tester
          </button>
        ) : null}
      </div>
      <div className="pine-tools">
        <button type="button" className="pine-btn sm" onClick={() => exportPine(title(), code)}>
          Export .pine
        </button>
        <button type="button" className="pine-btn sm" onClick={() => fileRef.current?.click()}>
          Import…
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".pine,.txt,text/plain"
          hidden
          aria-label="Import a .pine file"
          onChange={(e) => void onImport(e.target.files?.[0])}
        />
        <button type="button" className="pine-btn sm" onClick={() => void copyShare()}>
          Copy share text
        </button>
        <button type="button" className="pine-btn sm" onClick={() => void newChart()}>
          Open in new chart
        </button>
        <button
          type="button"
          className="pine-btn sm"
          title="4-space indentation, no trailing spaces (Shift+Alt+F)"
          onClick={() => {
            setTab('editor')
            requestAnimationFrame(() => editor.current?.format())
          }}
        >
          Format document
        </button>
      </div>

      {msg ? (
        <div className={'pine-msg ' + msg.kind} role={msg.kind === 'err' ? 'alert' : 'status'}>
          {msg.text}
          {msg.line ? (
            <button type="button" className="pine-jump" onClick={() => jumpTo(msg.line!)}>
              Go to line {msg.line}
            </button>
          ) : null}
        </div>
      ) : live?.error ? (
        <div className="pine-msg err" role="alert">
          On chart: {live.error}
          {live.errorLine ? (
            <button type="button" className="pine-jump" onClick={() => jumpTo(live.errorLine!)}>
              Go to line {live.errorLine}
            </button>
          ) : null}
        </div>
      ) : (
        <div className="pine-msg">
          Pine v5 subset: indicator, strategy (entry/exit/close/order — Strategy Tester), input.*,
          plot, hline, fill (per-bar colours), bgcolor, barcolor, plotshape/plotchar, alertcondition,
          label/line/box/table, request.security (other intervals and Binance symbols, no lookahead),
          var, :=, x[n], if/switch (also as expressions), for/for…in/while, break/continue, functions,
          type + .new, methods, tuples, array.*, ta.*, math.*, color.*, str.*. Editor: Ctrl+Space
          completes, Ctrl+/ comments, Ctrl+F finds, Shift+Alt+F formats, Ctrl+Enter adds / updates.
        </div>
      )}

      <div className="ind-col-lbl pine-mine-lbl">
        My scripts <span>{saved.length}</span>
        {savedScriptsFull() && <em>full</em>}
      </div>
      {!saved.length && (
        <div className="ind-empty">Nothing saved yet — Save keeps the script here.</div>
      )}
      <div className="pine-mine">
        {saved.map((s) => (
          <div className={'ind-item' + (s.id === savedId ? ' pine-cur' : '')} key={s.id}>
            <div className="ind-item-row">
              {/* Starred scripts list first and show in the Indicators tab's Favourites. */}
              <button
                type="button"
                className={'ind-icon ind-fav pine-fav' + (s.fav ? ' on' : '')}
                aria-pressed={s.fav}
                title={s.fav ? 'Remove from favourites' : 'Add to favourites'}
                aria-label={(s.fav ? 'Unstar ' : 'Star ') + s.name}
                onClick={() => toggleScriptFav(s.id)}
              >
                <Star on={s.fav} />
              </button>
              <span className="ind-item-name" title={s.name}>
                {s.name}
              </span>
              <button
                type="button"
                className="pine-btn sm"
                onClick={() => load(s.script, s.name, { savedId: s.id })}
              >
                Open
              </button>
              <button
                type="button"
                className="pine-btn sm"
                disabled={indicatorCount() >= maxIndicators()}
                onClick={() => {
                  if (addPineIndicator(s.script, s.name)) {
                    if (store === mainIndicatorStore) revealLegend()
                    setMsg({ kind: 'ok', text: 'Added "' + s.name + '" to the chart.' })
                  }
                }}
              >
                Add
              </button>
              <button
                type="button"
                className="ind-icon danger"
                title="Delete"
                aria-label={'Delete ' + s.name}
                onClick={() => {
                  if (!window.confirm('Delete "' + s.name + '" from My scripts?')) return
                  deleteScript(s.id)
                  deleteVersions(s.id)
                  if (s.id === savedId) setTarget({ savedId: undefined })
                }}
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
          </div>
        ))}
      </div>
    </div>
  )
}
