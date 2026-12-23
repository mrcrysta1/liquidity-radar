// Small glue for the Trader Tools panel: reading the charted symbol's live
// price, parsing typed numbers and saving a text file.
import { state } from '../../../services/store'

/** The charted symbol and its last ticker price, or null before the first tick. */
export function livePrice(): { symbol: string; price: number } | null {
  const t = state.tickers[state.symbol] as { last?: number } | undefined
  const p = Number(t?.last)
  return Number.isFinite(p) && p > 0 ? { symbol: state.symbol, price: p } : null
}

/** A typed field as a number; blank or junk is NaN so the math reports it. */
export const num = (s: string): number => (s.trim() === '' ? NaN : Number(s.replace(/,/g, '')))

/** A price as an input string, trimmed to a sensible number of significant digits. */
export const priceStr = (p: number): string => String(Number(p.toPrecision(8)))

export function downloadText(text: string, name: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
