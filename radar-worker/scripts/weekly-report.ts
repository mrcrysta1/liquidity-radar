// npm run weekly-report [-- --dry] — the weekly bot report (src/bot/weekly.ts):
// what was good, what was bad and suggestions for the 7 days before now, posted
// to BOT_ALERT_WEBHOOK (Discord). --dry prints it instead of posting.
// Read-only on the database. Run weekly by .github/workflows/bot-weekly-report.yml.
// Needs DATABASE_URL (radar-worker/.env locally). MAX_DRAWDOWN as the bot's (default 0.15).
import { existsSync } from 'node:fs'
import { connect } from '../src/db.ts'
import { Alerts } from '../src/bot/alerts.ts'
import { formatWeekly, gatherWeekly } from '../src/bot/weekly.ts'

if (existsSync('.env')) process.loadEnvFile('.env')
const dry = process.argv.includes('--dry')
const alerts = new Alerts(process.env.BOT_ALERT_WEBHOOK, { name: 'Weekly report' })
if (!dry && !alerts.enabled) {
  console.log('BOT_ALERT_WEBHOOK not set: weekly report disabled (use --dry to print it)')
  process.exit(0)
}
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set')
const maxDd = Number(process.env.MAX_DRAWDOWN) > 0 ? Number(process.env.MAX_DRAWDOWN) : 0.15

const db = connect(process.env.DATABASE_URL, process.env.DATABASE_CA_FILE)
try {
  const msgs = formatWeekly(await gatherWeekly(db, Date.now(), maxDd))
  for (const m of msgs) {
    if (dry) {
      console.log(m)
      console.log('-'.repeat(40))
    } else if (!(await alerts.send(m))) {
      console.error('weekly report: a message was not delivered')
      process.exitCode = 1
    }
  }
  if (!dry) console.log(`weekly report: ${msgs.length} message(s) sent`)
} finally {
  await db.end()
}
