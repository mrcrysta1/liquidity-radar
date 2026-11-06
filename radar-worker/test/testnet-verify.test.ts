// The testnet verification harness (src/bot/verify.ts) against a simulated
// exchange: the read-only guard, the approval gate, and every phase end to end.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BinanceError, Futures, TESTNET } from '../src/bot/futures.ts'
import type { AlgoOrder, Fill, Position, SymbolRules } from '../src/bot/futures.ts'
import { APPROVAL_PHRASE, SYMBOL, authorize, equityChecks, guarded, runVerify } from '../src/bot/verify.ts'
import type { VerifyExchange, VerifyStore } from '../src/bot/verify.ts'

/** BTCUSDT at a fixed mark; one-way, isolated; stops as closePosition algo orders. */
class FakeEx implements VerifyExchange {
  base = TESTNET
  isTestnet = true
  usedWeight = 0
  mark = 100_000
  amt = 0
  entry = 0
  wallet = 5_000
  algo: AlgoOrder[] = []
  fillsLog: Fill[] = []
  /** Accept a second closePosition stop on the same side (unknown on Binance: both cases run). */
  allowDup = true
  calls: string[] = []
  private id = 1
  private w(n = 5) {
    this.usedWeight += n
  }
  async syncTime() {
    this.w(1)
  }
  async request(method: string, path: string) {
    this.w()
    this.calls.push(method + ' ' + path)
    if (method !== 'GET') throw new Error('fake: unexpected write ' + path)
    if (path === '/fapi/v1/positionSide/dual') return { dualSidePosition: false }
    if (path === '/fapi/v2/balance') return [{ asset: 'USDT', balance: String(this.wallet), crossUnPnl: '0' }]
    throw new Error('fake: no ' + path)
  }
  get upnl() {
    return this.amt * (this.mark - this.entry)
  }
  async account() {
    this.w()
    return {
      availableBalance: String(this.wallet - Math.abs(this.amt * this.mark) / 3),
      assets: [{ asset: 'USDT', walletBalance: String(this.wallet), unrealizedProfit: String(this.upnl), marginBalance: String(this.wallet + this.upnl) }],
      positions: [{ symbol: SYMBOL, positionAmt: String(this.amt), unrealizedProfit: String(this.upnl), isolated: true }],
    }
  }
  async balanceUsdt() {
    this.w()
    return this.wallet + this.upnl
  }
  async rules(): Promise<SymbolRules> {
    return { tickSize: 0.1, stepSize: 0.001, minQty: 0.001, minNotional: 100, pricePrecision: 1, quantityPrecision: 3 }
  }
  async position(symbol: string): Promise<Position> {
    this.w()
    return { symbol, amt: this.amt, entry: this.entry, mark: this.mark, unrealized: this.upnl }
  }
  async setup() {}
  async marketOrder(_s: string, side: 'BUY' | 'SELL', quantity: string, reduceOnly = false) {
    this.calls.push(`order ${side} ${quantity}${reduceOnly ? ' reduceOnly' : ''}`)
    const q = Number(quantity) * (side === 'BUY' ? 1 : -1)
    if (reduceOnly && Math.sign(q) === Math.sign(this.amt)) throw new Error('fake: reduce-only would grow')
    const fee = Math.abs(q) * this.mark * 0.0004
    this.wallet += (reduceOnly ? -q * (this.mark - this.entry) : 0) - fee
    if (!reduceOnly) this.entry = this.mark
    this.amt = Math.round((this.amt + q) * 1e6) / 1e6
    const orderId = this.id++
    this.fillsLog.push({ id: orderId, orderId, time: Date.now(), side, price: this.mark, qty: Math.abs(q), realizedPnl: 0, commission: fee, commissionAsset: 'USDT' })
    return { orderId, avgPrice: String(this.mark), executedQty: String(Math.abs(q)), status: 'FILLED', updateTime: Date.now() }
  }
  async bracketLeg(_s: string, side: 'BUY' | 'SELL', _t: string, triggerPrice: string) {
    this.calls.push(`stop ${side} @ ${triggerPrice}`)
    if (!this.allowDup && this.algo.some((a) => a.side === side)) throw new BinanceError(400, -4130, 'An open stop or take profit order with GTE and closePosition in the direction is existing.')
    const algoId = 1000 + this.id++
    this.algo.push({ algoId, side, orderType: 'STOP_MARKET', triggerPrice, closePosition: true, algoStatus: 'NEW' })
    return { algoId, algoStatus: 'NEW' }
  }
  async takeProfitLimit(): Promise<{ orderId: number; status: string }> {
    throw new Error('fake: not used')
  }
  async cancelAllOrders() {
    this.calls.push('cancel orders')
  }
  async cancelAllAlgo() {
    this.calls.push('cancel stops')
    this.algo = []
  }
  async cancelAlgo(_s: string, algoId: number) {
    this.calls.push('cancel stop ' + algoId)
    this.algo = this.algo.filter((a) => a.algoId !== algoId)
  }
  async openOrders() {
    this.w(1)
    return []
  }
  async openAlgo() {
    this.w(1)
    return this.algo.map((a) => ({ ...a }))
  }
  async fills() {
    return this.fillsLog
  }
}

class FakeStore implements VerifyStore {
  state = new Map<string, unknown>([['control', { enabled: true }]])
  writes: string[] = []
  trade: unknown = null
  async getState<T>(k: string, f: T): Promise<T> {
    return (this.state.has(k) ? this.state.get(k) : f) as T
  }
  async setState(k: string, v: unknown) {
    this.writes.push(k)
    this.state.set(k, v)
  }
  async openTrade() {
    return this.trade as never
  }
}

const quiet = { log: () => {}, sleep: async () => {} }
const statusOf = (r: { checks: Array<{ name: string; status: string }> }, re: RegExp) => r.checks.filter((c) => re.test(c.name)).map((c) => c.status)

test('approval gate: preflight needs none; orders and cleanup need the exact phrase', () => {
  assert.equal(authorize('preflight', undefined), 'preflight')
  assert.throws(() => authorize('orders', ''), /approval/)
  assert.throws(() => authorize('orders', 'yes'), /approval/)
  assert.throws(() => authorize('cleanup', APPROVAL_PHRASE.toLowerCase()), /approval/)
  assert.equal(authorize('orders', APPROVAL_PHRASE), 'orders')
  assert.equal(authorize('cleanup', '  ' + APPROVAL_PHRASE + ' '), 'cleanup')
  assert.throws(() => authorize('live', APPROVAL_PHRASE), /unknown phase/)
})

test('read-only guard: a write on the real client never reaches the network', async () => {
  const real = globalThis.fetch
  const sent: string[] = []
  globalThis.fetch = (async (u: string | URL) => {
    sent.push(String(u))
    throw new Error('network off')
  }) as typeof fetch
  try {
    const g = guarded(new Futures('k', 's', TESTNET) as unknown as VerifyExchange)
    await assert.rejects(g.ex.marketOrder(SYMBOL, 'BUY', '0.001'), /blocked: marketOrder/)
    await assert.rejects(g.ex.cancelAllAlgo(SYMBOL), /blocked: cancelAllAlgo/)
    await assert.rejects(g.ex.request('POST', '/fapi/v1/order', {}), /blocked: POST/)
    await assert.rejects(g.ex.request('DELETE', '/fapi/v1/algoOrder', {}), /blocked: DELETE/)
    assert.deepEqual(sent, [], 'nothing was sent')
    assert.equal(g.writes(), 0)
  } finally {
    globalThis.fetch = real
  }
  assert.throws(() => new Futures('k', 's', 'https://fapi.binance.com'), /testnet/i, 'mainnet refused')
})

test('equity checks: consistent snapshot passes; mismatched or missing P&L fails', async () => {
  const ex = new FakeEx()
  ex.amt = 0.002
  ex.entry = 99_000
  const ok = equityChecks(await ex.account(), await ex.request('GET', '/fapi/v2/balance'))
  assert.ok(ok.every((c) => c.status !== 'FAIL'), JSON.stringify(ok))
  const acc = (await ex.account()) as { assets: Array<Record<string, string>> }
  acc.assets[0].unrealizedProfit = '25' // positions say 2
  assert.equal(equityChecks(acc, null)[0].status, 'FAIL', 'inconsistent P&L is not trusted')
  const acc2 = (await ex.account()) as { assets: Array<Record<string, string>> }
  acc2.assets[0].marginBalance = String(Number(acc2.assets[0].marginBalance) + 10)
  assert.ok(equityChecks(acc2, null).some((c) => c.status === 'FAIL' && /marginBalance/.test(c.name)))
})

test('preflight: all reads, zero writes to the exchange and the database', async () => {
  const ex = new FakeEx()
  const store = new FakeStore()
  const r = await runVerify(ex, { phase: 'preflight', store, ...quiet })
  assert.ok(r.passed, JSON.stringify(r.checks.filter((c) => c.status === 'FAIL')))
  assert.equal(r.writes, 0)
  assert.deepEqual(store.writes, [], 'no lock, no state written')
  assert.ok(ex.calls.every((c) => c.startsWith('GET ')), ex.calls.join(', '))
  assert.ok(r.maxWeight > 0 && r.maxWeight < 2000)
})

test('orders refused before anything is sent when preflight fails (bot trade, position, lock)', async () => {
  for (const setup of [
    (ex: FakeEx, s: FakeStore) => void (s.trade = { id: 7 }),
    (ex: FakeEx) => void ((ex.amt = 0.01), (ex.entry = ex.mark)),
    (_ex: FakeEx, s: FakeStore) => void s.state.set('selftest:' + SYMBOL, Date.now() + 60_000),
  ]) {
    const ex = new FakeEx()
    const store = new FakeStore()
    setup(ex, store)
    const before = ex.amt
    const r = await runVerify(ex, { phase: 'orders', store, ...quiet })
    assert.equal(r.passed, false)
    assert.equal(r.writes, 0, 'no order placed or cancelled')
    assert.equal(ex.amt, before, 'position untouched')
    assert.ok(!store.writes.length, 'lock not taken')
  }
})

for (const allowDup of [true, false]) {
  test(`orders: stop placement, repair, duplicate, replacement, refusal, emergency close, clean-up (second stop ${allowDup ? 'accepted' : 'refused'})`, async () => {
    const ex = new FakeEx()
    ex.allowDup = allowDup
    const store = new FakeStore()
    const lines: string[] = []
    const r = await runVerify(ex, { phase: 'orders', store, log: (l) => lines.push(l), sleep: async () => {} })
    assert.ok(r.passed, lines.join('\n'))
    for (const re of [/missing stop placed/, /stop repair/, /replacement stop/, /refused replacement/, /emergency close: position closed/, /clean-up: account flat/, /clean-up: no open orders/])
      assert.deepEqual(statusOf(r, re), ['PASS'], re.source)
    assert.deepEqual(statusOf(r, /extra stop is cancelled/), allowDup ? ['PASS'] : [])
    assert.ok(r.checks.some((c) => c.status === 'INFO' && (allowDup ? /accepts a second/ : /refuses a second/).test(c.name)))
    assert.equal(ex.amt, 0, 'flat')
    assert.deepEqual(ex.algo, [], 'no stops left')
    assert.equal(store.state.get('selftest:' + SYMBOL), 0, 'lock released')
    assert.ok(ex.calls.filter((c) => c.startsWith('order BUY')).length === 1, 'one entry only')
    assert.ok(r.writes > 0)
  })
}

test('orders: a failure mid-run still ends flat, cancelled and unlocked', async () => {
  const ex = new FakeEx()
  const store = new FakeStore()
  ex.cancelAlgo = async () => {
    throw new Error('fake: cancel failed')
  }
  const r = await runVerify(ex, { phase: 'orders', store, ...quiet })
  assert.equal(r.passed, false)
  assert.ok(r.checks.some((c) => c.status === 'FAIL' && /without errors/.test(c.name)))
  assert.deepEqual(statusOf(r, /clean-up: account flat/), ['PASS'])
  assert.equal(ex.amt, 0)
  assert.deepEqual(ex.algo, [])
  assert.equal(store.state.get('selftest:' + SYMBOL), 0)
})

test('cleanup: closes a leftover test position; refused while the bot has a trade there', async () => {
  const ex = new FakeEx()
  ex.amt = 0.003
  ex.entry = ex.mark
  await ex.bracketLeg(SYMBOL, 'SELL', 'STOP_MARKET', '95000')
  const r = await runVerify(ex, { phase: 'cleanup', store: new FakeStore(), ...quiet })
  assert.ok(r.passed, JSON.stringify(r.checks))
  assert.equal(ex.amt, 0)
  assert.deepEqual(ex.algo, [])

  const ex2 = new FakeEx()
  ex2.amt = 0.003
  ex2.entry = ex2.mark
  const s2 = new FakeStore()
  s2.trade = { id: 9 }
  const r2 = await runVerify(ex2, { phase: 'cleanup', store: s2, ...quiet })
  assert.equal(r2.passed, false)
  assert.equal(r2.writes, 0)
  assert.equal(ex2.amt, 0.003, "the bot's position is not touched")
})
