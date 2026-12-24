// The settings under the Volume profile and Session breaks rows of the Panes
// menu. Lazily loaded by OverlayTogglePicker: they show only while a row is
// on and open, and the entry chunk is at its size budget.
import { useState } from 'react'
import {
  getSessionBreaks,
  getVolumeProfileSettings,
  setSessionBreaks,
  setVolumeProfileSettings,
} from '../../features/charts/overlayToggles'
import {
  VP_PERIOD_BARS_MAX,
  VP_PERIOD_BARS_MIN,
  VP_ROWS_MAX,
  VP_ROWS_MIN,
  VP_VA_MAX,
  VP_VA_MIN,
  isSessionBreakKind,
  isSessionBreakZone,
  isVpAnchorBy,
  isVpDisplay,
  isVpMode,
  isVpPeriod,
} from '../../features/charts/volumeProfile'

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

export function VolumeProfileSettings() {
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
          <option value="periodic">Periodic (per period)</option>
          <option value="auto">Auto-anchored</option>
        </select>
      </label>
      {s.mode === 'periodic' && (
        <label>
          <span>Period</span>
          <select
            value={s.period}
            onChange={(e) => {
              if (isVpPeriod(e.target.value)) setVolumeProfileSettings({ period: e.target.value })
            }}
          >
            <option value="day">Session / day (UTC)</option>
            <option value="week">Week</option>
            <option value="month">Month</option>
            <option value="bars">Every N bars</option>
          </select>
        </label>
      )}
      {s.mode === 'periodic' && s.period === 'bars' && (
        <NumField
          label="Bars"
          value={s.periodBars}
          min={VP_PERIOD_BARS_MIN}
          max={VP_PERIOD_BARS_MAX}
          onCommit={(periodBars) => setVolumeProfileSettings({ periodBars })}
        />
      )}
      {s.mode === 'auto' && (
        <label>
          <span>Anchor at</span>
          <select
            value={s.anchorBy}
            onChange={(e) => {
              if (isVpAnchorBy(e.target.value)) setVolumeProfileSettings({ anchorBy: e.target.value })
            }}
          >
            <option value="high">Highest high on screen</option>
            <option value="low">Lowest low on screen</option>
            <option value="volume">Biggest volume bar on screen</option>
          </select>
        </label>
      )}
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
      {s.mode === 'periodic' ? (
        <label>
          <span>Developing POC / VA</span>
          <input
            type="checkbox"
            checked={s.devLevels}
            onChange={(e) => setVolumeProfileSettings({ devLevels: e.target.checked })}
          />
        </label>
      ) : (
        <label>
          <span>Developing POC</span>
          <input
            type="checkbox"
            checked={s.dpoc}
            onChange={(e) => setVolumeProfileSettings({ dpoc: e.target.checked })}
          />
        </label>
      )}
      <small className="vp-note">
        Each bar&apos;s volume is spread evenly over its high–low (klines carry no per-price volume), so rows
        are an approximation. Buy / sell is Binance taker-buy volume. Naked POCs: earlier UTC days&apos; POCs
        not traded through since.
        {s.mode === 'periodic' && ' Periodic: one profile per period from the bars already loaded, cached per period.'}
        {s.mode === 'auto' && ' Auto-anchored: the anchor follows the bars on screen as you scroll.'}
      </small>
    </div>
  )
}

export function SessionBreakSettings() {
  const s = getSessionBreaks()
  return (
    <div className="ind-settings vp-settings">
      <label>
        <span>Every</span>
        <select
          value={s.kind}
          onChange={(e) => {
            if (isSessionBreakKind(e.target.value)) setSessionBreaks({ kind: e.target.value })
          }}
        >
          <option value="day">Day</option>
          <option value="week">Week (Monday)</option>
          <option value="month">Month</option>
        </select>
      </label>
      <label>
        <span>Midnight</span>
        <select
          value={s.zone}
          onChange={(e) => {
            if (isSessionBreakZone(e.target.value)) setSessionBreaks({ zone: e.target.value })
          }}
        >
          <option value="utc">Exchange (UTC 00:00)</option>
          <option value="local">Local time</option>
          <option value="chart">Chart timezone</option>
        </select>
      </label>
      <small className="vp-note">
        Crypto trades around the clock; its session rolls over at UTC 00:00. Hidden on daily and longer
        intervals.
      </small>
    </div>
  )
}
