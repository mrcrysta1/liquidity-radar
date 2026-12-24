// Pine Screener (TradingView Premium parity): a Pine indicator or strategy —
// one of the user's saved scripts, a bundled example or pasted source — runs
// over a universe of symbols (a watchlist, the top perps or spot pairs by
// volume, a typed list) on one timeframe, and the table lists which match a
// condition: an alertcondition() of the script, a plot compared with another
// plot or a number, or a strategy's latest entry. Up to three plot values go
// in as columns. Everything that decides is in features/screener/pineScreen
// (pure, tested); the fetching and the worker in features/screener/pineRun.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { CoinBadge } from '../common/CoinBadge'
import { Empty } from '../common/State'
import { getActiveTab, setSymbol, switchTab } from '../../features/actions/userActions'
import { setTimeframe } from '../../features/charts/timeframes'
import { state } from '../../services/store'
import { storageGet, storageSet } from '../../services/storage'
import { useWatchlists } from '../../features/favorites/favorites'
import { SOURCES } from '../../features/charts/indicators/registry'
import { pineMeta } from '../../features/charts/pine/indicator'
import type { InputValue, PineInput } from '../../features/charts/pine/runtime'
import { PINE_EXAMPLES, type PineExample } from '../../features/charts/pine/examples'
import { savedScripts, subscribeSavedScripts } from '../../features/charts/pine/scripts'
import { fmt, pfmt } from '../../utils/format'
import { runScreen, type RunHandle, type RunProgress } from '../../features/screener/pineRun'
import {
  DEFAULT_PS_SORT,
  MAX_BARS,
  MAX_COLUMNS,
  MAX_SAVED_CONFIGS,
  MAX_UNIVERSE,
  MIN_BARS,
  PLOT_OPS,
  PS_CONFIGS_KEY,
  PS_TFS,
  defaultConfig,
  nextSort,
  parseSymbolList,
  sanitizeConfig,
  sanitizeConfigs,
  sortRows,
  toCsv,
  uid,
  upsertConfig,
  type PsCondition,
  type PsConfig,
  type PsSort,
  type PsSortKey,
  type PsUniverse,
} from '../../features/screener/pineScreen'
import './PineScreener.css'

/** Where the chart's Pine panel (or anything else) hands a script over. */
export interface PineHandoff {
  script: string
  inputs?: Record<string, InputValue>
}

const sign = (n: number) => (n > 0 ? '+' : '')
const pctText = (n: number | null) => (n == null || !Number.isFinite(n) ? '—' : sign(n) + fmt(n, 2) + '%')
const tone = (n: number | null) => (n == null ? '' : n > 0 ? 'up' : n < 0 ? 'dn' : '')
const valText = (v: number | null) => (v == null ? '—' : Math.abs(v) >= 1000 ? fmt(v, 0) : Math.abs(v) >= 1 ? fmt(v, 2) : fmt(v, 4))

function openChart(sym: string, tf: string): void {
  switchTab('multichart')
  if (state.symbol === sym) setTimeframe(tf)
  else {
    setTimeframe(tf, { reload: false })
    void setSymbol(sym, { keepTab: true })
  }
}

function downloadText(text: string, name: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function Field({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <label className={'ps-field' + (wide ? ' wide' : '')}>
      <span>{label}</span>
      {children}
    </label>
  )
}

/** One script input, bound the way the chart binds them (PineInput.key → value). */
function InputField({ input, value, onChange }: { input: PineInput; value: InputValue; onChange: (v: InputValue) => void }) {
  if (input.type === 'bool')
    return (
      <label className="ps-field ps-check">
        <input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} />
        <span>{input.title}</span>
      </label>
    )
  const opts = input.type === 'source' ? SOURCES.map((s) => ({ v: s.key as string, l: s.label })) : input.options?.map((o) => ({ v: o, l: o }))
  return (
    <Field label={input.title}>
      {opts ? (
        <select value={String(value)} onChange={(e) => onChange(e.target.value)}>
          {opts.map((o) => (
            <option key={o.v} value={o.v}>
              {o.l}
            </option>
          ))}
        </select>
      ) : input.type === 'string' || input.type === 'color' ? (
        <input type="text" value={String(value)} maxLength={200} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input
          type="number"
          inputMode="decimal"
          min={input.min}
          max={input.max}
          step={input.step ?? (input.type === 'int' ? 1 : 'any')}
          defaultValue={String(value)}
          onBlur={(e) => {
            let n = Number(e.target.value)
            if (!Number.isFinite(n)) return
            if (input.type === 'int') n = Math.round(n)
            if (input.min != null) n = Math.max(input.min, n)
            if (input.max != null) n = Math.min(input.max, n)
            e.target.value = String(n)
            onChange(n)
          }}
        />
      )}
    </Field>
  )
}

const loadConfigs = () => sanitizeConfigs(storageGet<unknown>(PS_CONFIGS_KEY, []))

export function PineScreener({ handoff }: { handoff?: PineHandoff | null }) {
  const watch = useWatchlists()
  const [saved, setSaved] = useState<PsConfig[]>(loadConfigs)
  const [cfg, setCfg] = useState<PsConfig>(() => {
    const d = defaultConfig()
    d.source = { kind: 'example', id: 'ex_ma_strategy' }
    d.script = PINE_EXAMPLES.find((e) => e.id === 'ex_ma_strategy')?.script ?? ''
    d.condition = { kind: 'strategy', dir: 'any', within: 5 }
    return d
  })
  const [scripts, setScripts] = useState(savedScripts)
  const [tv, setTv] = useState<PineExample[]>([])
  const [customText, setCustomText] = useState('')
  const [pasteOpen, setPasteOpen] = useState(false)
  const [prog, setProg] = useState<RunProgress | null>(null)
  const [sort, setSort] = useState<PsSort>(DEFAULT_PS_SORT)
  const [onlyMatches, setOnlyMatches] = useState(false)
  const [lastRun, setLastRun] = useState<number | null>(null)
  const handle = useRef<RunHandle | null>(null)
  const running = prog?.phase === 'universe' || prog?.phase === 'scan'
  // What a (timed) run reads: the latest config and custom list, not a stale closure.
  const latest = useRef({ cfg, customText, running })
  useEffect(() => {
    latest.current = { cfg, customText, running }
  })
  // A script handed over from the chart (window 'lr-pine-screener'): taken once per hand-off.
  const [seenHandoff, setSeenHandoff] = useState<PineHandoff | null | undefined>(undefined)
  if (handoff !== seenHandoff) {
    setSeenHandoff(handoff)
    if (handoff?.script) {
      setCfg((c) => ({ ...c, source: { kind: 'paste' }, script: handoff.script, inputs: handoff.inputs ?? {} }))
      setPasteOpen(true)
    }
  }

  useEffect(() => subscribeSavedScripts(() => setScripts(savedScripts())), [])
  // The TradingView ports are a chunk of their own: fetched when this view opens.
  useEffect(() => {
    let on = true
    void import('../../features/charts/pine/tvExamples').then((m) => on && setTv(m.TV_EXAMPLES))
    return () => {
      on = false
    }
  }, [])
  useEffect(() => () => handle.current?.cancel(), [])

  // What the script declares: inputs, plots, alertconditions, strategy — a probe run.
  const meta = useMemo(
    () => (cfg.script.trim() ? pineMeta({ uid: 'screener', type: 'pine', script: cfg.script, pineInputs: cfg.inputs }) : null),
    [cfg.script, cfg.inputs],
  )
  const plots = meta?.result?.plots.map((p) => ({ key: p.key, title: p.title })) ?? []
  const alerts = meta?.result?.alertconditions ?? []
  const isStrategy = !!meta?.result?.strategy
  const plotTitle = (key: string) => plots.find((p) => p.key === key)?.title ?? key

  const patch = (p: Partial<PsConfig>) => setCfg((c) => ({ ...c, ...p }))
  const setCond = (cond: PsCondition) => patch({ condition: cond })
  const setUniverse = (u: PsUniverse) => patch({ universe: u })

  const pickSource = (v: string) => {
    if (v === 'paste') {
      patch({ source: { kind: 'paste' } })
      setPasteOpen(true)
      return
    }
    const [kind, id] = v.split(':', 2) as ['saved' | 'example', string]
    const script = kind === 'saved' ? scripts.find((s) => s.id === id)?.script : [...PINE_EXAMPLES, ...tv].find((e) => e.id === id)?.script
    if (script == null) return
    patch({ source: { kind, id }, script, inputs: {} })
    setPasteOpen(false)
  }
  const sourceValue = cfg.source.kind === 'paste' ? 'paste' : cfg.source.kind + ':' + cfg.source.id

  const start = useCallback(() => {
    handle.current?.cancel()
    const { cfg: c, customText: text } = latest.current
    const run = runScreen(c.universe.kind === 'custom' ? { ...c, universe: { kind: 'custom', symbols: parseSymbolList(text) } } : c, setProg)
    handle.current = run
    void run.done.then(() => setLastRun(Date.now()))
  }, [])
  const cancel = () => handle.current?.cancel()

  // Re-run every N minutes while this tab is open.
  useEffect(() => {
    if (!cfg.everyMin || !lastRun) return
    const t = setInterval(() => {
      if (getActiveTab() === 'screener' && !latest.current.running) start()
    }, cfg.everyMin * 60_000)
    return () => clearInterval(t)
  }, [cfg.everyMin, lastRun, start])

  const rows = prog?.rows ?? []
  const shown = sortRows(onlyMatches ? rows.filter((r) => r.match) : rows.filter((r) => !r.error), sort)
  const errored = rows.filter((r) => r.error)
  const matches = rows.filter((r) => r.match).length

  const saveConfig = () => {
    const name = cfg.name.trim() || (meta?.status.title ?? 'Screener') + ' · ' + cfg.tf
    const c = { ...cfg, name, universe: cfg.universe.kind === 'custom' ? { kind: 'custom' as const, symbols: parseSymbolList(customText) } : cfg.universe }
    const next = upsertConfig(saved, c)
    if (!next) return
    setCfg(c)
    setSaved(next)
    storageSet(PS_CONFIGS_KEY, next)
  }
  const loadConfig = (id: string) => {
    const c = saved.find((s) => s.id === id)
    if (!c) return
    const copy = sanitizeConfig(c)
    if (!copy) return
    setCfg(copy)
    if (copy.universe.kind === 'custom') setCustomText(copy.universe.symbols.join(' '))
    setPasteOpen(copy.source.kind === 'paste')
  }
  const deleteConfig = () => {
    const next = saved.filter((s) => s.id !== cfg.id)
    setSaved(next)
    storageSet(PS_CONFIGS_KEY, next)
    setCfg((c) => ({ ...c, id: uid(), name: '' }))
  }
  const isSaved = saved.some((s) => s.id === cfg.id)

  const cols: Array<{ key: PsSortKey; label: string; title: string }> = [
    { key: 'symbol', label: 'Symbol', title: 'Coin' },
    { key: 'price', label: 'Price', title: 'Last price' },
    { key: 'pct', label: 'Chg %', title: '24h change' },
    { key: 'match', label: isStrategy && cfg.condition.kind === 'strategy' ? 'Signal' : 'Match', title: 'The condition on the evaluated bar' },
    { key: 'barsSince', label: 'Bars since', title: 'Bars since the condition was last true (0 = this bar)' },
    ...cfg.columns.map((k, i) => ({ key: ('c' + i) as PsSortKey, label: plotTitle(k), title: 'Plot value on the evaluated bar' })),
  ]

  const n = cfg.universe.kind === 'perps' || cfg.universe.kind === 'spot' ? cfg.universe.n : 0
  const condValue = cfg.condition.kind === 'alert' ? 'alert:' + cfg.condition.index : cfg.condition.kind

  return (
    <div className="ps">
      <div className="ps-grid">
        <Field label="Script" wide>
          <select aria-label="Script" value={sourceValue} onChange={(e) => pickSource(e.target.value)}>
            {scripts.length > 0 && (
              <optgroup label="My scripts">
                {scripts.map((s) => (
                  <option key={s.id} value={'saved:' + s.id}>
                    {s.name}
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label="Examples">
              {PINE_EXAMPLES.map((e) => (
                <option key={e.id} value={'example:' + e.id}>
                  {e.name}
                </option>
              ))}
            </optgroup>
            {tv.length > 0 && (
              <optgroup label="TradingView ports">
                {tv.map((e) => (
                  <option key={e.id} value={'example:' + e.id}>
                    {e.name}
                  </option>
                ))}
              </optgroup>
            )}
            <option value="paste">Paste a script…</option>
          </select>
        </Field>
        <Field label="Universe">
          <select
            aria-label="Universe"
            value={cfg.universe.kind === 'watchlist' ? 'watchlist:' + cfg.universe.id : cfg.universe.kind}
            onChange={(e) => {
              const v = e.target.value
              if (v.startsWith('watchlist:')) setUniverse({ kind: 'watchlist', id: v.slice(10) })
              else if (v === 'perps') setCfg((c) => ({ ...c, universe: { kind: 'perps', n: n || 40 }, market: 'perp' }))
              else if (v === 'spot') setCfg((c) => ({ ...c, universe: { kind: 'spot', n: n || 30 }, market: 'spot' }))
              else setUniverse({ kind: 'custom', symbols: parseSymbolList(customText) })
            }}
          >
            <option value="perps">Top perps by volume (Binance USDT-M)</option>
            <option value="spot">Top spot pairs by volume (tracked)</option>
            {watch.lists.map((l) => (
              <option key={l.id} value={'watchlist:' + l.id}>
                Watchlist: {l.name} ({l.symbols.length})
              </option>
            ))}
            <option value="custom">Custom list…</option>
          </select>
        </Field>
        {n > 0 && (
          <Field label={'Top N (≤ ' + MAX_UNIVERSE + ')'}>
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_UNIVERSE}
              value={n}
              onChange={(e) => {
                const v = Math.max(1, Math.min(MAX_UNIVERSE, Math.round(Number(e.target.value)) || 1))
                setUniverse(cfg.universe.kind === 'perps' ? { kind: 'perps', n: v } : { kind: 'spot', n: v })
              }}
            />
          </Field>
        )}
        <Field label="Market">
          <select aria-label="Market" value={cfg.market} onChange={(e) => patch({ market: e.target.value as PsConfig['market'] })}>
            <option value="perp">Perpetuals</option>
            <option value="spot">Spot</option>
          </select>
        </Field>
        <Field label="Timeframe">
          <select aria-label="Timeframe" value={cfg.tf} onChange={(e) => patch({ tf: e.target.value as PsConfig['tf'] })}>
            {PS_TFS.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Bars">
          <input type="number" inputMode="numeric" min={MIN_BARS} max={MAX_BARS} step={50} value={cfg.bars} onChange={(e) => patch({ bars: Math.max(MIN_BARS, Math.min(MAX_BARS, Math.round(Number(e.target.value)) || MIN_BARS)) })} />
        </Field>
        <Field label="Budget / symbol (ms)">
          <input type="number" inputMode="numeric" min={200} max={20000} step={100} value={cfg.maxMs} onChange={(e) => patch({ maxMs: Math.max(200, Math.min(20000, Math.round(Number(e.target.value)) || 200)) })} />
        </Field>
      </div>

      {cfg.universe.kind === 'custom' && (
        <textarea
          className="ps-paste ps-custom"
          aria-label="Custom symbol list"
          placeholder="BTC ETH SOLUSDT, 1000PEPEUSDT … (space or comma separated, up to 100)"
          value={customText}
          onChange={(e) => setCustomText(e.target.value)}
          rows={2}
        />
      )}
      {(pasteOpen || cfg.source.kind === 'paste') && (
        <textarea
          className="ps-paste"
          aria-label="Pine script source"
          spellCheck={false}
          placeholder={'//@version=5\nindicator("My screen")\nplot(ta.rsi(close, 14), "RSI")\nalertcondition(ta.rsi(close, 14) < 30, "Oversold")'}
          value={cfg.script}
          onChange={(e) => patch({ source: { kind: 'paste' }, script: e.target.value, inputs: {} })}
          rows={8}
        />
      )}
      {meta?.status.error && <div className="ps-err">Script error: {meta.status.error}</div>}

      {meta && meta.status.inputs.length > 0 && (
        <details className="ps-inputs" open={meta.status.inputs.length <= 6}>
          <summary>
            Inputs <small>({meta.status.inputs.length})</small>
          </summary>
          <div className="ps-grid">
            {meta.status.inputs.map((inp) => (
              <InputField
                key={inp.key}
                input={inp}
                value={cfg.inputs[inp.key] ?? inp.def}
                onChange={(v) => setCfg((c) => ({ ...c, inputs: { ...c.inputs, [inp.key]: v } }))}
              />
            ))}
          </div>
        </details>
      )}

      <div className="ps-grid ps-cond">
        <Field label="Condition">
          <select
            aria-label="Condition"
            value={condValue}
            onChange={(e) => {
              const v = e.target.value
              if (v.startsWith('alert:')) setCond({ kind: 'alert', index: Number(v.slice(6)) })
              else if (v === 'strategy') setCond({ kind: 'strategy', dir: 'any', within: 5 })
              else setCond({ kind: 'plot', plot: plots[0]?.key ?? '', op: 'gt', rhs: { kind: 'value', value: 0 } })
            }}
          >
            {alerts.map((a, i) => (
              <option key={i} value={'alert:' + i}>
                Alert: {a.title || 'alertcondition #' + (i + 1)}
              </option>
            ))}
            {!alerts.length && cfg.condition.kind === 'alert' && <option value={'alert:' + cfg.condition.index}>Alert (script has no alertcondition)</option>}
            <option value="plot">Plot condition</option>
            {(isStrategy || cfg.condition.kind === 'strategy') && <option value="strategy">Strategy signal</option>}
          </select>
        </Field>
        {cfg.condition.kind === 'plot' && (
          <>
            <Field label="Plot">
              <select aria-label="Plot" value={cfg.condition.plot} onChange={(e) => setCond({ ...cfg.condition, plot: e.target.value } as PsCondition)}>
                {plots.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.title}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Operator">
              <select aria-label="Operator" value={cfg.condition.op} onChange={(e) => setCond({ ...cfg.condition, op: e.target.value } as PsCondition)}>
                {PLOT_OPS.map((o) => (
                  <option key={o.op} value={o.op}>
                    {o.label}
                  </option>
                ))}
              </select>
            </Field>
            {cfg.condition.op !== 'truthy' && (
              <>
                <Field label="Compare with">
                  <select
                    aria-label="Compare with"
                    value={cfg.condition.rhs.kind === 'plot' ? 'plot:' + cfg.condition.rhs.plot : 'value'}
                    onChange={(e) => {
                      const v = e.target.value
                      const cur = cfg.condition as Extract<PsCondition, { kind: 'plot' }>
                      setCond({ ...cur, rhs: v === 'value' ? { kind: 'value', value: cur.rhs.kind === 'value' ? cur.rhs.value : 0 } : { kind: 'plot', plot: v.slice(5) } })
                    }}
                  >
                    <option value="value">a number</option>
                    {plots.map((p) => (
                      <option key={p.key} value={'plot:' + p.key}>
                        {p.title}
                      </option>
                    ))}
                  </select>
                </Field>
                {cfg.condition.rhs.kind === 'value' && (
                  <Field label="Value">
                    <input
                      type="number"
                      inputMode="decimal"
                      step="any"
                      value={cfg.condition.rhs.value}
                      onChange={(e) => {
                        const cur = cfg.condition as Extract<PsCondition, { kind: 'plot' }>
                        setCond({ ...cur, rhs: { kind: 'value', value: Number(e.target.value) || 0 } })
                      }}
                    />
                  </Field>
                )}
              </>
            )}
          </>
        )}
        {cfg.condition.kind === 'strategy' && (
          <>
            <Field label="Last entry">
              <select aria-label="Direction" value={cfg.condition.dir} onChange={(e) => setCond({ ...cfg.condition, dir: e.target.value } as PsCondition)}>
                <option value="any">long or short</option>
                <option value="long">long</option>
                <option value="short">short</option>
              </select>
            </Field>
            <Field label="Within (bars)">
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={500}
                value={cfg.condition.within}
                onChange={(e) => setCond({ ...cfg.condition, within: Math.max(1, Math.min(500, Math.round(Number(e.target.value)) || 1)) } as PsCondition)}
              />
            </Field>
          </>
        )}
        {Array.from({ length: Math.min(MAX_COLUMNS, cfg.columns.length + 1) }, (_, i) => (
          <Field key={i} label={'Column ' + (i + 1)}>
            <select
              aria-label={'Column ' + (i + 1)}
              value={cfg.columns[i] ?? ''}
              onChange={(e) => {
                const next = cfg.columns.slice()
                if (e.target.value) next[i] = e.target.value
                else next.splice(i, 1)
                patch({ columns: next.slice(0, MAX_COLUMNS) })
              }}
            >
              <option value="">— none —</option>
              {plots.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.title}
                </option>
              ))}
            </select>
          </Field>
        ))}
        <label className="ps-field ps-check">
          <input type="checkbox" checked={cfg.closedBar} onChange={(e) => patch({ closedBar: e.target.checked })} />
          <span>Last closed bar</span>
        </label>
      </div>

      <div className="ps-actions">
        {running ? (
          <button type="button" className="ps-btn primary" onClick={cancel}>
            Cancel
          </button>
        ) : (
          <button type="button" className="ps-btn primary" onClick={start} disabled={!cfg.script.trim() || !!meta?.status.error}>
            Run screener
          </button>
        )}
        <label className="ps-field ps-inline">
          <span>Re-run every</span>
          <select aria-label="Re-run every" value={cfg.everyMin} onChange={(e) => patch({ everyMin: Number(e.target.value) })}>
            <option value={0}>off</option>
            {[1, 5, 15, 60].map((m) => (
              <option key={m} value={m}>
                {m} min
              </option>
            ))}
          </select>
        </label>
        <span className="ps-sep" />
        <input className="ps-name" type="text" placeholder="Config name" maxLength={60} aria-label="Config name" value={cfg.name} onChange={(e) => patch({ name: e.target.value })} />
        <button type="button" className="ps-btn" onClick={saveConfig} disabled={!isSaved && saved.length >= MAX_SAVED_CONFIGS} title={isSaved ? 'Overwrite this saved config' : 'Save (max ' + MAX_SAVED_CONFIGS + ')'}>
          {isSaved ? 'Update' : 'Save'}
        </button>
        {saved.length > 0 && (
          <select aria-label="Saved screeners" value={isSaved ? cfg.id : ''} onChange={(e) => loadConfig(e.target.value)}>
            <option value="">Load saved…</option>
            {saved.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        )}
        {isSaved && (
          <button type="button" className="ps-btn" onClick={deleteConfig}>
            Delete
          </button>
        )}
        <button type="button" className="ps-btn" disabled={!rows.length} onClick={() => downloadText(toCsv(rows, cfg.columns.map(plotTitle)), 'pine-screener-' + cfg.tf + '.csv')}>
          Export CSV
        </button>
      </div>

      {prog && (
        <div className="ps-progress" role="status">
          <div className="ps-bar" aria-hidden="true">
            <i style={{ width: prog.total ? Math.round((prog.done / prog.total) * 100) + '%' : running ? '4%' : '100%' }} />
          </div>
          <span>
            {prog.phase === 'universe' && 'Building the universe…'}
            {prog.phase === 'scan' && prog.done + ' / ' + prog.total + ' scanned · ' + matches + ' match'}
            {prog.phase === 'done' && (prog.message ?? prog.done + ' scanned · ' + matches + ' match' + (prog.errors ? ' · ' + prog.errors + ' errors' : ''))}
            {prog.phase === 'cancelled' && 'Cancelled after ' + prog.done + ' of ' + prog.total}
            {prog.phase === 'failed' && 'Failed: ' + (prog.message ?? 'unknown error')}
          </span>
          {rows.length > 0 && (
            <label className="ps-field ps-check">
              <input type="checkbox" checked={onlyMatches} onChange={(e) => setOnlyMatches(e.target.checked)} />
              <span>Only matches</span>
            </label>
          )}
        </div>
      )}

      {rows.length > 0 && (
        <div className="sc-scroll ps-scroll">
          <table className="sc-table ps-table">
            <thead>
              <tr>
                {cols.map((c) => {
                  const on = sort.key === c.key
                  return (
                    <th key={c.key} className={c.key === 'symbol' ? 'sc-symcol' : ''} aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                      <button type="button" title={c.title} className={on ? 'on' : ''} onClick={() => setSort((s) => nextSort(s, c.key))}>
                        {c.label}
                        <span className="sc-arrow" aria-hidden="true">
                          {on ? (sort.dir === 'asc' ? '▲' : '▼') : ''}
                        </span>
                      </button>
                    </th>
                  )
                })}
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr
                  key={r.symbol}
                  tabIndex={0}
                  className={r.match ? 'ps-hit' : ''}
                  onClick={() => openChart(r.symbol, cfg.tf)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') openChart(r.symbol, cfg.tf)
                  }}
                  aria-label={'Open ' + r.symbol + ' on the chart at ' + cfg.tf}
                >
                  <td className="sc-symcol">
                    <span className="sc-sym">
                      <CoinBadge sym={r.symbol} size={20} />
                      <b>{r.symbol.replace(/USDT$/, '')}</b>
                    </span>
                  </td>
                  <td>{r.price == null ? '—' : pfmt(r.price)}</td>
                  <td className={tone(r.pct)}>{pctText(r.pct)}</td>
                  <td>
                    {r.signal ? (
                      <span className={'ps-pill ' + (r.signal === 'long' ? 'up' : 'dn') + (r.match ? ' on' : '')}>{r.signal}</span>
                    ) : (
                      <span className={'ps-pill ' + (r.match ? 'up on' : '')}>{r.match ? 'yes' : 'no'}</span>
                    )}
                  </td>
                  <td>{r.barsSince == null ? <span className="sc-na">—</span> : r.barsSince}</td>
                  {r.values.map((v, i) => (
                    <td key={i}>{valText(v)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {!shown.length && (
            <Empty className="sc-empty" title={onlyMatches ? 'No symbol matches yet' : 'Nothing to show'}>
              <span>{running ? 'Still scanning…' : 'Loosen the condition, widen the universe or change the timeframe.'}</span>
            </Empty>
          )}
        </div>
      )}

      {errored.length > 0 && (
        <details className="ps-errors">
          <summary>
            {errored.length} symbol{errored.length === 1 ? '' : 's'} with errors
          </summary>
          <ul>
            {errored.map((r) => (
              <li key={r.symbol}>
                <b>{r.symbol}</b> {r.error}
              </li>
            ))}
          </ul>
        </details>
      )}

      <div className="disclaimer">
        The script runs once per symbol over the last {cfg.bars} {cfg.tf} candles (one Binance klines call each, cached for 3 minutes)
        in a worker thread; a symbol over its time budget is listed under errors. Signals are judged on the
        {cfg.closedBar ? ' last closed bar' : ' forming bar, which can still change'}. Click a row to open it on the chart. Not financial advice.
      </div>
    </div>
  )
}
