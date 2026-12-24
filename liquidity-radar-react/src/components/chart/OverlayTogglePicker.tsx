// Panes dropdown for the price-action chart: every on/off overlay and side
// pane this session adds — Delta (CVD), whale bubbles, liquidations, volume profile, MTF
// confluence, book imbalance, ML and RL — grouped behind one rail button the
// way chart style, drawing tools and indicators are.
import { Fragment, lazy, Suspense, useEffect, useRef, useState } from 'react'
import { CvdBadge } from './CvdBadge'
import { WallsPanel } from './WallsPanel'
import { LiqPanel } from './LiqPanel'
import {
  getShowLiqLevels,
  getShowOptLevels,
  onProLevelsSettingsChange,
  setShowLiqLevels,
  setShowOptLevels,
} from '../../features/charts/proLevels/proLevelsSettings'
// The Pro levels overlays and their panels pull in the Pro Desk's liquidation
// and options code, so they load only once either overlay is switched on
// (now, or saved on from an earlier visit) — not with the first screen.
const loadProLevels = () => import('./ProLevelsPanel')
const LiqLevelsPanel = lazy(() => loadProLevels().then((m) => ({ default: m.LiqLevelsPanel })))
const OptLevelsPanel = lazy(() => loadProLevels().then((m) => ({ default: m.OptLevelsPanel })))
const bootProLevels = (): void => {
  if (getShowLiqLevels() || getShowOptLevels()) void loadProLevels().catch(() => {})
}
bootProLevels()
onProLevelsSettingsChange(bootProLevels)
import {
  getShowJournalTrades,
  onJournalTradesSettingsChange,
  setShowJournalTrades,
} from '../../features/charts/journalTrades/journalTradesSettings'
// Same deal for the journal layer: the drawing code and the journal module
// load only once "My journal trades" is on.
const loadJournalTrades = () => import('./JournalTradesPanel')
const JournalTradesPanel = lazy(() => loadJournalTrades().then((m) => ({ default: m.JournalTradesPanel })))
const bootJournalTrades = (): void => {
  if (getShowJournalTrades()) void loadJournalTrades().catch(() => {})
}
bootJournalTrades()
onJournalTradesSettingsChange(bootJournalTrades)
import { getShowLiquidations, onLiqSettingsChange, setShowLiquidations } from '../../features/liquidations/liqSettings'
import { getShowWalls, onWallSettingsChange, setShowWalls } from '../../features/orderbook/wallSettings'
import { useFitMenu } from './useFitMenu'
import { useDismiss } from '../common/useDismiss'
import { SERVER_BOT } from '../../features/selflearn/serverBot'
import {
  getShowBotTrades,
  getShowConfluence,
  getShowDelta,
  getShowDepthHeatmap,
  getShowMLPrediction,
  getShowOBGauge,
  getShowRLPolicy,
  getShowVolumeProfile,
  getShowWhaleBubbles,
  getVolumeProfileSettings,
  onOverlayTogglesChange,
  setShowBotTrades,
  setShowConfluence,
  setShowDelta,
  setShowDepthHeatmap,
  setShowMLPrediction,
  setShowOBGauge,
  setShowRLPolicy,
  setShowVolumeProfile,
  setShowWhaleBubbles,
  setVolumeProfileSettings,
} from '../../features/charts/overlayToggles'
import {
  VP_ROWS_MAX,
  VP_ROWS_MIN,
  VP_VA_MAX,
  VP_VA_MIN,
  isVpDisplay,
  isVpMode,
} from '../../features/charts/volumeProfile'
import { DeltaPaneSettings } from './DeltaPaneSettings'
import { resetPaneLayout } from '../../features/charts/chartRender'

type Pane = {
  id: string
  glyph: string
  name: string
  hint: string
  group: 'On the chart' | 'Panels'
  get: () => boolean
  set: (on: boolean) => void
}

const PANES: Pane[] = [
  {
    id: 'delta',
    glyph: 'Δ',
    name: 'Delta / CVD',
    hint: 'Taker buy − sell volume: per bar or cumulative',
    group: 'On the chart',
    get: getShowDelta,
    set: setShowDelta,
  },
  {
    id: 'whales',
    glyph: '🐋',
    name: 'Whale bubbles',
    hint: 'Large prints marked on the candles',
    group: 'On the chart',
    get: getShowWhaleBubbles,
    set: setShowWhaleBubbles,
  },
  {
    id: 'liqs',
    glyph: '◆',
    name: 'Liquidations',
    hint: 'Forced longs / shorts from Binance USDⓈ-M, sized by USD',
    group: 'On the chart',
    get: getShowLiquidations,
    set: setShowLiquidations,
  },
  {
    id: 'liqlv',
    glyph: '≡',
    name: 'Liquidation levels',
    hint: 'Estimated liquidation clusters from the Pro Desk map (Binance perp)',
    group: 'On the chart',
    get: getShowLiqLevels,
    set: setShowLiqLevels,
  },
  {
    id: 'optlv',
    glyph: 'OPT',
    name: 'Options levels',
    hint: 'Deribit max pain, top call / put OI strikes, GEX flip (BTC, ETH)',
    group: 'On the chart',
    get: getShowOptLevels,
    set: setShowOptLevels,
  },
  {
    id: 'vp',
    glyph: 'VP',
    name: 'Volume profile',
    hint: 'POC / VAH / VAL levels',
    group: 'On the chart',
    get: getShowVolumeProfile,
    set: setShowVolumeProfile,
  },
  {
    id: 'walls',
    glyph: 'LO',
    name: 'Large orders',
    hint: 'Order-book walls, CoinGlass-style',
    group: 'On the chart',
    get: getShowWalls,
    set: setShowWalls,
  },
  {
    id: 'depth',
    glyph: 'HM',
    name: 'Depth heatmap',
    hint: 'Resting order-book liquidity over time',
    group: 'On the chart',
    get: getShowDepthHeatmap,
    set: setShowDepthHeatmap,
  },
  {
    id: 'journal',
    glyph: 'J',
    name: 'My journal trades',
    hint: 'Entries / exits from your Trader Tools journal on this market (local only)',
    group: 'On the chart',
    get: getShowJournalTrades,
    set: setShowJournalTrades,
  },
  // Only where the server bot's database is configured (serverBot.ts).
  ...(SERVER_BOT
    ? [
        {
          id: 'bot',
          glyph: 'BOT',
          name: 'Bot trades',
          hint: 'Server bot open trade: entry, SL, TP',
          group: 'On the chart' as const,
          get: getShowBotTrades,
          set: setShowBotTrades,
        },
      ]
    : []),
  {
    id: 'mtf',
    glyph: 'MTF',
    name: 'MTF confluence',
    hint: 'Trend agreement across timeframes',
    group: 'Panels',
    get: getShowConfluence,
    set: setShowConfluence,
  },
  {
    id: 'ob',
    glyph: 'OB',
    name: 'Book imbalance',
    hint: 'Bid/ask pressure gauge',
    group: 'Panels',
    get: getShowOBGauge,
    set: setShowOBGauge,
  },
  {
    id: 'ml',
    glyph: 'ML',
    name: 'ML direction',
    hint: 'In-browser direction model',
    group: 'Panels',
    get: getShowMLPrediction,
    set: setShowMLPrediction,
  },
  {
    id: 'rl',
    glyph: 'RL',
    name: 'RL policy',
    hint: 'Q-learning trading policy',
    group: 'Panels',
    get: getShowRLPolicy,
    set: setShowRLPolicy,
  },
]

// A number box that lets you type freely (clearing it, typing "1" on the way
// to "120") and only commits in-range values; leaving it snaps back.
function NumField(props: {
  label: string
  value: number
  min: number
  max: number
  onCommit: (n: number) => void
}) {
  const { label, value, min, max, onCommit } = props
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <label>
      <span>{label}</span>
      <input
        type="number"
        min={min}
        max={max}
        step={1}
        value={draft ?? String(value)}
        onChange={(e) => {
          setDraft(e.target.value)
          const n = Number(e.target.value)
          if (e.target.value !== '' && n >= min && n <= max) onCommit(n)
        }}
        onBlur={() => setDraft(null)}
      />
    </label>
  )
}

function VolumeProfileSettings() {
  const s = getVolumeProfileSettings()
  return (
    <div className="ind-settings vp-settings">
      <label>
        <span>Range</span>
        <select
          value={s.mode}
          onChange={(e) => {
            if (isVpMode(e.target.value)) setVolumeProfileSettings({ mode: e.target.value })
          }}
        >
          <option value="visible">Visible range</option>
          <option value="session">Session (UTC day)</option>
          <option value="fixed">Last 24 h</option>
          <option value="all">All loaded</option>
        </select>
      </label>
      <NumField
        label="Rows"
        value={s.rows}
        min={VP_ROWS_MIN}
        max={VP_ROWS_MAX}
        onCommit={(rows) => setVolumeProfileSettings({ rows })}
      />
      <NumField
        label="Value area %"
        value={s.valueArea}
        min={VP_VA_MIN}
        max={VP_VA_MAX}
        onCommit={(valueArea) => setVolumeProfileSettings({ valueArea })}
      />
      <label>
        <span>Colour</span>
        <select
          value={s.display}
          onChange={(e) => {
            if (isVpDisplay(e.target.value)) setVolumeProfileSettings({ display: e.target.value })
          }}
        >
          <option value="va">Value area</option>
          <option value="updown">Taker buy / sell</option>
          <option value="delta">Delta per row</option>
        </select>
      </label>
      <label>
        <span>Naked POCs</span>
        <input
          type="checkbox"
          checked={s.naked}
          onChange={(e) => setVolumeProfileSettings({ naked: e.target.checked })}
        />
      </label>
      <label>
        <span>Developing POC</span>
        <input
          type="checkbox"
          checked={s.dpoc}
          onChange={(e) => setVolumeProfileSettings({ dpoc: e.target.checked })}
        />
      </label>
      <small className="vp-note">
        Each bar&apos;s volume is spread evenly over its high–low (klines carry no per-price volume), so rows
        are an approximation. Buy / sell is Binance taker-buy volume. Naked POCs: earlier UTC days&apos; POCs
        not traded through since.
      </small>
    </div>
  )
}

function PanesIcon() {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">
      <rect
        x="3.5"
        y="4"
        width="17"
        height="16"
        rx="2.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <path d="M3.5 13.5h17M13 4v9.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  )
}

export function OverlayTogglePicker() {
  const [, force] = useState(0)
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  useFitMenu(menuRef, open)

  useEffect(() => onOverlayTogglesChange(() => force((n) => n + 1)), [])
  useEffect(() => onWallSettingsChange(() => force((n) => n + 1)), [])
  useEffect(() => onLiqSettingsChange(() => force((n) => n + 1)), [])
  useEffect(() => onProLevelsSettingsChange(() => force((n) => n + 1)), [])
  useEffect(() => onJournalTradesSettingsChange(() => force((n) => n + 1)), [])

  useDismiss(open, () => setOpen(false), { inside: [wrapRef] })

  const onCount = PANES.filter((p) => p.get()).length

  return (
    <div className="panes-picker" ref={wrapRef}>
      <button
        type="button"
        className={'chart-tool-btn tvb-icon panes-btn' + (open ? ' open' : '')}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Panes"
        onClick={() => setOpen((o) => !o)}
      >
        <PanesIcon />
        {onCount > 0 && <span className="rail-count">{onCount}</span>}
        <span className="tvb-tip">Panes &amp; overlays</span>
      </button>

      {open && (
        <div className="panes-menu rail-menu" role="menu" aria-label="Panes" ref={menuRef}>
          <div className="rail-menu-head">
            <span>Panes</span>
            <small>{onCount} on</small>
          </div>
          {(['On the chart', 'Panels'] as const).map((g) => (
            <div key={g}>
              <div className="draw-menu-lbl">{g}</div>
              {PANES.filter((p) => p.group === g).map((p) => {
                const on = p.get()
                return (
                  <Fragment key={p.id}>
                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={on}
                      className={'pane-opt' + (on ? ' sel' : '')}
                      onClick={() => p.set(!on)}
                    >
                      <span className="pane-glyph">{p.glyph}</span>
                      <span className="pane-text">
                        <b>
                          {p.name}
                          {p.id === 'delta' && on && <CvdBadge />}
                        </b>
                        <small>{p.hint}</small>
                      </span>
                      <span className={'draw-switch' + (on ? ' on' : '')} aria-hidden="true">
                        <i />
                      </span>
                    </button>
                    {p.id === 'vp' && on && <VolumeProfileSettings />}
                    {p.id === 'walls' && on && <WallsPanel />}
                    {p.id === 'liqs' && on && <LiqPanel />}
                    {p.id === 'liqlv' && on && <Suspense fallback={null}><LiqLevelsPanel /></Suspense>}
                    {p.id === 'optlv' && on && <Suspense fallback={null}><OptLevelsPanel /></Suspense>}
                    {p.id === 'journal' && on && <Suspense fallback={null}><JournalTradesPanel /></Suspense>}
                    {p.id === 'delta' && on && <DeltaPaneSettings />}
                  </Fragment>
                )
              })}
            </div>
          ))}
          <div className="draw-menu-lbl">Layout</div>
          <button
            type="button"
            role="menuitem"
            className="pane-opt"
            onClick={() => {
              resetPaneLayout()
              setOpen(false)
            }}
          >
            <span className="pane-glyph" aria-hidden="true">
              ⇕
            </span>
            <span className="pane-text">
              <b>Reset pane layout</b>
              <small>Default indicator pane heights, none folded or maximized</small>
            </span>
          </button>
        </div>
      )}
    </div>
  )
}
