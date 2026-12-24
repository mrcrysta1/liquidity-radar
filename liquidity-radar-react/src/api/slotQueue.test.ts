// The Binance slot queue's third tier: 'low' (background scans) waits behind
// both 'high' and 'normal', FIFO within itself. The rest of the queue is
// covered by scripts/test-engines.mjs.
import { describe, expect, it } from 'vitest'
import { createSlotQueue } from './slotQueue'

function fakeTimers() {
  let clock = 1000
  const timers: Array<{ at: number; fn: () => void }> = []
  const now = () => clock
  const setTimer = (fn: () => void, ms: number) => timers.push({ at: clock + ms, fn })
  const flush = () => new Promise<void>((r) => setTimeout(r, 0))
  async function advance(ms: number) {
    const end = clock + ms
    for (;;) {
      timers.sort((a, b) => a.at - b.at)
      const t = timers[0]
      if (!t || t.at > end) break
      timers.shift()
      clock = t.at
      t.fn()
      await flush()
    }
    clock = end
    await flush()
  }
  return { now, setTimer, advance, flush }
}

describe('slot queue low priority', () => {
  it("'low' goes after every queued 'normal' and 'high', in order", async () => {
    const t = fakeTimers()
    const q = createSlotQueue(50, t.now, t.setTimer)
    const log: string[] = []
    const track = (name: string, priority?: 'high' | 'normal' | 'low') =>
      q.acquire({ priority }).then(() => log.push(name))
    // First acquire takes the free slot at once.
    track('first')
    await t.flush()
    track('scan1', 'low')
    track('scan2', 'low')
    track('bg', 'normal')
    track('chart', 'high')
    expect(q.pending()).toBe(4)
    await t.advance(1000)
    expect(log).toEqual(['first', 'chart', 'bg', 'scan1', 'scan2'])
    expect(q.pending()).toBe(0)
  })

  it("a 'normal' request arriving while 'low' ones wait still goes first", async () => {
    const t = fakeTimers()
    const q = createSlotQueue(50, t.now, t.setTimer)
    const log: string[] = []
    q.acquire().then(() => log.push('first'))
    await t.flush()
    q.acquire({ priority: 'low' }).then(() => log.push('scan1'))
    q.acquire({ priority: 'low' }).then(() => log.push('scan2'))
    await t.advance(60) // scan1 gets the next slot
    q.acquire().then(() => log.push('bg'))
    await t.advance(200)
    expect(log).toEqual(['first', 'scan1', 'bg', 'scan2'])
  })
})
