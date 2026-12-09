// useDismiss: a press outside closes, a press inside does not, Escape closes
// and is swallowed before the engine's global Escape handler sees it.
import { fireEvent, render, screen } from '@testing-library/react'
import { useRef, useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { useDismiss } from './useDismiss'
import type { DismissOptions } from './useDismiss'

function Menu(props: {
  onClose?: () => void
  escape?: DismissOptions['escape']
  onOutside?: DismissOptions['onOutside']
  keyTarget?: DismissOptions['keyTarget']
}) {
  const [open, setOpen] = useState(true)
  const btn = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const close = () => {
    setOpen(false)
    props.onClose?.()
  }
  useDismiss(open, close, {
    inside: [btn, pop],
    escape: props.escape,
    onOutside: props.onOutside,
    keyTarget: props.keyTarget,
  })
  return (
    <div>
      <button ref={btn} onClick={() => setOpen((o) => !o)}>
        trigger
      </button>
      {open && (
        <div ref={pop} data-testid="pop">
          <input aria-label="inside" />
        </div>
      )}
      <span data-testid="outside">elsewhere</span>
    </div>
  )
}

const pointerDown = (el: Element) => fireEvent.pointerDown(el, { bubbles: true })

describe('useDismiss', () => {
  it('closes on a pointer press outside the trigger and the menu', () => {
    const onClose = vi.fn()
    render(<Menu onClose={onClose} />)
    expect(screen.getByTestId('pop')).toBeInTheDocument()
    pointerDown(screen.getByTestId('outside'))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('pop')).not.toBeInTheDocument()
  })

  it('ignores presses inside the menu or on the trigger', () => {
    const onClose = vi.fn()
    render(<Menu onClose={onClose} />)
    pointerDown(screen.getByLabelText('inside'))
    pointerDown(screen.getByText('trigger'))
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByTestId('pop')).toBeInTheDocument()
  })

  it('closes on Escape and stops the key reaching bubbling listeners', () => {
    const onClose = vi.fn()
    const outer = vi.fn()
    document.addEventListener('keydown', outer)
    render(<Menu onClose={onClose} />)
    fireEvent.keyDown(screen.getByLabelText('inside'), { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(outer).not.toHaveBeenCalled()
    document.removeEventListener('keydown', outer)
  })

  it('other keys are not dismissals', () => {
    const onClose = vi.fn()
    render(<Menu onClose={onClose} />)
    fireEvent.keyDown(document.body, { key: 'Enter' })
    fireEvent.keyDown(document.body, { key: 'a' })
    expect(onClose).not.toHaveBeenCalled()
  })

  it('escape: false leaves Escape alone', () => {
    const onClose = vi.fn()
    render(<Menu onClose={onClose} escape={false} />)
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByTestId('pop')).toBeInTheDocument()
  })

  it('a custom escape handler replaces the default entirely', () => {
    const onClose = vi.fn()
    const custom = vi.fn()
    render(<Menu onClose={onClose} escape={custom} />)
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(custom).toHaveBeenCalledTimes(1)
    expect(custom.mock.calls[0][0]).toMatchObject({ key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()
  })

  it('onOutside runs instead of close for an outside press', () => {
    const onClose = vi.fn()
    const onOutside = vi.fn()
    render(<Menu onClose={onClose} onOutside={onOutside} />)
    pointerDown(screen.getByTestId('outside'))
    expect(onOutside).toHaveBeenCalledTimes(1)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('keyTarget: window listens on window', () => {
    const onClose = vi.fn()
    render(<Menu onClose={onClose} keyTarget="window" />)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('removes its listeners once closed', () => {
    const onClose = vi.fn()
    render(<Menu onClose={onClose} />)
    pointerDown(screen.getByTestId('outside'))
    pointerDown(screen.getByTestId('outside'))
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
