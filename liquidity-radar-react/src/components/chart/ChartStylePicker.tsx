// Chart-style picker: an icon button that opens a list of styles, each drawn
// as a small coloured preview of what it puts on the chart. No text label on
// the trigger — the icon is the label, and hovering names it.
import { useEffect, useRef, useState } from 'react'
import {
  CHART_STYLES,
  getChartStyle,
  getRangeSettings,
  setChartStyle,
  setManualRange,
  setRangeMode,
  styleDef,
  subscribeChartStyle,
} from '../../features/charts/chartStyle'
import type { ChartStyleId } from '../../features/charts/chartStyle'
import { rangeSizeInfo } from '../../features/charts/series/rangeView'
import { LineFamilyIcon } from './LineFamilyIcon'
import {
  isReversalStyle,
  rangeSizeLabel,
  subscribeReversalSettings,
} from '../../features/charts/series/reversalSettings'
import { ReversalSettings } from './ReversalSettings'
import { state } from '../../services/store'
import { pfmt } from '../../utils/format'

const UP = 'var(--green)'
const DN = 'var(--red)'
const PRI = 'var(--primary)'

/** A miniature of the style, in the palette's own colours. */
function StyleIcon({ id, size = 16 }: { id: ChartStyleId; size?: number }) {
  const p = { width: size, height: size, viewBox: '0 0 24 24', 'aria-hidden': true as const }
  const lineFamily = LineFamilyIcon({ id, size })
  if (lineFamily) return lineFamily
  if (id === 'candle' || id === 'hollow') {
    const hollow = id === 'hollow'
    return (
      <svg {...p}>
        <path d="M7.5 3v4M7.5 17v4" stroke={UP} strokeWidth="1.6" strokeLinecap="round" />
        <rect
          x="4.5"
          y="7"
          width="6"
          height="10"
          rx="1"
          fill={hollow ? 'none' : UP}
          stroke={UP}
          strokeWidth="1.6"
        />
        <path d="M16.5 2v5M16.5 15v7" stroke={DN} strokeWidth="1.6" strokeLinecap="round" />
        <rect
          x="13.5"
          y="7"
          width="6"
          height="8"
          rx="1"
          fill={hollow ? 'none' : DN}
          stroke={DN}
          strokeWidth="1.6"
        />
      </svg>
    )
  }
  if (id === 'bar') {
    return (
      <svg {...p}>
        <path
          d="M7.5 3v18M7.5 7H4M7.5 14h3.5"
          stroke={UP}
          strokeWidth="1.7"
          strokeLinecap="round"
        />
        <path
          d="M16.5 3v18M16.5 8h-3.5M16.5 16H20"
          stroke={DN}
          strokeWidth="1.7"
          strokeLinecap="round"
        />
      </svg>
    )
  }
  if (id === 'heikin') {
    // Three smoothed candles in a run: no lower wick on the up legs.
    return (
      <svg {...p}>
        <path d="M5 9v2M12 5v2" stroke={UP} strokeWidth="1.4" strokeLinecap="round" />
        <rect x="3" y="11" width="4" height="9" rx=".8" fill={UP} />
        <rect x="10" y="7" width="4" height="10" rx=".8" fill={UP} />
        <path d="M19 20v2" stroke={DN} strokeWidth="1.4" strokeLinecap="round" />
        <rect x="17" y="14" width="4" height="6" rx=".8" fill={DN} />
      </svg>
    )
  }
  if (id === 'hlc') {
    return (
      <svg {...p}>
        <path d="M7.5 3v18M7.5 10h3.5" stroke={UP} strokeWidth="1.7" strokeLinecap="round" />
        <path d="M16.5 3v18M16.5 15H20" stroke={DN} strokeWidth="1.7" strokeLinecap="round" />
      </svg>
    )
  }
  if (id === 'highlow') {
    return (
      <svg {...p}>
        <rect x="3.5" y="9" width="4" height="11" rx=".8" fill={PRI} />
        <rect x="10" y="4" width="4" height="12" rx=".8" fill={PRI} />
        <rect x="16.5" y="7" width="4" height="8" rx=".8" fill={PRI} />
      </svg>
    )
  }
  if (id === 'columns') {
    return (
      <svg {...p}>
        <rect x="3" y="12" width="4" height="9" fill={UP} opacity=".75" />
        <rect x="8.5" y="7" width="4" height="14" fill={UP} opacity=".75" />
        <rect x="14" y="10" width="4" height="11" fill={DN} opacity=".75" />
        <rect x="19.5" y="13" width="2.5" height="8" fill={DN} opacity=".75" />
      </svg>
    )
  }
  if (id === 'line') {
    return (
      <svg {...p}>
        <path
          d="M3 17l5-6 4 4 4-8 5 5"
          fill="none"
          stroke={PRI}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    )
  }
  if (id === 'area') {
    const gid = 'ar' + size
    return (
      <svg {...p}>
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={PRI} stopOpacity="0.55" />
            <stop offset="100%" stopColor={PRI} stopOpacity="0.04" />
          </linearGradient>
        </defs>
        <path d="M3 17l5-6 4 4 4-8 5 5v9H3z" fill={`url(#${gid})`} />
        <path
          d="M3 17l5-6 4 4 4-8 5 5"
          fill="none"
          stroke={PRI}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    )
  }
  if (id === 'volcandle') {
    return (
      <svg {...p}>
        <path d="M5 4v3M5 15v5" stroke={UP} strokeWidth="1.4" strokeLinecap="round" />
        <rect x="3.5" y="7" width="3" height="8" fill={UP} />
        <path d="M12 2v4M12 16v6" stroke={DN} strokeWidth="1.4" strokeLinecap="round" />
        <rect x="8.5" y="6" width="7" height="10" fill={DN} />
        <path d="M19.5 5v3M19.5 14v5" stroke={UP} strokeWidth="1.4" strokeLinecap="round" />
        <rect x="18" y="8" width="3.2" height="6" fill={UP} />
      </svg>
    )
  }
  if (id === 'footprint') {
    return (
      <svg {...p}>
        <rect x="3" y="4" width="8" height="16" fill="none" stroke={DN} strokeWidth="1.2" />
        <rect x="13" y="4" width="8" height="16" fill="none" stroke={UP} strokeWidth="1.2" />
        <path d="M3 9h8M3 14h8M13 9h8M13 14h8" stroke="var(--dim)" strokeWidth="1" />
        <rect x="4" y="5" width="3" height="3" fill={DN} opacity=".55" />
        <rect x="7" y="10" width="3.5" height="3" fill={UP} opacity=".55" />
        <rect x="14" y="15" width="4" height="3" fill={UP} opacity=".55" />
      </svg>
    )
  }
  if (id === 'tpo') {
    return (
      <svg {...p}>
        <rect x="3" y="4" width="4" height="3" fill="var(--cyan)" opacity=".75" />
        <rect x="3" y="8" width="8" height="3" fill="var(--cyan)" opacity=".75" />
        <rect x="3" y="12" width="13" height="3" fill="var(--purple)" opacity=".75" />
        <rect x="3" y="16" width="7" height="3" fill="var(--purple)" opacity=".75" />
      </svg>
    )
  }
  if (id === 'range') {
    // Equal-height boxes stepping up and down: every bar spans one range.
    return (
      <svg {...p}>
        <path d="M5 13v7M11 9v7M17 5v7" stroke={UP} strokeWidth="1.2" />
        <rect x="3" y="13" width="4" height="7" fill={UP} />
        <rect x="9" y="9" width="4" height="7" fill={UP} />
        <rect x="15" y="5" width="4" height="7" fill={DN} />
        <path d="M2 4.5h20" stroke="var(--dim)" strokeWidth="1" strokeDasharray="2 2" />
      </svg>
    )
  }
  if (id === 'renko') {
    // Equal bricks on a staircase, three up then a reversal — no wicks.
    return (
      <svg {...p}>
        <rect x="2.5" y="14" width="4" height="6" fill={UP} stroke={UP} strokeWidth="1" />
        <rect x="7.5" y="8" width="4" height="6" fill={UP} stroke={UP} strokeWidth="1" />
        <rect x="12.5" y="2" width="4" height="6" fill={UP} stroke={UP} strokeWidth="1" />
        <rect x="17.5" y="8" width="4" height="6" fill={DN} stroke={DN} strokeWidth="1" />
      </svg>
    )
  }
  if (id === 'linebreak') {
    // Wickless boxes: steps up, then a reversal box down.
    return (
      <svg {...p}>
        <rect x="2.5" y="14" width="4.5" height="6" fill={UP} />
        <rect x="7.5" y="9" width="4.5" height="5" fill={UP} />
        <rect x="12.5" y="4" width="4.5" height="5" fill={UP} />
        <rect x="17.5" y="4" width="4.5" height="10" fill={DN} />
      </svg>
    )
  }
  if (id === 'kagi') {
    // Thick yang line rising through the shoulder, thin yin falling back.
    return (
      <svg {...p} fill="none" strokeLinecap="square">
        <path d="M3 20V13h5v4h4" stroke={DN} strokeWidth="1.3" />
        <path d="M12 17V5h5" stroke={UP} strokeWidth="2.8" />
        <path d="M17 5v4h4v9" stroke={DN} strokeWidth="1.3" />
      </svg>
    )
  }
  if (id === 'pnf') {
    return (
      <svg {...p} fill="none" strokeWidth="1.5" strokeLinecap="round">
        <path d="M3 13l4 4M7 13l-4 4M3 8l4 4M7 8l-4 4M3 3l4 4M7 3l-4 4" stroke={UP} />
        <circle cx="12" cy="7" r="2" stroke={DN} />
        <circle cx="12" cy="12" r="2" stroke={DN} />
        <circle cx="12" cy="17" r="2" stroke={DN} />
        <path d="M17 13l4 4M21 13l-4 4M17 8l4 4M21 8l-4 4" stroke={UP} />
      </svg>
    )
  }
  if (id === 'tick') {
    // Uneven bar spacing: each bar is a fixed count of trades, not of time.
    return (
      <svg {...p}>
        <path d="M4 6v12M10 3v14M15 8v12M20 5v10" stroke="var(--dim)" strokeWidth="1" />
        <rect x="2.5" y="9" width="3" height="6" fill={UP} />
        <rect x="8.5" y="5" width="3" height="8" fill={UP} />
        <rect x="13.5" y="10" width="3" height="7" fill={DN} />
        <rect x="18.5" y="7" width="3" height="5" fill={UP} />
      </svg>
    )
  }
  if (id === 'sessionvp') {
    return (
      <svg {...p}>
        <rect x="3" y="5" width="5" height="2.6" fill="var(--cyan)" opacity=".6" />
        <rect x="3" y="9" width="10" height="2.6" fill="var(--amber)" opacity=".85" />
        <rect x="3" y="13" width="6" height="2.6" fill="var(--cyan)" opacity=".6" />
        <rect x="3" y="17" width="3" height="2.6" fill="var(--cyan)" opacity=".6" />
        <path d="M17 3v18M20.5 6v12" stroke={UP} strokeWidth="1.5" strokeLinecap="round" />
        <rect x="15.8" y="8" width="2.4" height="7" fill={UP} />
      </svg>
    )
  }
  // baseline
  const gid = 'bl' + size
  return (
    <svg {...p}>
      <defs>
        <linearGradient id={gid + 'u'} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={UP} stopOpacity="0.5" />
          <stop offset="100%" stopColor={UP} stopOpacity="0.03" />
        </linearGradient>
        <linearGradient id={gid + 'd'} x1="0" y1="1" x2="0" y2="0">
          <stop offset="0%" stopColor={DN} stopOpacity="0.5" />
          <stop offset="100%" stopColor={DN} stopOpacity="0.03" />
        </linearGradient>
      </defs>
      <path d="M3 12h7l3-6 3 4 5-3v5H3z" fill={`url(#${gid}u)`} />
      <path d="M3 12h7l3 6 3-4 5 3v-5H3z" fill={`url(#${gid}d)`} />
      <path d="M2.5 12h19" stroke="var(--dim)" strokeWidth="1" strokeDasharray="2 2" />
      <path
        d="M3 12h7l3-6 3 4 5-3"
        fill="none"
        stroke={UP}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/**
 * Range bar size / renko box size: automatic from ATR(14), or a manual size
 * for the coin on screen. The manual value is applied on Enter or when the
 * field loses focus, not per keystroke — every change rebuilds every bar.
 */
function RangeSettings({ id, label }: { id: ChartStyleId; label?: string }) {
  label = label ?? (id === 'renko' ? 'Box size' : 'Range size')
  const sym = String(state.symbol || '')
  const rs = getRangeSettings()
  const info = rangeSizeInfo()
  const saved = rs.size[sym]
  const [text, setText] = useState(saved ? String(saved) : '')
  const apply = () => {
    const n = Number(text.replace(',', '.'))
    if (text.trim() === '') setManualRange(sym, 0)
    else if (n > 0 && isFinite(n)) setManualRange(sym, n)
    else setText(saved ? String(saved) : '')
  }
  const auto = rs.mode === 'auto'
  return (
    <div className="range-set" onKeyDown={(e) => e.stopPropagation()}>
      <div className="range-set-head">
        <span>{label}</span>
        <b>{info.size > 0 ? pfmt(info.size) : '—'}</b>
      </div>
      <div className="range-set-modes" role="radiogroup" aria-label={label}>
        <button
          type="button"
          role="radio"
          aria-checked={auto}
          className={'range-mode' + (auto ? ' on' : '')}
          onClick={() => setRangeMode('auto')}
        >
          Auto · ATR 14
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={!auto}
          className={'range-mode' + (!auto ? ' on' : '')}
          onClick={() => setRangeMode('manual')}
        >
          Manual
        </button>
      </div>
      {!auto && (
        <form
          className="range-set-input"
          onSubmit={(e) => {
            e.preventDefault()
            apply()
          }}
        >
          <input
            type="text"
            inputMode="decimal"
            value={text}
            placeholder={
              info.auto > 0 ? pfmt(info.auto) : id === 'renko' ? 'box size' : 'price range'
            }
            aria-label={(id === 'renko' ? 'Manual box size for ' : 'Manual range for ') + sym}
            onChange={(e) => setText(e.target.value)}
            onBlur={apply}
          />
          <small>{sym} price units</small>
        </form>
      )}
      {info.manual && info.floor > 0 && info.size === info.floor && (
        <small className="range-set-note">
          Raised to {pfmt(info.floor)} to keep the bar count sane
        </small>
      )}
    </div>
  )
}

export function ChartStylePicker() {
  const [, force] = useState(0)
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => subscribeChartStyle(() => force((n) => n + 1)), [])
  // Kagi's ATR/percent switch decides whether the size block shows.
  useEffect(() => subscribeReversalSettings(() => force((n) => n + 1)), [])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false)
    }
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // Capture phase, so the engine's global Escape does not also fire.
      e.stopPropagation()
      setOpen(false)
    }
    document.addEventListener('keydown', onEsc, true)
    document.addEventListener('pointerdown', onDown, true)
    return () => {
      document.removeEventListener('pointerdown', onDown, true)
      document.removeEventListener('keydown', onEsc, true)
    }
  }, [open])

  const current = getChartStyle()
  const def = styleDef(current)

  return (
    <div className="style-picker" ref={wrapRef}>
      <button
        type="button"
        className={'chart-tool-btn style-btn' + (open ? ' open' : '')}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={'Chart style: ' + def.name}
        onClick={() => setOpen((o) => !o)}
      >
        <StyleIcon id={current} size={17} />
        <svg viewBox="0 0 24 24" width="9" height="9" className="style-caret" aria-hidden="true">
          <path
            d="m6 9 6 6 6-6"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <span className="style-tip">{def.name}</span>
      </button>

      {open && (
        <div className="style-menu" role="menu" aria-label="Chart style">
          {/* On top, so it is in view the moment range bars are picked. */}
          {isReversalStyle(def.id) && <ReversalSettings id={def.id} />}
          {def.rangeBars && rangeSizeLabel(def.id) && (
            <RangeSettings
              key={current + '|' + String(state.symbol || '')}
              id={current}
              label={rangeSizeLabel(def.id)!}
            />
          )}
          {CHART_STYLES.map((s) => (
            <button
              key={s.id}
              type="button"
              role="menuitemradio"
              aria-checked={s.id === current}
              className={'style-opt' + (s.id === current ? ' sel' : '')}
              onClick={() => {
                setChartStyle(s.id)
                // Range bars keep the menu up so their size is right there.
                if (!s.rangeBars) setOpen(false)
              }}
            >
              <span className="style-opt-ico">
                <StyleIcon id={s.id} size={18} />
              </span>
              <span className="style-opt-text">
                <b>
                  {s.name}
                  {s.estimate && (
                    <i
                      className="style-est"
                      title={
                        s.estNote ??
                        (s.rangeBars
                          ? 'Built from candles, walking each one open → low → high → close'
                          : 'Built from a model of where volume traded inside each bar')
                      }
                    >
                      est
                    </i>
                  )}
                </b>
                <small>{s.hint}</small>
              </span>
              {s.id === current && (
                <svg
                  viewBox="0 0 24 24"
                  width="13"
                  height="13"
                  className="style-tick"
                  aria-hidden="true"
                >
                  <path
                    d="m5 13 4 4 10-10"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
