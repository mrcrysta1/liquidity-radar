// Names, groups and the on/off setting of the signal strategies, kept apart
// from their maths so the Signals UI (filter chips, settings) can list them
// without loading the indicator library the strategies run on.
import { storageGet, storageSet } from '../../../services/storage.ts'
import type { StrategyMeta } from './types.ts'

/** Strategy #0: the scanner's weighted composite (scoring.ts), shown as a strategy so it can be filtered on like one. */
export const COMPOSITE_ID = 'composite'

export const STRATEGY_META: StrategyMeta[] = [
  { id: COMPOSITE_ID, name: 'Composite', group: 'blend', tfs: ['1h', '4h', '1d'], needs: ['klines'] },
  { id: 'ema_ribbon', name: 'EMA ribbon pullback', group: 'trend', tfs: ['1h', '4h', '1d'], needs: ['klines'] },
  { id: 'donchian', name: 'Donchian breakout', group: 'breakout', tfs: ['1h', '4h', '1d'], needs: ['klines'] },
  { id: 'supertrend_adx', name: 'Supertrend + ADX', group: 'trend', tfs: ['1h', '4h', '1d'], needs: ['klines'] },
  { id: 'bb_squeeze', name: 'Squeeze breakout', group: 'breakout', tfs: ['1h', '4h', '1d'], needs: ['klines'] },
  { id: 'vwap', name: 'VWAP reclaim', group: 'momentum', tfs: ['1h', '4h'], needs: ['klines'] },
  { id: 'oi_funding', name: 'OI + funding', group: 'flow', tfs: ['1h', '4h'], needs: ['klines', 'oi', 'funding'] },
  { id: 'liq_sweep', name: 'Liquidation sweep', group: 'reversal', tfs: ['1h', '4h'], needs: ['klines', 'liqs'] },
  { id: 'cvd_div', name: 'CVD divergence', group: 'flow', tfs: ['1h', '4h'], needs: ['klines', 'cvd'] },
  { id: 'ichimoku', name: 'Ichimoku TK cross', group: 'trend', tfs: ['1h', '4h', '1d'], needs: ['klines'] },
  { id: 'macd_hist', name: 'MACD histogram turn', group: 'momentum', tfs: ['1h', '4h', '1d'], needs: ['klines'] },
  { id: 'rsi_div', name: 'RSI divergence', group: 'reversal', tfs: ['1h', '4h', '1d'], needs: ['klines'] },
  { id: 'smc_ob', name: 'Order block + FVG', group: 'reversal', tfs: ['1h', '4h', '1d'], needs: ['klines'] },
]

export const strategyName = (id: string): string => STRATEGY_META.find((m) => m.id === id)?.name ?? id

// ---- enabled set (localStorage, default all) --------------------------------

const KEY = 'lr-sigStrategies-v1'

/** Strategy ids the owner has switched off. Stored as the off-list so a new strategy is on by default. */
function offList(): string[] {
  const d = storageGet<unknown>(KEY, null)
  return Array.isArray(d) ? d.filter((x): x is string => typeof x === 'string') : []
}

export function isStrategyEnabled(id: string): boolean {
  return !offList().includes(id)
}

export function enabledStrategyIds(): string[] {
  const off = offList()
  return STRATEGY_META.map((m) => m.id).filter((id) => !off.includes(id))
}

export function setStrategyEnabled(id: string, on: boolean): void {
  const off = offList().filter((x) => x !== id)
  if (!on) off.push(id)
  storageSet(KEY, off)
}
