import { useEffect } from 'react'
import { Shell } from './components/Shell'
import { ErrorBoundary } from './components/ErrorBoundary'
import { afterEngineBoot } from './features/charts/popout'
import { afterEngineBoot as afterEngineBootRoute } from './features/charts/chartRoute'
import { afterEngineBootPro } from './features/pro/shared/proBoot'

// Root component. The app shell began as a port of the original single-file app
// (see src/components/Shell.tsx). The engine (src/engine) expects the full DOM
// at evaluation time (it wires listeners at the top level, exactly like the
// vanilla script at the end of <body>), so it is imported dynamically AFTER
// React has mounted the shell — preserving the original boot order.
export default function App() {
  useEffect(() => {
    import('./engine/app').then(({ initApp }) => {
      initApp()
      afterEngineBoot()
      afterEngineBootRoute()
      afterEngineBootPro()
    })
  }, [])

  return (
    <ErrorBoundary name="Liquidity Radar">
      <Shell />
    </ErrorBoundary>
  )
}
