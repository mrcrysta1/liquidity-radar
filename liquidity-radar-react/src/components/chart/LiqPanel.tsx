// Under the Liquidations switch in the chart's "Panes & overlays" menu: since
// when the layer has data, long / short totals for the charted coin, and the
// size tiers (each one toggles).
import { useEffect, useState } from 'react'
import { getLiqs, liqSince, onLiqFeed, startLiqFeed } from '../../features/liquidations/liqFeed'
import { liqTierLabels, liqTierThresholds, liqTotals } from '../../features/liquidations/liqMath'
import { getLiqTiers, onLiqSettingsChange, toggleLiqTier } from '../../features/liquidations/liqSettings'
import { chartLiqSymbol } from '../../features/charts/liqOverlay'
import { fmtUsdShort } from '../../features/whales/whaleDisplay'
import { state } from '../../services/store'

const REFRESH_MS = 1000

export function LiqPanel() {
  const [, setTick] = useState(0)
  useEffect(() => {
    startLiqFeed()
    let last = 0
    const offFeed = onLiqFeed(() => {
      const t = Date.now()
      if (t - last >= REFRESH_MS) {
        last = t
        setTick((n) => n + 1)
      }
    })
    const offSet = onLiqSettingsChange(() => setTick((n) => n + 1))
    return () => {
      offFeed()
      offSet()
    }
  }, [])

  const perp = chartLiqSymbol()
  const tiers = getLiqTiers()
  const labels = liqTierLabels(liqTierThresholds(state.symbol))
  const since = liqSince()
  const tot = perp ? liqTotals(getLiqs(perp.sym)) : null
  const hhmm = since ? new Date(since).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''

  return (
    <div className="walls-panel liq-panel">
      {!perp ? (
        <div className="walls-empty">No Binance USDⓈ-M perpetual for this market</div>
      ) : (
        <div className="liq-sum" data-testid="liq-sum">
          <span>{since ? 'Since ' + hhmm : 'Waiting for the stream…'}</span>
          <b className="dn">Longs {fmtUsdShort(tot?.long ?? 0)}</b>
          <b className="up">Shorts {fmtUsdShort(tot?.short ?? 0)}</b>
        </div>
      )}
      <div className="liq-tiers" role="group" aria-label="Liquidation sizes shown">
        {labels.map((l, i) => (
          <button
            key={i}
            type="button"
            className={'liq-tier' + (tiers[i] ? ' on' : '')}
            aria-pressed={tiers[i]}
            onClick={() => toggleLiqTier(i)}
          >
            {l}
          </button>
        ))}
      </div>
      <small className="vp-note">
        Red ◆ longs liquidated (forced sell), green ◆ shorts liquidated (forced buy), sized by USD. Binance pushes at
        most one liquidation per symbol per second and keeps no public history, so totals are a lower bound since the
        stream opened.
      </small>
    </div>
  )
}
