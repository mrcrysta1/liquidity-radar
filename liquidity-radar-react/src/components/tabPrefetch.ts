// Intent-driven prefetch for a heavy, rarely-opened tab.
//
// WhenTab registers the tab's chunk loader here (its `prefetch` prop) instead
// of fetching it on idle for everyone; the navigation calls `prefetchTab` when
// the user hovers or focuses that tab's item, so the code is usually there by
// the time they click.
const loaders = new Map<string, () => Promise<unknown>>()

export function registerTabPrefetch(tab: string, load: () => Promise<unknown>): () => void {
  loaders.set(tab, load)
  return () => {
    if (loaders.get(tab) === load) loaders.delete(tab)
  }
}

/** Fetch a registered tab's chunk now. A no-op for tabs that did not ask. */
export function prefetchTab(tab: string): void {
  const load = loaders.get(tab)
  if (!load) return
  loaders.delete(tab)
  void load().catch(() => {})
}
