// The round coin icon used across the app: the coin's logo when CoinGecko has
// one, else its glyph on a tint of its brand colour. Non-crypto instruments
// (gold, indices...) always use their own glyph and colour.
import { useState } from 'react'
import { state } from '../../services/store'
import { baseOf, coinMeta } from '../../utils/coins'
import { instrumentOf } from '../../constants/instruments'

export function CoinBadge({ sym, size = 22 }: { sym: string; size?: number }) {
  const meta = coinMeta(sym)
  const inst = instrumentOf(sym)
  const img = (state.marketCaps as Record<string, { image?: string }> | undefined)?.[baseOf(sym)]
    ?.image
  const color = inst?.color ?? meta.color
  // A logo URL that fails to load (CDN down, blocked, rate limited) used to
  // leave the browser's broken-image glyph in the badge; fall back to the coin's own glyph.
  const [broken, setBroken] = useState<string | null>(null)
  const showImg = !!img && !inst && broken !== img
  return (
    <span
      className="coin-badge"
      style={{
        width: size,
        height: size,
        color,
        borderColor: color + '66',
        background: color + '1f',
        fontSize: size * 0.5,
      }}
    >
      {showImg ? (
        <img src={img} alt="" width={size} height={size} loading="lazy" decoding="async" onError={() => setBroken(img)} />
      ) : (
        (inst?.icon ?? meta.icon)
      )}
    </span>
  )
}
