// BriefingPanel: renders something inside a card and never throws, whatever
// the network does (fetch is the offline stub here). Kept to that invariant
// on purpose: the section's content is being built separately.
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { BriefingPanel } from './index'

describe('BriefingPanel', () => {
  it('renders without throwing while offline', async () => {
    const { container } = render(<BriefingPanel />)
    expect(container.firstElementChild).not.toBeNull()
    await new Promise((r) => setTimeout(r, 20))
    expect(container.querySelector('[role="alert"]')).toBeNull()
    expect(container.textContent).not.toBe('')
  })
})
