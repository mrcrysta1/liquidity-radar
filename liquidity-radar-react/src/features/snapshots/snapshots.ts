// Market snapshot widgets — the top-coin and futures tables (the engine
// repaints them from the fetchTickers loop) and the Fear & Greed colour scale
// the assistant uses.
import { COINS, HOT_LIST, CELEBS } from '../../constants/market'
import { esc, pfmt, cfmt, nfmt, chgHtml, sigOf } from '../../utils/format'
import { $ } from '../../utils/dom'
import { state } from '../../services/store'

interface FngData { value: string; classification: string }

export function fngColor(v: number | null | undefined): string {
  if (v == null) return '#8FA3BF'
  if (v < 25) return '#FF1744'
  if (v < 45) return '#FFB300'
  if (v <= 55) return '#78909C'
  return '#00E676'
}
/** Colored pill for 24h change, CoinMarketCap-style (filled background,
 * not just colored text) — visually distinct from the plain chgHtml() used
 * elsewhere in the app, which stays as-is since this is the one table meant
 * to read like a market-cap-site listing. */
function chgPill(p: number): string {
  const cls = p > 0.005 ? 'up' : p < -0.005 ? 'down' : 'flat'
  return '<span class="cmc-pill ' + cls + '">' + (p > 0 ? '+' : '') + p.toFixed(2) + '%</span>'
}

// The Market tab is mounted the first time it is opened (components/Shell,
// WhenTab), so every write below tolerates a missing element: the renders run
// from the ticker loop all the while, and the tab calls them again on mount.
const setText = (id: string, text: string): void => {
  const el = $(id)
  if (el) el.textContent = text
}
const setHtml = (id: string, html: string): void => {
  const el = $(id)
  if (el) el.innerHTML = html
}

let topCoinsNote = ''
/** The Top Coins badge (feed freshness + time), remembered for a tab mounted later. */
export function setTopCoinsUpd(text: string): void {
  topCoinsNote = text
  setText('topCoinsUpd', text)
}

export function renderTopCoins(): void {
  if (topCoinsNote) setText('topCoinsUpd', topCoinsNote)
  setHtml('coinsBody', HOT_LIST.map((k, i) => {
    const c = COINS[k]
    const t = state.tickers[c.sym]
    if (!t) return ''
    const mc = state.marketCaps[k]
    return '<tr tabindex="0" data-sym="' + c.sym + '">'
      + '<td class="cmc-rank">' + (i + 1) + '</td>'
      + '<td><div class="coin-cell"><div class="coin-ci cmc-ci" style="color:' + c.color + ';border-color:' + c.color + '44;background:' + c.color + '14">' + c.icon + '</div><div class="coin-nm"><div class="cn">' + esc(c.name) + '</div><div class="cs">' + k + '</div></div></div></td>'
      + '<td class="cmc-price">$' + pfmt(t.last) + '</td>'
      + '<td>' + (mc && mc.chg1h != null ? chgPill(mc.chg1h) : '<span class="cmc-pill flat">—</span>') + '</td>'
      + '<td>' + chgPill(t.pct) + '</td>'
      + '<td class="vol-dim">' + (mc ? cfmt(mc.marketCap) : '—') + '</td>'
      + '<td class="vol-dim">' + (mc ? nfmt(mc.circulatingSupply) + ' ' + k : '—') + '</td>'
      + '<td class="vol-dim">' + cfmt(t.qvol) + '</td>'
      + '</tr>'
  }).join(''))

  setHtml('celebGrid', CELEBS.map((k) => {
    const c = COINS[k]
    const t = state.tickers[c.sym]
    if (!t) return ''
    const sg = sigOf(t.pct)
    return '<div class="celeb-card" tabindex="0" role="button" data-sym="' + c.sym + '">'
      + '<div class="celeb-top"><span class="celeb-em">' + c.icon + '</span><span class="badge ' + sg[1] + '">' + sg[0] + '</span></div>'
      + '<div class="celeb-nm">' + esc(c.name) + '</div>'
      + '<div class="celeb-pr">$' + pfmt(t.last) + '</div>'
      + '<div class="celeb-mt"><span>' + chgHtml(t.pct) + '</span><span>' + cfmt(t.qvol) + '</span></div>'
      + '</div>'
  }).join(''))

  const ts = HOT_LIST.map((k) => state.tickers[COINS[k].sym]).filter((t) => !!t)
  if (ts.length) {
    const vol = ts.reduce((a, t) => a + t.qvol, 0)
    const adv = ts.filter((t) => t.pct > 0).length
    const dec = ts.filter((t) => t.pct < 0).length
    setText('moVol', cfmt(vol))
    setText('moAdv', String(adv))
    setText('moDec', String(dec))
    const sorted = [...ts].sort((a, b) => b.pct - a.pct)
    const top = sorted[0]
    const bot = sorted[sorted.length - 1]
    const topKey = Object.keys(COINS).find((k) => state.tickers[COINS[k].sym] === top)
    const botKey = Object.keys(COINS).find((k) => state.tickers[COINS[k].sym] === bot)
    if (!state.fg) setHtml('moFGc', topKey ? 'leader <span style="color:var(--green)">' + topKey + ' ' + (top.pct > 0 ? '+' : '') + top.pct.toFixed(1) + '%</span> · laggard <span style="color:var(--red)">' + botKey + ' ' + bot.pct.toFixed(1) + '%</span>' : '')
  }
  const moFG = $('moFG')
  if (state.fg && moFG) {
    moFG.textContent = (state.fg as FngData).value
    moFG.style.color = fngColor(parseInt((state.fg as FngData).value, 10))
    // The caption under the index is its own reading ("Extreme fear"), not
    // the day's leader/laggard, which left the tile blank whenever that pair
    // could not be resolved.
    const fg = state.fg as FngData & { value_classification?: string }
    const cls = fg.value_classification ?? fg.classification
    if (cls) setText('moFGc', cls.toLowerCase())
  }
}

/** Filled bg pill for funding rate — same visual language as chgPill, but
 * funding's "normal" range is much tighter (±0.01%/8h), so the sign
 * thresholds are near zero rather than the 0.5% used for price moves. */
function fundingPill(rate: number): string {
  const cls = rate > 0.00005 ? 'up' : rate < -0.00005 ? 'down' : 'flat'
  return '<span class="cmc-pill ' + cls + '">' + (rate * 100).toFixed(4) + '%</span>'
}

/** Perpetual futures table — mark price, funding rate, 24h change, open
 * interest, for the same HOT_LIST set the spot table already tracks. */
export function renderFutures(): void {
  setHtml('futuresBody', HOT_LIST.map((k, i) => {
    const c = COINS[k]
    const f = state.futures[k]
    if (!f) return ''
    return '<tr tabindex="0" data-sym="' + c.sym + '">'
      + '<td class="cmc-rank">' + (i + 1) + '</td>'
      + '<td><div class="coin-cell"><div class="coin-ci cmc-ci" style="color:' + c.color + ';border-color:' + c.color + '44;background:' + c.color + '14">' + c.icon + '</div><div class="coin-nm"><div class="cn">' + esc(c.name) + '</div><div class="cs">' + k + '-PERP</div></div></div></td>'
      + '<td class="cmc-price">$' + pfmt(f.markPrice) + '</td>'
      + '<td>' + chgPill(f.pct) + '</td>'
      + '<td>' + fundingPill(f.fundingRate) + '</td>'
      + '<td class="vol-dim">' + (f.openInterest != null ? cfmt(f.openInterest * f.markPrice) : '—') + '</td>'
      + '<td class="vol-dim">' + cfmt(f.qvol) + '</td>'
      + '</tr>'
  }).join(''))
}
