// The Pro Desk's sections. Each one lives in its own folder and is loaded
// only when its sub-tab is opened, so adding a section never grows the
// first screen.
import type { ComponentType } from 'react'

export type ProSection = {
  id: string
  label: string
  sub: string
  load: () => Promise<ComponentType>
}

export const PRO_SECTIONS: ProSection[] = [
  { id: 'briefing', label: 'Briefing', sub: 'One plain-language read of the market from every Pro Desk source, with the levels that matter', load: () => import('./briefing').then((m) => m.BriefingPanel) },
  { id: 'setups', label: 'Setups', sub: 'Squeeze and flush candidates from funding, open interest, RSI and liquidation levels, with clear rules and a track record', load: () => import('./setups').then((m) => m.SetupsPanel) },
  { id: 'derivatives', label: 'Derivatives', sub: 'Funding, open interest, long/short, basis and taker flow across exchanges', load: () => import('./derivatives').then((m) => m.DerivativesPanel) },
  { id: 'liqmap', label: 'Liquidation Map', sub: 'Estimated liquidation levels by leverage, plus live liquidations across exchanges', load: () => import('./liqmap').then((m) => m.LiqMapPanel) },
  { id: 'perps', label: 'Perp Screener', sub: 'Every perpetual in one table: price, open interest change, funding, long/short and volume', load: () => import('./perps').then((m) => m.PerpsPanel) },
  { id: 'options', label: 'Options', sub: 'Deribit options: max pain, open interest by strike, put/call, IV smile, DVOL', load: () => import('./options').then((m) => m.OptionsPanel) },
  { id: 'whales', label: 'Whale Tracker', sub: 'Top Hyperliquid wallets: open positions, entry, liquidation price, PnL', load: () => import('./whales').then((m) => m.WhalesPanel) },
  { id: 'heatmaps', label: 'Heatmaps', sub: 'RSI heatmap and divergence scanner across coins and timeframes', load: () => import('./heatmaps').then((m) => m.HeatmapsPanel) },
  { id: 'correlations', label: 'Correlations', sub: 'How coins move together, beta to BTC, and when volatility happens by hour and weekday', load: () => import('./correlations').then((m) => m.CorrelationsPanel) },
  { id: 'macro', label: 'Macro', sub: 'Stablecoin supply, Coinbase premium, treasuries and cycle indicators', load: () => import('./macro').then((m) => m.MacroPanel) },
  { id: 'tools', label: 'Trader Tools', sub: 'Position size, liquidation price and PnL calculators, plus your trade journal', load: () => import('./tools').then((m) => m.ToolsPanel) },
]
