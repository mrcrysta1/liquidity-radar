// /pro and /pro/<section> open the Pro Desk tab. This is the only part of the
// Pro address that the entry chunk carries: the path test and the tab switch
// once the engine is up (App.tsx, next to the chart route). The desk itself
// reads the section and coin off `location` when it mounts (./proRoute), so
// the parsing never touches the first load.
import { switchTab } from '../../actions/userActions'

// /pro, /pro/, /pro/derivatives — never /profile or /pro-x.
const PRO_PATH = /^\/pro(?:\/|$)/i

/** True for a path the Pro Desk owns. */
export function isProPath(pathname: string): boolean {
  return PRO_PATH.test(pathname)
}

/** After the engine boots: a Pro address in the location brings up the desk. */
export function afterEngineBootPro(): void {
  if (typeof location === 'undefined') return
  if (isProPath(location.pathname)) switchTab('pro')
}
