// Small live readout next to the Delta toggle: the same CVD the pane shows
// (kline taker volume, forming bar from the tape, under the pane's reset), plus
// a divergence flag when the latest confirmed price swing is not confirmed by
// CVD (see detectDivergences in features/delta/cvd.ts).
import { useEffect, useState } from 'react'
import { getCvdSnapshot, onCvdSnapshot } from '../../features/charts/deltaPane'
import { RESET_LABEL } from '../../features/delta/deltaSettings'
import { getShowDelta, onOverlayTogglesChange } from '../../features/charts/overlayToggles'
import { nfmt } from '../../utils/format'

const RESET_TIP = {
  session: 'since the session start (UTC day on intraday charts)',
  visible: 'since the first bar on screen',
  loaded: 'since the first loaded bar',
} as const

export function CvdBadge() {
  const [snap, setSnap] = useState(getCvdSnapshot())
  const [show, setShow] = useState(getShowDelta())

  useEffect(() => onOverlayTogglesChange(() => setShow(getShowDelta())), [])

  useEffect(() => {
    // The pane publishes on every trade frame; one re-render a frame at most.
    let pending = false
    return onCvdSnapshot(() => {
      if (pending) return
      pending = true
      requestAnimationFrame(() => {
        pending = false
        setSnap(getCvdSnapshot())
      })
    })
  }, [])

  if (!show || !snap) return null
  const cvd = snap.cvd
  const color = cvd > 0 ? 'var(--green)' : cvd < 0 ? 'var(--red)' : 'var(--muted)'
  const reset = snap.settings.reset
  const tapeOnly = snap.klineBars < snap.bars
  const div = snap.divergence

  return (
    <span
      style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--text-xs)', marginLeft: 2 }}
      title={
        'CVD ' +
        RESET_TIP[reset] +
        ' (' +
        RESET_LABEL[reset] +
        '): taker buy minus taker sell volume in ' +
        (snap.unit || 'base units') +
        ', from Binance kline taker volume; the forming bar follows the live trade tape.' +
        (tapeOnly ? ' Some bars came from a feed without taker volume and only count trades seen live.' : '') +
        (snap.partialFrom != null ? ' Loaded history starts after the session began: counted from the first loaded bar.' : '')
      }
    >
      <span style={{ color, fontWeight: 700 }}>
        CVD {cvd >= 0 ? '+' : ''}
        {nfmt(cvd)}
      </span>
      {div && (
        <span
          style={{
            color: div === 'bullish' ? 'var(--green)' : 'var(--red)',
            border: '1px solid currentColor',
            borderRadius: 4,
            padding: '0 4px',
          }}
          title={
            div === 'bullish'
              ? 'Price made a lower swing low while CVD made a higher one: selling pressure may be exhausting.'
              : 'Price made a higher swing high while CVD made a lower one: buying pressure may be exhausting.'
          }
        >
          {div === 'bullish' ? '↗ div' : '↘ div'}
        </span>
      )}
    </span>
  )
}
