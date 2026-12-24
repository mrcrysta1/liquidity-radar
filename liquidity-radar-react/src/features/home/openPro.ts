// Opens the Pro Desk tab on one section — used by the dashboard's Pro
// snapshot rows. ProDesk.tsx reads the saved section when it mounts; once it
// is mounted (WhenTab keeps it alive) it listens for PRO_SECTION_EVENT instead.
import { switchTab } from '../actions/userActions'

export const PRO_SECTION_KEY = 'lr.proDesk.section'
export const PRO_SECTION_EVENT = 'lr:pro-section'

export function openProSection(id: string): void {
  try {
    localStorage.setItem(PRO_SECTION_KEY, id)
  } catch {
    /* storage blocked: the event below still covers a mounted desk */
  }
  window.dispatchEvent(new CustomEvent(PRO_SECTION_EVENT, { detail: id }))
  switchTab('pro')
}
