// Settings and live list for the large-order walls layer, shown under its
// switch in the chart's "Panes & overlays" menu: the size threshold for the
// charted coin (CoinGlass's default until changed), the spoof filter's
// minimum age, whether ended walls stay drawn, and every wall resting now —
// asks above, bids below — with its size, age and distance from mid.
import { useEffect, useState } from 'react'
import { getWalls, initBookSignals, onBookSignals } from '../../features/orderbook/bookSignals'
import { defaultWallThreshold, fmtAge, fmtWallUsd } from '../../features/orderbook/walls'
import type { Wall } from '../../features/orderbook/walls'
import {
  MIN_AGE_MAX,
  getWallSettings,
  onWallSettingsChange,
  setWallSettings,
  setWallThreshold,
} from '../../features/orderbook/wallSettings'
import { pfmt } from '../../utils/format'

const REFRESH_MS = 1000

/** Typed in thousands of USD ("350" = $350K), committed on blur / Enter. */
function ThresholdField({ base, market, value }: { base: string; market: 'spot' | 'perp'; value: number }) {
  const [draft, setDraft] = useState<string | null>(null)
  const def = defaultWallThreshold(base, market)
  const commit = (): void => {
    if (draft == null) return
    const n = Number(draft)
    if (draft.trim() === '' || !(n > 0)) setWallThreshold(base, market, null)
    else setWallThreshold(base, market, Math.round(n * 1000))
    setDraft(null)
  }
  return (
    <label title={`Smallest resting order shown for ${base} ${market}, in thousands of USD. CoinGlass default ${fmtWallUsd(def)}; empty restores it.`}>
      <span>
        Min size $K · {base} {market}
      </span>
      <input
        type="number"
        min={1}
        step={10}
        value={draft ?? String(Math.round(value / 1000))}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit()
        }}
      />
    </label>
  )
}

function Row({ w, mid, now }: { w: Wall; mid: number; now: number }) {
  const dist = mid > 0 ? ((w.price - mid) / mid) * 100 : 0
  return (
    <div className={'walls-row ' + w.side} role="listitem">
      <span className="walls-px">{pfmt(w.price)}</span>
      <b>{fmtWallUsd(w.curUsd)}</b>
      <span>{(w.preexisting ? '>' : '') + fmtAge(now - w.startT)}</span>
      <span>{(dist >= 0 ? '+' : '') + dist.toFixed(2)}%</span>
    </div>
  )
}

export function WallsPanel() {
  // The clock is state, ticked with the book, so the render stays pure.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    initBookSignals()
    let last = 0
    const offBook = onBookSignals(() => {
      const t = Date.now()
      if (t - last >= REFRESH_MS) {
        last = t
        setNow(t)
      }
    })
    const offSet = onWallSettingsChange(() => setNow(Date.now()))
    return () => {
      offBook()
      offSet()
    }
  }, [])
  const s = getWallSettings()
  const r = getWalls()
  const minAge = s.minAgeSec * 1000
  const open = r ? r.open.filter((w) => w.preexisting || now - w.startT >= minAge) : []
  const asks = open.filter((w) => w.side === 'ask')
  const bids = open.filter((w) => w.side === 'bid')
  const recent = r ? r.history.filter((w) => w.state === 'filled' || w.state === 'pulled').slice(-50) : []
  const filled = recent.filter((w) => w.state === 'filled').length
  return (
    <div className="walls-panel">
      <div className="ind-settings vp-settings walls-settings">
        {r && <ThresholdField key={r.base + r.market} base={r.base} market={r.market} value={r.threshold} />}
        <label title="Walls younger than this are hidden: most spoof orders are pulled within seconds.">
          <span>Min age s</span>
          <input
            type="number"
            min={0}
            max={MIN_AGE_MAX}
            step={5}
            value={s.minAgeSec}
            onChange={(e) => {
              const n = Number(e.target.value)
              if (e.target.value !== '' && n >= 0 && n <= MIN_AGE_MAX) setWallSettings({ minAgeSec: n })
            }}
          />
        </label>
        <label>
          <span>Ended walls</span>
          <select value={s.history ? 'on' : 'off'} onChange={(e) => setWallSettings({ history: e.target.value === 'on' })}>
            <option value="on">Show 30 min</option>
            <option value="off">Hide</option>
          </select>
        </label>
      </div>
      {!r ? (
        <div className="walls-empty">Waiting for the order book…</div>
      ) : (
        <div className="walls-list" role="list" aria-label="Resting large orders">
          {asks.map((w) => (
            <Row key={w.id} w={w} mid={r.mid} now={now} />
          ))}
          <div className="walls-mid">
            {pfmt(r.mid)} · {open.length ? open.length + ' walls ≥ ' + fmtWallUsd(r.threshold) : 'no walls ≥ ' + fmtWallUsd(r.threshold)}
          </div>
          {bids.map((w) => (
            <Row key={w.id} w={w} mid={r.mid} now={now} />
          ))}
          {recent.length > 0 && (
            <div className="walls-mid">
              Last 30 min: {filled} filled ✓ · {recent.length - filled} pulled ✗
            </div>
          )}
        </div>
      )}
    </div>
  )
}
