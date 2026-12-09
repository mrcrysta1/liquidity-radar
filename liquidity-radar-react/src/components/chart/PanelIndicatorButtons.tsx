// The indicators button in every multi-chart panel header.
//
// Panel headers carry an empty `[data-ind-slot]` placeholder: companionCharts
// builds them as HTML for the layouts around the main chart, MultiChartGrid
// renders them for the Charts workspace. This finds those placeholders
// whenever either grid changes and portals the regular IndicatorPicker into
// each, bound to that panel's own indicator store.
import { lazy, Suspense, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { isPanelSlot, panelIndicatorStore } from '../../features/charts/indicators/panelStore'
import { subscribeLayout } from '../../features/charts/companionCharts'
import { onMcChange } from '../../features/charts/multiCharts'

// Same chunk as the main chart's picker (Shell.tsx loads it lazily too): a
// panel's indicators button is clicked, never needed to paint the first screen.
const IndicatorPicker = lazy(() => import('./IndicatorPicker').then((m) => ({ default: m.IndicatorPicker })))

interface Mount {
  el: HTMLElement
  slot: string
  key: string
}

// A placeholder keeps its React key for as long as it is in the page, so a
// scan that finds it again leaves its picker (and an open menu) alone.
const ids = new WeakMap<HTMLElement, number>()
let nextId = 0

function scan(): Mount[] {
  const out: Mount[] = []
  document.querySelectorAll<HTMLElement>('[data-ind-slot]').forEach((el) => {
    const slot = el.dataset.indSlot || ''
    if (!isPanelSlot(slot)) return
    let id = ids.get(el)
    if (id === undefined) {
      id = nextId++
      ids.set(el, id)
    }
    out.push({ el, slot, key: slot + ':' + id })
  })
  return out
}

const same = (a: Mount[], b: Mount[]) =>
  a.length === b.length && a.every((m, i) => m.key === b[i].key)

export function PanelIndicatorButtons() {
  const [mounts, setMounts] = useState<Mount[]>([])
  useEffect(() => {
    const update = () => {
      const next = scan()
      setMounts((prev) => (same(prev, next) ? prev : next))
    }
    update()
    const offLayout = subscribeLayout(update)
    const offMc = onMcChange(update)
    return () => {
      offLayout()
      offMc()
    }
  }, [])
  return (
    <>
      {mounts.map((m) =>
        createPortal(
          <Suspense fallback={null}>
            <IndicatorPicker
              store={panelIndicatorStore(m.slot)}
              variant="panel"
              chartLabel={m.el.dataset.indLabel}
            />
          </Suspense>,
          m.el,
          m.key,
        ),
      )}
    </>
  )
}
