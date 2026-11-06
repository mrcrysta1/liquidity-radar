// Binance Futures TESTNET verification of the bot's equity, stop and
// rate-limit handling (src/bot/verify.ts). Started by hand from Actions →
// "Testnet verification", or locally:
//
//   VERIFY_PHASE=preflight npm run verify          # read-only, the default
//   VERIFY_PHASE=orders VERIFY_APPROVAL="I APPROVE TESTNET ORDERS ON BTCUSDT" npm run verify
//
// Never prints a key: only exchange answers, order ids and prices are logged.
import { existsSync } from 'node:fs'
import { connect } from './db.ts'
import { Futures, TESTNET } from './bot/futures.ts'
import { BotStore } from './bot/store.ts'
import { authorize, runVerify } from './bot/verify.ts'

if (existsSync('.env')) process.loadEnvFile('.env')
const env = process.env
for (const k of ['DATABASE_URL', 'BINANCE_API_KEY', 'BINANCE_API_SECRET']) {
  if (!env[k]) {
    console.error(k + ' is not set')
    process.exit(1)
  }
}

let phase
try {
  phase = authorize(env.VERIFY_PHASE || 'preflight', env.VERIFY_APPROVAL)
} catch (e) {
  console.error((e as Error).message)
  process.exit(2)
}

// The constructor refuses any base URL that is not a Binance Futures testnet.
const ex = new Futures(env.BINANCE_API_KEY!, env.BINANCE_API_SECRET!, env.FUTURES_BASE || TESTNET)
const db = connect(env.DATABASE_URL!, env.DATABASE_CA_FILE)
console.log(`testnet verification · phase ${phase} · ${ex.base}\n`)
const r = await runVerify(ex, { phase, store: new BotStore(db) })
const failed = r.checks.filter((c) => c.status === 'FAIL').length
console.log(`\n${phase}: ${r.passed ? 'PASSED' : 'FAILED'} · ${r.checks.filter((c) => c.status === 'PASS').length} pass, ${failed} fail, ${r.checks.filter((c) => c.status === 'INFO').length} info · ${r.writes} exchange writes · peak used weight ${r.maxWeight}`)
if (env.GITHUB_STEP_SUMMARY) {
  const { appendFileSync } = await import('node:fs')
  const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ')
  appendFileSync(
    env.GITHUB_STEP_SUMMARY,
    `## Testnet verification — ${phase}: ${r.passed ? 'PASSED' : 'FAILED'}\n\n| | Check | Detail |\n|---|---|---|\n` +
      r.checks.map((c) => `| ${c.status} | ${esc(c.name)} | ${esc(c.detail)} |`).join('\n') +
      `\n\n${r.writes} exchange writes · peak used weight ${r.maxWeight}\n`,
  )
}
await db.end().catch(() => {})
process.exit(r.passed ? 0 : 1)
