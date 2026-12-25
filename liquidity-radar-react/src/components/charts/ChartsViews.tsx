// The Charts tab, after the owner's reference: the main chart beside a Chart
// Intelligence panel and a multi-chart workspace with layout controls. All
// figures come from live state; the workspace panels themselves are drawn by
// features/charts/multiCharts.
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { state } from '../../services/store'
import { baseOf } from '../../utils/coins'
import { useTick, CHART_TABS } from '../useTick'
import { HomeIcon } from '../home/icons'
import type { HomeIconId } from '../home/icons'
import { calcATR, calcBB, calcMACD, calcRSI } from '../../utils/indicators'
import { confluenceSummary, onConfluenceChange } from '../../features/analysis/confluence'
import { signalData } from '../../features/signals'
import { getIndicators, subscribeIndicators } from '../../features/charts/indicators/store'
import { indicatorDef, instanceLabel } from '../../features/charts/indicators/registry'
import {
  mcColumns,
  mcCount,
  mcSetColumns,
  onMcChange,
} from '../../features/charts/multiCharts'
import { PanelIndicatorButtons } from '../chart/PanelIndicatorButtons'
import { LinkSyncOptions } from '../chart/LinkSyncOptions'

type Candle = { t: number; o: number; h: number; l: number; c: number; v: number }
const w = window as unknown as { switchTab?: (t: string) => void }

function useBump(sub: (fn: () => void) => () => void) {
  const [, f] = useState(0)
  useEffect(() => sub(() => f((n) => n + 1)), [sub])
}

/** Higher highs and higher lows (or the reverse) across the last 40 bars, in two halves. */
function structure(cs: Candle[]): 'up' | 'down' | 'range' {
  const a = cs.slice(-40, -20)
  const b = cs.slice(-20)
  if (a.length < 10 || b.length < 10) return 'range'
  const hi = (x: Candle[]) => Math.max(...x.map((c) => c.h))
  const lo = (x: Candle[]) => Math.min(...x.map((c) => c.l))
  if (hi(b) > hi(a) && lo(b) > lo(a)) return 'up'
  if (hi(b) < hi(a) && lo(b) < lo(a)) return 'down'
  return 'range'
}

/** One labelled read in the Overview tab. */
const Row = ({
  icon,
  tone,
  title,
  children,
}: {
  icon: HomeIconId
  tone: string
  title: string
  children: ReactNode
}) => (
  <div className={'ci-row ' + tone}>
    <span className="ci-ico">
      <HomeIcon id={icon} size={22} />
    </span>
    <div className="ci-txt">
      <small>{title}</small>
      {children}
    </div>
  </div>
)

/** Compact number for indicator readouts: 2 decimals, or 3 significant figures when tiny. */
const short = (v: number) =>
  Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toPrecision(3)
const tag = (txt: string, tone: 'up' | 'dn' | 'mid' | 'dim') => <span className={'rd-tag ' + tone}>{txt}</span>

/** RSI, MACD, Bollinger width and ATR on the charted bars (was the Radar tab's Quick Stats card). */
function QuickStats({ cs }: { cs: Candle[] }) {
  const closes = cs.map((c) => c.c)
  const enough = closes.length >= 30
  const rsi = enough ? calcRSI(closes) : null
  const macd = enough ? calcMACD(closes) : null
  const bb = enough ? calcBB(closes) : null
  const atr = cs.length > 15 ? calcATR(cs) : null
  const last = closes[closes.length - 1]
  const bbw = bb && bb.mid ? ((bb.up - bb.lo) / bb.mid) * 100 : null
  const atrPct = atr && last ? (atr / last) * 100 : null
  return (
    <div className="ci-inds ci-qs">
      <small>Quick Stats</small>
      <ul>
        <li>
          <span>RSI (14)</span>
          <b>{rsi != null ? rsi.toFixed(1) : '—'}</b>
          {rsi != null &&
            (rsi >= 70
              ? tag('Overbought', 'dn')
              : rsi >= 55
                ? tag('Bullish', 'up')
                : rsi <= 30
                  ? tag('Oversold', 'up')
                  : rsi <= 45
                    ? tag('Bearish', 'dn')
                    : tag('Neutral', 'dim'))}
        </li>
        <li>
          <span>MACD</span>
          <b>{macd ? (macd.hist >= 0 ? '+' : '') + short(macd.hist) : '—'}</b>
          {macd && (macd.hist >= 0 ? tag('Bullish', 'up') : tag('Bearish', 'dn'))}
        </li>
        <li>
          <span>BB Width</span>
          <b>{bbw != null ? bbw.toFixed(2) + '%' : '—'}</b>
          {bbw != null && (bbw < 1.5 ? tag('Squeeze', 'mid') : bbw > 5 ? tag('Wide', 'mid') : tag('Normal', 'dim'))}
        </li>
        <li>
          <span>ATR (14)</span>
          <b>{atr != null ? short(atr) : '—'}</b>
          {atrPct != null && (atrPct > 1.5 ? tag('High', 'dn') : atrPct > 0.6 ? tag('Medium', 'mid') : tag('Low', 'dim'))}
        </li>
      </ul>
    </div>
  )
}

function Overview() {
  const cs = state.candles as Candle[]
  const st = structure(cs)
  const closes = cs.map((c) => c.c)
  const rets = closes
    .slice(-97)
    .map((c, i, a) => (i ? Math.log(c / a[i - 1]) : 0))
    .slice(1)
  const vol =
    rets.length > 2
      ? Math.sqrt(rets.reduce((s, r) => s + r * r, 0) / rets.length) * Math.sqrt(rets.length) * 100
      : null
  const v = cs.map((c) => c.v)
  const recent = v.slice(-10).reduce((a, b) => a + b, 0)
  const prior = v.slice(-20, -10).reduce((a, b) => a + b, 0)
  const volUp = prior > 0 ? recent / prior : 1
  const inds = getIndicators()
  return (
    <div className="ci-list">
      <Row
        icon="overview"
        tone={st === 'up' ? 'up' : st === 'down' ? 'dn' : ''}
        title="Current Trend"
      >
        <b className={st === 'up' ? 'up' : st === 'down' ? 'dn' : ''}>
          {st === 'up' ? '↗ Uptrend' : st === 'down' ? '↘ Downtrend' : '→ Ranging'}
        </b>
        <span>
          {st === 'up'
            ? 'Higher highs & higher lows'
            : st === 'down'
              ? 'Lower highs & lower lows'
              : 'No clear swing structure'}
        </span>
      </Row>
      {/* Key Levels lived here too, repeating the Radar tab's Key Levels card
          and the Structure panel's support / resistance (audit U11). */}
      <Row icon="sentiment" tone="" title={'Volatility (' + rets.length + ' bars)'}>
        <b>{vol != null ? vol.toFixed(2) + '%' : '—'}</b>
        <span className="ci-tag">
          {vol == null ? '' : vol > 3 ? 'High' : vol > 1.2 ? 'Moderate' : 'Low'}
        </span>
      </Row>
      <Row icon="liqs" tone={volUp >= 1 ? 'up' : 'dn'} title="Volume State">
        <b className={volUp >= 1 ? 'up' : 'dn'}>{volUp >= 1 ? 'Increasing' : 'Decreasing'}</b>
        <span className="ci-tag">
          {volUp >= 1.15 ? 'Above average' : volUp <= 0.85 ? 'Below average' : 'Near average'}
        </span>
      </Row>
      <QuickStats cs={cs} />
      <div className="ci-inds">
        <small>Active Indicators</small>
        {inds.length ? (
          <ul>
            {inds.map((ins) => {
              const def = indicatorDef(ins.type)
              if (!def) return null
              return (
                <li key={ins.uid}>
                  <i style={{ background: def.outputs[0]?.color || 'var(--green)' }} />
                  <span>{instanceLabel(def, ins.params)}</span>
                  <em>{def.group}</em>
                </li>
              )
            })}
          </ul>
        ) : (
          <span className="ci-none">None — add some from the chart’s indicator menu.</span>
        )}
      </div>
    </div>
  )
}

function Signals() {
  useBump(onConfluenceChange)
  const sig = (
    signalData as Array<{
      sym: string
      score: number
      master: { type: string }
      conv?: { agree: number; of: number }
    }>
  ).find((s) => s.sym === state.symbol)
  return (
    <div className="ci-list">
      <div className="ci-row">
        <div className="ci-txt">
          <small>Scanner signal</small>
          {sig ? (
            <b
              className={sig.master.type === 'BUY' ? 'up' : sig.master.type === 'SELL' ? 'dn' : ''}
            >
              {sig.master.type} · score {sig.score > 0 ? '+' : ''}
              {sig.score}
              {sig.conv ? ' · ' + sig.conv.agree + '/' + sig.conv.of + ' TF' : ''}
            </b>
          ) : (
            <span>{baseOf(state.symbol)} is not in the scanner’s current sweep.</span>
          )}
        </div>
      </div>
      {/* One line: the timeframe-by-timeframe table is the Radar's Multi-Timeframe card. */}
      <small className="ci-foot">
        Multi-timeframe overall:{' '}
        {confluenceSummary() === 'bull'
          ? 'Bullish'
          : confluenceSummary() === 'bear'
            ? 'Bearish'
            : 'Neutral'}
        {' · '}
        <button type="button" className="rd-link" onClick={() => w.switchTab?.('radar')}>
          Details →
        </button>
      </small>
    </div>
  )
}

// The model's own tab moved to the Neural Net page, which owns the direction model.
const TABS = ['Overview', 'Signals'] as const

/**
 * Trend, quick stats and the signal read for the charted coin. It lives in the
 * chart's right rail (ChartSidePanel), which supplies the heading; it used to
 * be a 330px card beside the chart on the Charts tab, competing with the rail.
 */
export function ChartIntel() {
  useTick(2000, CHART_TABS)
  useBump(subscribeIndicators)
  const [tab, setTab] = useState<(typeof TABS)[number]>('Overview')
  return (
    <div className="ci ci-rail" aria-label={'Chart intelligence, ' + baseOf(state.symbol) + '/USDT'}>
      {/* Roving tabindex: Tab enters the strip once, the arrows (and Home /
          End) move between tabs, as the ARIA tabs pattern expects. */}
      <div
        className="ci-tabs"
        role="tablist"
        aria-label="Chart intelligence views"
        onKeyDown={(e) => {
          const i = TABS.indexOf(tab)
          const next =
            e.key === 'ArrowRight'
              ? (i + 1) % TABS.length
              : e.key === 'ArrowLeft'
                ? (i - 1 + TABS.length) % TABS.length
                : e.key === 'Home'
                  ? 0
                  : e.key === 'End'
                    ? TABS.length - 1
                    : -1
          if (next < 0) return
          e.preventDefault()
          setTab(TABS[next])
          ;(e.currentTarget.children[next] as HTMLElement | undefined)?.focus()
        }}
      >
        {TABS.map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            id={tabId(t)}
            aria-selected={t === tab}
            aria-controls="ci-panel"
            tabIndex={t === tab ? 0 : -1}
            className={t === tab ? 'on' : ''}
            onClick={() => setTab(t)}
          >
            {t}
          </button>
        ))}
      </div>
      <div id="ci-panel" role="tabpanel" aria-labelledby={tabId(tab)}>
        {tab === 'Overview' ? <Overview /> : <Signals />}
      </div>
    </div>
  )
}

/** A tab's element id (spaces are not allowed in one). */
const tabId = (t: string): string => 'ci-tab-' + t.replace(/\s+/g, '-')

export function WorkspaceHead() {
  useBump(onMcChange)
  useTick(5000, ['multichart'])
  const cols = mcColumns()
  // The feed state, not a badge that always said "Live".
  const live = document.getElementById('statusTxt')?.textContent === 'Live'
  return (
    <div className="ws-head">
      {/* "Comparison grid": the toolbar's layout picker splits the main chart
          into cells; this is a separate grid of small charts below it. */}
      <span className="ws-title">
        <HomeIcon id="radar" size={20} />
        Comparison Grid
      </span>
      <label className="ws-ctl">
        <HomeIcon id="overview" size={15} />
        <select
          value={cols}
          onChange={(e) => mcSetColumns(Number(e.target.value))}
          aria-label="Comparison grid columns"
        >
          <option value={2}>Grid · 2 columns</option>
          <option value={3}>Grid · 3 columns</option>
          <option value={4}>Grid · 4 columns</option>
        </select>
      </label>
      <span className="ws-ctl ws-count">{mcCount()} Charts</span>
      <LinkSyncOptions scope="mc" compact />
      <span className={'ws-live' + (live ? '' : ' off')}>
        <i />
        {live ? 'Live' : 'Connecting'}
      </span>
      {/* Portals the indicators button into every multi-chart panel header
          (this workspace's and the layouts around the main chart). */}
      <PanelIndicatorButtons />
    </div>
  )
}
