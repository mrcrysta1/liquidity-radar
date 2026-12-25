// "Details" on the outage banner: Settings → the Service status card.
import { switchTab } from '../actions/userActions'

/** Open Settings and scroll to the Service status card once its lazy chunk is in. */
export function openServiceStatus(): void {
  switchTab('settings')
  const scroll = () => document.getElementById('serviceStatus')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  setTimeout(scroll, 350)
  setTimeout(scroll, 1200)
}
