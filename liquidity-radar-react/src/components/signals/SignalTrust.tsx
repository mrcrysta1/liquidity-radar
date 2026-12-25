// The evidence line under a Signals card: the scanner's graded record on this
// market and for this conviction tier, the record of the strategy the card
// shows, and — when the server bot has its own signal on the same market —
// what it did and its strategy's audit verdict. The bot's plans and the audit
// are fetched once for all cards (2 min cache); the bot module is loaded on
// demand so it stays out of the first-page bundle.
//
// StrategyRecords is the side column's table: every strategy's hit rate from
// its own graded calls (strategies/scan.ts), with the switch that turns it
// off for the next sweep.
import { useEffect, useState } from 'react'
import { callRecord, signalHitRate, strategyRecords } from '../../features/signals/signals'
import { botViewFor, recordText, MIN_RECORD } from '../../features/signals/trust'
import type { PlanLike } from '../../features/signals/trust'
import type { WinRate } from '../../features/signals/outcomes'
import { COMPOSITE_ID, STRATEGY_META, isStrategyEnabled, setStrategyEnabled } from '../../features/signals/strategies/meta'
import './SignalTrust.css'

type BotData = { plans: PlanLike[]; verdicts: Record<string, string>; at: number }
let cache: Promise<BotData> | null = null
let cacheAt = 0
function botData(now: number): Promise<BotData> {
  if (!cache || now - cacheAt > 120_000) {
    cacheAt = now
    // The module load and the data calls are separate statements: a `.then`
    // chained straight onto `import()` is folded into Vite's chunk-preload
    // wrapper, and a failing request would then count as a failed chunk.
    cache = (async (): Promise<BotData> => {
      const m = await import('../../features/selflearn/serverBot')
      const [plans, audit] = await Promise.all([m.loadPlans().catch(() => null), m.loadAudit().catch(() => null)])
      return {
        plans: plans ?? [],
        verdicts: Object.fromEntries((audit?.strategies ?? []).map((s) => [s.id, s.verdict])),
        at: Date.now(),
      }
    })()
  }
  return cache
}

/** The same check as serverBot.ts SERVER_BOT, without importing it. */
const SERVER_BOT = !!(import.meta.env.VITE_WHALE_DB_URL && import.meta.env.VITE_WHALE_DB_KEY)
const VERDICT: Record<string, string> = { keep: 'audit: keep', watch: 'audit: watch', retire: 'audit: retire?' }

export function SignalTrust({ sym, tier, strategy }: { sym: string; tier?: string; strategy?: { id: string; name: string } | null }) {
  const [bot, setBot] = useState<BotData | null>(null)
  useEffect(() => {
    if (!SERVER_BOT) return
    let alive = true
    botData(Date.now()).then((d) => alive && setBot(d))
    return () => {
      alive = false
    }
  }, [])
  const rec = callRecord(sym, tier)
  const view = bot ? botViewFor(sym, bot.plans, bot.verdicts, bot.at) : null
  const srec = strategy ? strategyRecords()[strategy.id] ?? null : null
  return (
    <div className="sg-trust" title="How much history stands behind this signal">
      <span>{recordText(rec.market, 'Scanner on this market')}</span>
      {tier && <span>{recordText(rec.tier, `${tier[0]}${tier.slice(1).toLowerCase()} calls`)}</span>}
      {strategy && <span>{recordText(srec, strategy.name + ' (all markets)')}</span>}
      {view && (
        <span className="sg-trust-bot">
          Bot: {view.strategy.toUpperCase()} {view.side.toLowerCase()} ({view.status === 'opened' ? 'demo trade' : 'paper'})
          {view.verdict && <> · {VERDICT[view.verdict] ?? view.verdict}</>}
        </span>
      )}
    </div>
  )
}

/** A record in a table cell: nothing, "k/n" while too few to judge, else the rate and n. */
function cell(w: (WinRate & { open?: number }) | null | undefined): string {
  if (!w || !w.n) return w?.open ? `${w.open} open` : '—'
  if (w.n < MIN_RECORD) return `${w.wins}/${w.n} won${w.open ? ` · ${w.open} open` : ''}`
  return `${Math.round(w.rate * 100)}% of ${w.n}${w.open ? ` · ${w.open} open` : ''}`
}

/** Every strategy's graded record and its on/off switch (the change applies on the next sweep). */
export function StrategyRecords() {
  const [, bump] = useState(0)
  const recs = strategyRecords()
  const composite = signalHitRate()
  const graded = Object.values(recs).reduce((a, r) => a + r.n, 0)
  return (
    <section className="card sg-box sg-srec">
      <h3>Strategy Record</h3>
      <table>
        <thead>
          <tr><th scope="col"><span className="sr-only">On</span></th><th scope="col">Strategy</th><th scope="col">Target before stop</th></tr>
        </thead>
        <tbody>
          {STRATEGY_META.map((m) => {
            const on = isStrategyEnabled(m.id)
            const isComposite = m.id === COMPOSITE_ID
            return (
              <tr key={m.id} className={on ? '' : 'off'}>
                <td>
                  <input type="checkbox" checked={on} disabled={isComposite} aria-label={`${m.name} on`}
                    title={isComposite ? 'The composite is always on' : on ? 'Switch off from the next sweep' : 'Switch on from the next sweep'}
                    onChange={(e) => { setStrategyEnabled(m.id, e.target.checked); bump((n) => n + 1) }} />
                </td>
                <th scope="row" title={m.group}>{m.name}</th>
                <td>{isComposite ? cell(composite) : cell(recs[m.id])}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <p className="sg-note">
        {graded ? `${graded} strategy calls graded on hourly candles · 72 h limit` : 'Each strategy is graded on its own plan: target before stop. Rates show after 10 decided calls.'}
      </p>
    </section>
  )
}
