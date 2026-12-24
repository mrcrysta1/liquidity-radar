// The Pro Desk's address: /pro/<section>?coin=ETH.
//
// Pure parsing and formatting (so the tests and ProDesk agree on one shape),
// plus the one piece of shared state the address carries: the coin. ProDesk
// writes the coin from the URL when it mounts; the sections with a coin picker
// (Derivatives, Liquidation Map, Briefing) read it through useRouteCoin and
// write their picks back, so the address bar — and a copied link — always
// names the coin on screen. The boot-time tab switch lives in ./proBoot so
// the entry chunk stays small.
import { useCallback, useState } from 'react'
import { normalizeCoin } from '../derivatives/symbols'

export { isProPath } from './proBoot'

export interface ProRoute {
  /** A known section id; absent for /pro alone or an unknown slug. */
  section?: string
  /** A plain ticker (ETH, not ETHUSDT); absent when `coin` is missing or empty. */
  coin?: string
}

// /pro, /pro/, /pro/derivatives, /pro/derivatives/anything.
const PRO_PATH = /^\/pro(?:\/([^/]*).*)?$/i

/**
 * The section and coin a Pro URL asks for, or null when the path is not a
 * Pro address. An unknown section is left out so the desk opens where it was.
 */
export function parseProUrl(pathname: string, search: string, knownIds: readonly string[]): ProRoute | null {
  const m = PRO_PATH.exec(pathname)
  if (!m) return null
  const out: ProRoute = {}
  let slug = (m[1] || '').trim().toLowerCase()
  try {
    slug = decodeURIComponent(slug)
  } catch {
    /* a malformed escape: taken as written */
  }
  if (slug && knownIds.includes(slug)) out.section = slug
  let q: URLSearchParams
  try {
    q = new URLSearchParams(search)
  } catch {
    return out
  }
  // The same cleanup the pickers apply (1000PEPE → PEPE, ethusdt → ETH).
  const coin = normalizeCoin(q.get('coin') || '').slice(0, 16)
  if (coin) out.coin = coin
  return out
}

/** The shareable address of a section: /pro/derivatives?coin=ETH. */
export function proUrlFor(section: string, coin?: string | null): string {
  const url = '/pro/' + encodeURIComponent(section)
  return coin ? url + '?coin=' + encodeURIComponent(coin) : url
}

// ---- The coin the address carries ----------------------------------------

let routeCoin: string | null = null
const coinListeners: Array<() => void> = []

/** The coin the Pro address names, or null when none was given or picked yet. */
export function getRouteCoin(): string | null {
  return routeCoin
}

/** From the URL on mount, or a picker: the coin every coin section opens on. */
export function setRouteCoin(coin: string | null): void {
  const c = coin ? normalizeCoin(coin) : null
  if (c === routeCoin) return
  routeCoin = c || null
  coinListeners.slice().forEach((fn) => fn())
}

/** Called whenever the route coin changes (ProDesk keeps the address current). */
export function onRouteCoin(fn: () => void): () => void {
  coinListeners.push(fn)
  return () => {
    const i = coinListeners.indexOf(fn)
    if (i !== -1) coinListeners.splice(i, 1)
  }
}

/**
 * A section's coin picker state: opens on the route coin (falling back to
 * `fallback`) and publishes every pick, so the address and the other coin
 * sections follow. A drop-in for `useState(fallback)`.
 */
export function useRouteCoin(fallback: string): [string, (coin: string) => void] {
  const [coin, setCoin] = useState(() => getRouteCoin() ?? fallback)
  const pick = useCallback((c: string) => {
    setCoin(c)
    setRouteCoin(c)
  }, [])
  return [coin, pick]
}
