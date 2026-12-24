// The dashboard's Pro snapshot: one headline number from each Pro Desk area
// (funding, open interest, long/short, options max pain, Coinbase premium).
// Each row opens the Pro Desk on the section that explains it.
//
// The body only mounts once the tile is near the viewport (Tile `defer`), and
// the fetchers load the Pro Desk parsers lazily, so it costs nothing at first
// paint. It refreshes every 2 minutes, only while the Dashboard is the active
// tab and the page is visible (usePolled → pollScheduler).
import { useState } from 'react'
import { usePolled } from '../common/usePolled'
import { ErrorState } from '../common/State'
import { TileSkeleton } from './Skeleton'
import { openProSection } from '../../features/home/openPro'
import { loadProSnapshot } from '../../features/home/proSnapshot'
import type { ProSnapshot } from '../../features/home/proSnapshot'
import { aprPct, fundingPct, signedPct, tone } from '../../features/home/proSnapshotMath'
import { cfmt } from '../../utils/format'

const REFRESH_MS = 120_000

type Row = {
  key: string
  label: string
  meta: string
  value: string
  sub?: string
  cls?: string
  section: string
}

const NA = 'unavailable'

function rowsOf(s: ProSnapshot): Row[] {
  const { btcFunding: bf, extreme: ex, oi, ls, maxPain: mp, premium } = s
  return [
    {
      key: 'btc-funding',
      label: 'BTC funding',
      meta: bf ? 'Binance · per 8h' : 'Binance · ' + NA,
      value: fundingPct(bf?.rate8h),
      sub: bf ? aprPct(bf.apr) + ' APR' : undefined,
      cls: tone(bf?.rate8h),
      section: 'derivatives',
    },
    {
      key: 'extreme',
      label: ex ? 'Top funding · ' + ex.coin : 'Top funding',
      meta: ex ? 'Binance predicted · per 8h · coins on all 3 venues' : 'Binance · ' + NA,
      value: fundingPct(ex?.rate8h),
      sub: ex ? aprPct(ex.apr) + ' APR' : undefined,
      cls: tone(ex?.rate8h),
      section: 'derivatives',
    },
    {
      key: 'oi',
      label: 'BTC OI 24h',
      meta: oi ? 'Binance · contracts · now ' + cfmt(oi.usd) : 'Binance · ' + NA,
      value: signedPct(oi?.pct),
      cls: tone(oi?.pct),
      section: 'derivatives',
    },
    {
      key: 'ls',
      label: 'BTC long/short',
      meta: ls ? 'Binance accounts · ' + ls.longPct.toFixed(0) + '% long' : 'Binance · ' + NA,
      value: ls ? ls.ratio.toFixed(2) : '—',
      cls: ls ? tone(ls.ratio - 1) : '',
      section: 'derivatives',
    },
    {
      key: 'maxpain',
      label: 'BTC max pain',
      meta: mp
        ? 'Deribit ' + mp.expiry + (mp.pcOi != null ? ' · P/C OI ' + mp.pcOi.toFixed(2) : '')
        : 'Deribit · ' + NA,
      value: mp ? '$' + mp.strike.toLocaleString('en-US') : '—',
      section: 'options',
    },
    {
      key: 'premium',
      label: 'Coinbase premium',
      meta: premium != null ? 'BTC-USD vs Binance USDT' : 'Coinbase · ' + NA,
      value: signedPct(premium, 3),
      // Under ±0.03 % the venues are in line (macroMath premiumRead).
      cls: tone(premium, 0.03),
      section: 'macro',
    },
  ]
}

export function ProSnapshotTile() {
  const [snap, setSnap] = useState<ProSnapshot | null>(null)
  const [failed, setFailed] = useState(false)
  const [nonce, setNonce] = useState(0)
  usePolled(
    (alive) =>
      loadProSnapshot().then(
        (s) => {
          if (!alive()) return
          setSnap(s)
          setFailed(false)
        },
        () => {
          if (alive()) setFailed(true)
        },
      ),
    REFRESH_MS,
    ['home'],
    { key: String(nonce) },
  )

  if (!snap && failed)
    return (
      <ErrorState className="dt-empty" retry={() => setNonce((n) => n + 1)}>
        Pro data unavailable — Binance, Hyperliquid, Deribit and Coinbase all failed to answer.
      </ErrorState>
    )
  if (!snap)
    return (
      <TileSkeleton shape="list" rows={6}>
        Reading funding, open interest and options…
      </TileSkeleton>
    )
  const t = new Date(snap.at)
  return (
    <>
      <ul className="dt-list ps-list">
        {rowsOf(snap).map((r) => (
          <li key={r.key}>
            <button
              type="button"
              onClick={() => openProSection(r.section)}
              aria-label={r.label + ' ' + r.value + ' — open in Pro Desk'}
            >
              <span className="ps-k">
                <span>{r.label}</span>
                <small>{r.meta}</small>
              </span>
              <span className="ps-v">
                <b className={r.cls || undefined}>{r.value}</b>
                {r.sub && <small>{r.sub}</small>}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <p className="ps-foot">
        {failed ? 'Refresh failed — data from ' : 'Updated '}
        {t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · refreshes every 2 min
      </p>
    </>
  )
}
