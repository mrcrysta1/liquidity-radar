// Global keyboard shortcuts: Escape (exit fullscreen, close modals), / (focus
// search, or the indicator picker on the chart), ? (shortcut sheet), F / Shift+F
// (fullscreen), one-key tab switching, and TradingView's default chart hotkeys
// (Alt+letter tools and scale modes, Alt+A/W/S, Ctrl+Z/Y/S/K, Ctrl+↑/↓ zoom,
// ←/→ scroll, Shift+←/→ replay stepping, typing a symbol or an interval).
// The key rules live in ./tvKeys; registered by the engine during init().
import { isFullScreen, setFullScreen } from '../charts/chartRender'
import { resetChartView, scaleNavSnapshot, scrollChart, setInvert, toggleScaleMode, zoomChart } from '../charts/scaleNav'
import { $, openModal, showToast } from '../../utils/dom'
import { switchTab } from '../actions/userActions'
import { toggleDock } from '../chat/dock'
import { toggleNavHidden } from '../nav/navState'
import { redoDrawing, setDrawTool, undoDrawing } from '../charts/drawTools'
import { isReplayOn, step as stepReplay } from '../charts/replay'
import { saveCurrentLayout } from '../charts/savedLayouts'
import { isMaximized, toggleMaximize } from '../charts/companionCharts'
import { takeChartSnapshot } from '../charts/snapshot'
import { allTimeframes, setTimeframe, tfLong } from '../charts/timeframes'
import { renderAlerts } from '../alerts/alerts'
import { addToWatchlist, getWatchlists } from '../favorites/favorites'
import { marketRow } from '../markets/catalog'
import { state } from '../../services/store'
import { baseOf } from '../../utils/coins'
import {
  CHART_DATA_WINDOW_EVENT,
  CHART_INDICATORS_EVENT,
  CHART_SYMBOL_SEARCH_EVENT,
  chartKeyAction,
  intervalStarter,
  parseTvInterval,
  symbolStarter,
} from './tvKeys'
import type { ChartAction } from './tvKeys'

/** Every shortcut, for the "?" sheet. */
const SHORTCUTS: Array<[string, Array<[string, string]>]> = [
  [
    'Drawing',
    [
      ['Alt+T', 'Trend line'],
      ['Alt+H', 'Horizontal line'],
      ['Alt+J', 'Horizontal ray'],
      ['Alt+V', 'Vertical line'],
      ['Alt+C', 'Cross line'],
      ['Alt+F', 'Fib retracement'],
      ['Alt+Shift+R', 'Rectangle'],
      ['Delete', 'Remove selected drawing'],
      ['Ctrl+Z', 'Undo drawing change'],
      ['Ctrl+Y', 'Redo'],
      ['Esc', 'Cancel tool / drop selection'],
    ],
  ],
  [
    'Scale & view',
    [
      ['Alt+R', 'Reset chart view'],
      ['Alt+I', 'Invert scale'],
      ['Alt+L', 'Log scale'],
      ['Alt+P', 'Percent scale'],
      ['Ctrl+↑ / ↓', 'Zoom in / out'],
      ['← / →', 'Scroll one bar'],
      ['Alt+Enter', 'Maximize chart (multi-chart)'],
      ['F / Shift+F', 'Full screen'],
    ],
  ],
  [
    'Chart',
    [
      ['Alt+A', 'Add alert'],
      ['Alt+W', 'Add symbol to watchlist'],
      ['Alt+S', 'Take a snapshot'],
      ['Alt+D', 'Data window'],
      ['Ctrl+S', 'Save layout'],
      ['/', 'Indicators'],
      ['Shift+→ / ←', 'Step bar replay'],
    ],
  ],
  [
    'Symbol & interval',
    [
      ['A–Z', 'Symbol search (Charts tab)'],
      ['Ctrl+K', 'Symbol search'],
      ['0–9', 'Interval: 5, 60, 4H, 1D, W…'],
      [',', 'Interval box'],
    ],
  ],
  [
    'App',
    [
      ['H', 'Dashboard'],
      ['R', 'Radar'],
      ['C', 'Charts'],
      ['S', 'Signals'],
      ['M', 'Market'],
      ['B', 'Bubbles'],
      ['P', 'Pro Desk'],
      ['A', 'Analysis'],
      ['N', 'News'],
      ['T', 'Radar AI'],
      ['/', 'Search'],
      ['\\', 'Hide / show navigation'],
      ['?', 'This list'],
    ],
  ],
]

/** The shortcut sheet: a real dialog rather than a toast that ran off screen. */
function showShortcuts(): void {
  let dlg = document.getElementById('kbdDialog') as HTMLDialogElement | null
  if (!dlg) {
    dlg = document.createElement('dialog')
    dlg.id = 'kbdDialog'
    dlg.className = 'kbd-dialog'
    dlg.setAttribute('aria-label', 'Keyboard shortcuts')
    const mod = /Mac|iP(hone|ad)/.test(navigator.platform)
    const key = (k: string) => (mod ? k.replace('Ctrl+', '⌘').replace('Alt+', '⌥') : k)
    dlg.innerHTML =
      '<header><b>Keyboard shortcuts</b><button type="button" aria-label="Close">×</button></header>' +
      SHORTCUTS.map(
        ([group, rows]) =>
          '<section><h4>' +
          group +
          '</h4><dl>' +
          rows.map(([k, what]) => '<dt><kbd>' + key(k) + '</kbd></dt><dd>' + what + '</dd>').join('') +
          '</dl></section>',
      ).join('') +
      '<section><p class="kbd-note">On the Charts tab (and in full screen) a letter opens symbol search, as on ' +
      'TradingView; on the other tabs the letters switch tabs.</p>' +
      '<p class="kbd-note">Links: <code>/c/BTC?tf=15m</code> opens the chart on a coin and interval; ' +
      '<code>/pro/derivatives?coin=ETH</code> opens a Pro Desk section (its Copy link button writes one).</p></section>'
    dlg.querySelector('button')!.addEventListener('click', () => dlg!.close())
    // A click on the backdrop (outside the box) closes it too.
    dlg.addEventListener('click', (e) => {
      if (e.target === dlg) dlg!.close()
    })
    document.body.appendChild(dlg)
  }
  if (!dlg.open) dlg.showModal()
}

/** The price-action chart is on screen (Radar or Charts tab). */
const chartShowing = (): boolean =>
  !!document.querySelector('.tab-section.active .chart-host #radarChartCard')

/**
 * Letters go to symbol search (TradingView) rather than switching tabs: on
 * the Charts tab, or with the chart in full screen.
 */
const chartTyping = (): boolean =>
  chartShowing() && (!!document.querySelector('#tab-multichart.active') || isFullScreen())

/** A modal is up: shortcuts other than Escape leave the page alone. */
function modalOpen(): boolean {
  if (document.querySelector('.modal-overlay.open, dialog[open]')) return true
  return [...document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')].some(
    (d) => d.offsetParent !== null,
  )
}

/** Focus is on the page itself or the chart's plot (not a menu or list). */
function focusOnChart(): boolean {
  const a = document.activeElement as HTMLElement | null
  return !a || a === document.body || !!a.closest('#chart')
}

export const SHORTCUT_TABS: Record<string, string> = {
  h: 'home',
  r: 'radar',
  c: 'multichart',
  s: 'signals',
  m: 'market',
  b: 'bubbles',
  p: 'pro',
  a: 'analysis',
  n: 'news',
}

// ---- Symbol search: letters typed in a burst build one query ----
let typed = ''
let typedAt = 0
function openSymbolSearch(letter: string): void {
  const now = Date.now()
  typed = now - typedAt < 500 ? typed + letter : letter
  typedAt = now
  window.dispatchEvent(new CustomEvent(CHART_SYMBOL_SEARCH_EVENT, { detail: { query: typed } }))
}

// ---- Interval box ----
function closeIntervalBox(): void {
  document.getElementById('tvIntervalBox')?.remove()
}
function applyInterval(text: string): void {
  const id = parseTvInterval(text)
  const def = id ? allTimeframes().find((t) => t.id === id) : null
  if (!def) {
    showToast('Interval "' + text.trim() + '" is not available')
    return
  }
  setTimeframe(def.id)
  showToast('Interval: ' + tfLong(def.id))
}
function openIntervalBox(start: string): void {
  closeIntervalBox()
  const box = document.createElement('div')
  box.id = 'tvIntervalBox'
  box.className = 'tv-interval'
  box.setAttribute('role', 'dialog')
  box.setAttribute('aria-label', 'Change interval')
  box.innerHTML =
    '<label for="tvIntervalInput">Change interval</label>' +
    '<input id="tvIntervalInput" type="text" autocomplete="off" spellcheck="false" maxlength="6">' +
    '<small>5 · 15 · 60 · 4H · 1D · W — Enter</small>'
  const card = document.querySelector('.tab-section.active #radarChartCard') ?? document.getElementById('radarChartCard')
  const r = card?.getBoundingClientRect()
  box.style.left = (r && r.width ? r.left + r.width / 2 : window.innerWidth / 2) + 'px'
  box.style.top = (r && r.height ? r.top + Math.min(r.height / 2, 260) : window.innerHeight / 3) + 'px'
  ;(document.fullscreenElement ?? document.body).appendChild(box)
  const input = box.querySelector('input')!
  input.value = start
  input.addEventListener('keydown', (e) => {
    // The box's keys are its own: the page's shortcuts must not see them.
    e.stopPropagation()
    if (e.key === 'Enter') {
      e.preventDefault()
      const v = input.value
      closeIntervalBox()
      if (v.trim()) applyInterval(v)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      closeIntervalBox()
    }
  })
  input.addEventListener('blur', () => setTimeout(closeIntervalBox, 0))
  input.focus()
  input.setSelectionRange(input.value.length, input.value.length)
}

/** Alt+W: the charted symbol into the active watchlist. */
function addToActiveWatchlist(): void {
  const st = getWatchlists()
  const wl = st.lists.find((l) => l.id === st.active) ?? st.lists[0]
  if (!wl) return
  const base = marketRow(state.symbol).ticker
  if (wl.symbols.includes(base)) {
    showToast(base + ' is already in ' + wl.name)
    return
  }
  addToWatchlist(wl.id, base)
  const added = getWatchlists().lists.find((l) => l.id === wl.id)?.symbols.includes(base)
  showToast(added ? base + ' added to ' + wl.name : wl.name + ' is full')
}

/** Run one of TradingView's chart hotkeys. Returns whether it applied. */
function runChartAction(a: ChartAction): boolean {
  switch (a.kind) {
    case 'tool':
      setDrawTool(a.id)
      return true
    case 'reset':
      resetChartView()
      return true
    case 'invert':
      setInvert(!scaleNavSnapshot().invert)
      return true
    case 'log':
      toggleScaleMode('log')
      return true
    case 'percent':
      toggleScaleMode('percent')
      return true
    case 'alert':
      renderAlerts()
      openModal('alModal')
      return true
    case 'watchlist':
      addToActiveWatchlist()
      return true
    case 'snapshot':
      takeChartSnapshot()
      return true
    case 'maximize':
      // Only a multi-chart layout has a chart to maximize.
      if (!document.querySelector('#chartLayout.multi')) return false
      toggleMaximize()
      return true
    case 'zoom':
      zoomChart(a.dir)
      return true
    case 'scroll':
      // Arrows belong to whatever control has focus (menus, sliders, lists).
      if (!focusOnChart()) return false
      scrollChart(a.bars)
      return true
    case 'undo':
      undoDrawing()
      return true
    case 'redo':
      redoDrawing()
      return true
    case 'save': {
      const name = baseOf(state.symbol) + ' ' + state.tf
      const r = saveCurrentLayout(name)
      showToast(r.error ? r.error : 'Layout saved as "' + name + '"')
      return true
    }
    case 'symbolSearch':
      typed = ''
      window.dispatchEvent(new CustomEvent(CHART_SYMBOL_SEARCH_EVENT, { detail: { query: '' } }))
      return true
    case 'dataWindow':
      window.dispatchEvent(new Event(CHART_DATA_WINDOW_EVENT))
      return true
  }
}

export function initKeyboard(): void {
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      if (isFullScreen()) setFullScreen(false)
      // A modal or full screen closes first; the next Escape restores the grid.
      else if (isMaximized() && !document.querySelector('.modal-overlay.open')) toggleMaximize(false)
      const modals = document.querySelectorAll('.modal-overlay.open')
      modals.forEach((m) => m.classList.remove('open'))
      return
    }
    const t = e.target as HTMLElement | null
    const typing =
      !!t &&
      (t.tagName === 'INPUT' ||
        t.tagName === 'TEXTAREA' ||
        t.tagName === 'SELECT' ||
        t.isContentEditable)
    if (typing) return
    if (modalOpen()) return
    // TradingView's chart hotkeys (e.code for Alt+letter: on a Mac Option+R types "®").
    const action = chartKeyAction(e)
    if (action) {
      // Ctrl+K off the chart: the app's search.
      if (action.kind === 'symbolSearch' && !chartShowing()) {
        e.preventDefault()
        window.dispatchEvent(new Event('lr:open-search'))
        return
      }
      if (chartShowing() && runChartAction(action)) {
        e.preventDefault()
        return
      }
      if (action.kind !== 'scroll') return
    }
    // Shift+arrows step bar replay one bar.
    if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && isReplayOn()) {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault()
        stepReplay(e.key === 'ArrowRight' ? 1 : -1)
        return
      }
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return
    if (e.key === '/') {
      e.preventDefault()
      // On the chart "/" opens the indicators, as on TradingView.
      if (chartShowing()) {
        window.dispatchEvent(new Event(CHART_INDICATORS_EVENT))
        return
      }
      const cs = $('coinSearch') as HTMLInputElement | null
      if (cs) {
        cs.focus()
        cs.select()
      } else {
        // The search lives behind the header button (components/search/HeaderSearch).
        window.dispatchEvent(new Event('lr:open-search'))
      }
      return
    }
    if (e.key === '?') {
      e.preventDefault()
      showShortcuts()
      return
    }
    // Backslash hides / shows the navigation rail (the header's hamburger).
    // A phone has the bottom bar instead, so the key is left alone there.
    if (e.key === '\\') {
      if (!window.matchMedia('(min-width:901px)').matches) return
      e.preventDefault()
      toggleNavHidden()
      return
    }
    if (e.key === 'f' || e.key === 'F') {
      // Full screen only makes sense where the price-action chart is showing —
      // the Radar and Charts tabs both host it. F, and TradingView's Shift+F.
      const host = document.querySelector('.tab-section.active .chart-host #radarChartCard')
      if (host) $('fsBtn')?.click()
      return
    }
    // A digit (or ",") on the chart opens the interval box, as on TradingView.
    if (intervalStarter(e) && chartShowing()) {
      e.preventDefault()
      if (!e.repeat) openIntervalBox(e.key === ',' ? '' : e.key)
      return
    }
    // A letter on the Charts tab opens symbol search with it typed.
    if (symbolStarter(e) && chartTyping()) {
      e.preventDefault()
      if (!e.repeat) openSymbolSearch(e.key.toUpperCase())
      return
    }
    const k = e.key.toLowerCase()
    // The assistant is a dock now, not a tab — same key, different verb.
    if (k === 't') {
      toggleDock()
      return
    }
    // A key pressed while working the chart (focus on one of its controls)
    // must not throw the user onto another page.
    if (document.activeElement?.closest('#radarChartCard, #mcGrid')) return
    if (SHORTCUT_TABS[k]) switchTab(SHORTCUT_TABS[k])
  })
}
