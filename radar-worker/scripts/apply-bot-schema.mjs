// Apply the trading bot's schema files, in the same order as
// .github/workflows/trading-bot.yml (keep the two lists in step). Every file
// is idempotent, so running this before every deploy is harmless.
// Used by fly.toml's release_command; on any other host run it by hand:
//   node scripts/apply-bot-schema.mjs        (needs DATABASE_URL)
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const FILES = [
  '005_bot_learning',
  '006_bot_journal',
  '007_bot_trend',
  '008_bot_strategies',
  '009_market_context',
  '010_econ_events',
  '011_news_signals',
  // Last: narrows what the public anon key may read; 005 re-creates its own policies.
  '013_bot_private',
]
const cwd = fileURLToPath(new URL('..', import.meta.url))
for (const f of FILES) execFileSync(process.execPath, ['scripts/apply-sql.mjs', `sql/${f}.sql`], { cwd, stdio: 'inherit' })
