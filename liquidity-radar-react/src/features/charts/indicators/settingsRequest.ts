// The chart legend's gear asks the main toolbar's indicator picker to open on
// one indicator's settings. The legend is plain HTML built by chartRender, the
// picker a React component; this tiny bus joins the two without either one
// importing the other.

type Listener = (uid: string) => void
const listeners = new Set<Listener>()

/** Open the main chart's indicator settings on `uid`. */
export function openIndicatorSettings(uid: string): void {
  listeners.forEach((fn) => fn(uid))
}

/** Called with the uid each time the legend asks; returns an unsubscribe. */
export function onIndicatorSettingsRequest(fn: Listener): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
