import { afterEach, describe, expect, it, vi } from 'vitest'
import { closePaneMenu, openPaneMenu, paneMenuOpen } from './paneMenu'
import { paneMenuEntries } from './indicators/paneMath'

function setup(onPick = vi.fn()) {
  const wrap = document.createElement('div')
  wrap.id = 'chartWrap'
  document.body.appendChild(wrap)
  const opener = document.createElement('button')
  wrap.appendChild(opener)
  opener.focus()
  const el = openPaneMenu({
    container: wrap,
    at: { x: 10, y: 10 },
    entries: paneMenuEntries({ at: 1, panes: 2, host: true, auto: true, mode: 1 }),
    label: 'Pane menu',
    onPick,
    returnFocus: opener,
  })
  return { wrap, opener, el, onPick }
}
const key = (el: Element, k: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }))

afterEach(() => {
  closePaneMenu(false)
  document.body.innerHTML = ''
})

describe('pane menu', () => {
  it('opens inside the chart as a menu with headings, checks and the first enabled item focused', () => {
    const { wrap, el } = setup()
    expect(el.parentElement).toBe(wrap)
    expect(el.getAttribute('role')).toBe('menu')
    expect([...el.querySelectorAll('.pane-menu-lbl')].map((x) => x.textContent)).toEqual(['Move to', 'Scale'])
    const log = el.querySelector('[data-id="scale-log"]')!
    expect(log.getAttribute('role')).toBe('menuitemcheckbox')
    expect(log.getAttribute('aria-checked')).toBe('true')
    // "Pane above" is disabled on the top pane: focus starts on "Pane below".
    expect((el.querySelector('[data-id="move-up"]') as HTMLButtonElement).disabled).toBe(true)
    expect((document.activeElement as HTMLElement).dataset.id).toBe('move-down')
  })

  it('walks the enabled items with the arrow keys, Home and End', () => {
    const { el } = setup()
    key(el, 'ArrowDown')
    expect((document.activeElement as HTMLElement).dataset.id).toBe('new-below')
    key(el, 'End')
    expect((document.activeElement as HTMLElement).dataset.id).toBe('remove')
    key(el, 'ArrowDown')
    expect((document.activeElement as HTMLElement).dataset.id).toBe('move-down')
    key(el, 'ArrowUp')
    expect((document.activeElement as HTMLElement).dataset.id).toBe('remove')
    key(el, 'Home')
    expect((document.activeElement as HTMLElement).dataset.id).toBe('move-down')
  })

  it('picks an item, closes, and gives the focus back', () => {
    const { el, opener, onPick } = setup()
    ;(el.querySelector('[data-id="maximize"]') as HTMLButtonElement).click()
    expect(onPick).toHaveBeenCalledWith('maximize')
    expect(paneMenuOpen()).toBe(false)
    expect(document.activeElement).toBe(opener)
  })

  it('Escape closes and returns the focus; a disabled item does nothing', () => {
    const { el, opener, onPick } = setup()
    ;(el.querySelector('[data-id="move-up"]') as HTMLButtonElement).click()
    expect(onPick).not.toHaveBeenCalled()
    key(el, 'Escape')
    expect(paneMenuOpen()).toBe(false)
    expect(document.activeElement).toBe(opener)
  })

  it('a press outside closes it', () => {
    setup()
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    expect(paneMenuOpen()).toBe(false)
  })
})
