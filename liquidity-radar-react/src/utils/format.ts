export const esc = (s: string): string =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  )

// toLocaleString with options builds a fresh Intl.NumberFormat on every call,
// and the chart formats every axis label and legend value through here on
// every paint. One formatter per digit count gives the same strings.
const numFormats = new Map<number, Intl.NumberFormat>()
export function fmt(n: number, d?: number): string {
  const digits = d == null ? 2 : d
  if (!isFinite(n)) return '—'
  let f = numFormats.get(digits)
  if (!f) {
    f = new Intl.NumberFormat('en-US', {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    })
    numFormats.set(digits, f)
  }
  return f.format(n)
}

/** The decimals pfmt shows for a price of this size. */
export function priceDecimals(p: number): number {
  // Decimals follow the magnitude, so a short is formatted like a long.
  const a = Math.abs(p)
  // Below a millionth, 8 decimals keep fewer than two digits (or none):
  // show about four significant digits instead.
  const tiny = a > 0 && a < 1e-6 ? Math.min(20, Math.ceil(-Math.log10(a)) + 3) : 0
  return a >= 100 ? 2 : a >= 1 ? 4 : a >= 0.01 ? 5 : a >= 0.0001 ? 6 : tiny || 8
}

/**
 * A lightweight-charts priceFormat for values the size of `p`. The axis places
 * its ticks by minMove — left at the 0.01 default, a coin trading at 0.00001
 * got an axis with almost no ticks or gridlines.
 */
export function priceFormatFor(p: number): { type: 'price'; precision: number; minMove: number } {
  const precision = Math.min(12, priceDecimals(p))
  return { type: 'price', precision, minMove: Number((10 ** -precision).toFixed(precision)) }
}

export function pfmt(p: number): string {
  if (!isFinite(p)) return '—'
  return fmt(p, priceDecimals(p))
}

export function cfmt(n: number): string {
  if (!isFinite(n)) return '—'
  const a = Math.abs(n)
  // Market-wide totals (crypto market cap) are trillions: "$2,882.24B" was too wide.
  if (a >= 1e12) return '$' + fmt(n / 1e12, 2) + 'T'
  if (a >= 1e9) return '$' + fmt(n / 1e9, 2) + 'B'
  if (a >= 1e6) return '$' + fmt(n / 1e6, 2) + 'M'
  if (a >= 1e3) return '$' + fmt(n / 1e3, 1) + 'K'
  return '$' + fmt(n, 0)
}

export function nfmt(n: number): string {
  if (!isFinite(n)) return '—'
  const a = Math.abs(n)
  if (a >= 1e9) return fmt(n / 1e9, 2) + 'B'
  if (a >= 1e6) return fmt(n / 1e6, 2) + 'M'
  if (a >= 1e3) return fmt(n / 1e3, 1) + 'K'
  return fmt(n, 2)
}

/** Dollar amounts for labels: 1.2B / 3.4M / 5.6K / 789 (no "$"). */
export const fmtUsd = (v: number): string =>
  v >= 1e9
    ? (v / 1e9).toFixed(2) + 'B'
    : v >= 1e6
      ? (v / 1e6).toFixed(2) + 'M'
      : v >= 1e3
        ? (v / 1e3).toFixed(1) + 'K'
        : v.toFixed(0)

/**
 * How a relative time reads. Each style is one panel's established wording,
 * kept exactly so the screens keep their text:
 * - full:    "5s ago", "4m ago", "2h 10m ago", "3d ago" (floors; never below 1s)
 * - rounded: "just now" (<60s), "4m ago", "2h ago" (<48h), "3d ago" (rounds)
 * - minutes: "just now" (<1m), "4m ago", "2h ago" (<24h), "3d ago" (rounds)
 * - short:   "5s ago", "4m ago", "2h ago" (rounds; no days)
 * - recent:  "just now" (<10s), then as `short`
 * - hours:   "just now" (<1m), "4m ago", "2h ago" (floors hours; no days)
 * - units:   "4 min", "2.5 h" (<48h), "3 d" — no "ago"; the caller adds it
 */
export type TimeAgoStyle = 'full' | 'rounded' | 'minutes' | 'short' | 'recent' | 'hours' | 'units'

export function timeAgo(ts: number, now: number = Date.now(), style: TimeAgoStyle = 'full'): string {
  switch (style) {
    case 'rounded': {
      const s = Math.max(0, Math.round((now - ts) / 1000))
      if (s < 60) return 'just now'
      const m = Math.round(s / 60)
      if (m < 60) return m + 'm ago'
      const h = Math.round(m / 60)
      return h < 48 ? h + 'h ago' : Math.round(h / 24) + 'd ago'
    }
    case 'minutes': {
      const m = Math.max(0, Math.round((now - ts) / 60_000))
      return m < 1 ? 'just now' : m < 60 ? m + 'm ago' : m < 1440 ? Math.round(m / 60) + 'h ago' : Math.round(m / 1440) + 'd ago'
    }
    case 'short':
    case 'recent': {
      const s = Math.max(0, Math.round((now - ts) / 1000))
      if (style === 'recent' && s < 10) return 'just now'
      return s < 60 ? s + 's ago' : s < 3600 ? Math.round(s / 60) + 'm ago' : Math.round(s / 3600) + 'h ago'
    }
    case 'hours': {
      const m = Math.max(0, Math.round((now - ts) / 60000))
      return m < 1 ? 'just now' : m < 60 ? m + 'm ago' : Math.floor(m / 60) + 'h ago'
    }
    case 'units': {
      const m = Math.max(0, Math.round((now - ts) / 60_000))
      return m < 60 ? m + ' min' : m < 48 * 60 ? (m / 60).toFixed(1) + ' h' : Math.round(m / 1440) + ' d'
    }
    default: {
      const s = Math.max(1, Math.floor((now - ts) / 1000))
      if (s < 60) return s + 's ago'
      const m = Math.floor(s / 60)
      if (m < 60) return m + 'm ago'
      const h = Math.floor(m / 60)
      if (h < 24) return h + 'h ' + (m % 60) + 'm ago'
      return Math.floor(h / 24) + 'd ago'
    }
  }
}

export type ChgClass = 'up' | 'down' | 'flat'
export type ChipClass = 'b-green' | 'b-gray' | 'b-red'

export function chgCls(p: number): ChgClass {
  return p > 0.005 ? 'up' : p < -0.005 ? 'down' : 'flat'
}

export function chgHtml(p: number): string {
  return '<span class="chg ' + chgCls(p) + '">' + (p > 0 ? '+' : '') + p.toFixed(2) + '%</span>'
}

export function sigOf(p: number): [string, ChipClass] {
  return p > 3
    ? ['STRONG BUY', 'b-green']
    : p > 0.8
      ? ['BUY', 'b-green']
      : p > -0.8
        ? ['NEUTRAL', 'b-gray']
        : p > -3
          ? ['SELL', 'b-red']
          : ['STRONG SELL', 'b-red']
}
