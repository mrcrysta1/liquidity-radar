// The camera button's menu (ScreenshotButton loads it when opened): save the
// chart as a PNG, copy it as an image, copy a link to this chart, and the
// watermark switch for the exported image.
import { useEffect, useRef, useState } from 'react'
import { takeChartSnapshot } from '../../features/charts/snapshot'
import { copyChartLink, copyChartSnapshot } from '../../features/charts/snapshotShare'
import { chartSettings, setChartSetting, subscribeChartSettings } from '../../features/charts/chartSettings'
import { useFitMenu } from './useFitMenu'

export function ShotMenu({ close }: { close: () => void }) {
  const [, force] = useState(0)
  const menuRef = useRef<HTMLDivElement>(null)
  useFitMenu(menuRef, true)
  useEffect(() => subscribeChartSettings(() => force((n) => n + 1)), [])
  const wm = chartSettings().shotWatermark
  const run = (fn: () => unknown) => {
    close()
    void fn()
  }
  return (
    <div className="rail-menu shot-menu" role="menu" aria-label="Snapshot and share" ref={menuRef}>
      <div className="rail-menu-head">
        <span>Snapshot</span>
      </div>
      <button type="button" role="menuitem" className="pane-opt" onClick={() => run(takeChartSnapshot)}>
        <span className="pane-glyph" aria-hidden="true">
          ⤓
        </span>
        <span className="pane-text">
          <b>Save image</b>
          <small>
            PNG of the chart with its overlays <kbd>Alt+S</kbd>
          </small>
        </span>
      </button>
      <button type="button" role="menuitem" className="pane-opt" onClick={() => run(copyChartSnapshot)}>
        <span className="pane-glyph" aria-hidden="true">
          ⧉
        </span>
        <span className="pane-text">
          <b>Copy image</b>
          <small>To the clipboard, ready to paste</small>
        </span>
      </button>
      <button type="button" role="menuitem" className="pane-opt" onClick={() => run(copyChartLink)}>
        <span className="pane-glyph" aria-hidden="true">
          🔗
        </span>
        <span className="pane-text">
          <b>Copy link to this chart</b>
          <small>Coin, interval and chart style</small>
        </span>
      </button>
      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={wm}
        className={'pane-opt' + (wm ? ' sel' : '')}
        onClick={() => setChartSetting('shotWatermark', !wm)}
      >
        <span className="pane-glyph" aria-hidden="true">
          ™
        </span>
        <span className="pane-text">
          <b>Watermark</b>
          <small>“Liquidity Radar · symbol · interval · time” on the image</small>
        </span>
        <span className={'draw-switch' + (wm ? ' on' : '')} aria-hidden="true">
          <i />
        </span>
      </button>
    </div>
  )
}
