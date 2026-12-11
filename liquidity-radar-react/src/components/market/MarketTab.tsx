// The Market tab's body: header, wishlist and the four engine-filled tables.
//
// Mounted the first time the tab is opened (Shell wraps it in WhenTab), not at
// boot — its tables are the largest subtree the first screen used to build
// for nobody. The engine keeps rendering into these ids from its ticker loop
// (features/snapshots, features/bubbles tolerate the missing elements until
// then); on mount the same renderers run once more, so the tab opens with
// the numbers it would have had, not blank tables waiting for the next poll.
import { useEffect } from 'react'
import { MarketHead, SecHead } from './MarketHead'
import { MK_ICONS } from './mkIcons'
import { CoinWishlist } from './CoinWishlist'
import { Guard } from '../ErrorBoundary'
import { renderFutures, renderTopCoins } from '../../features/snapshots'
import { renderMemeUniverse } from '../../features/bubbles'

export function MarketTab() {
  useEffect(() => {
    renderTopCoins()
    renderFutures()
    renderMemeUniverse()
  }, [])
  return (
    <>
      <MarketHead />
      <Guard name="Coin wishlist"><CoinWishlist /></Guard>

      <div className="card mk-card" id="mkTop">
        <SecHead icon={MK_ICONS.coins} title="Top Coins" sub="Biggest markets by size, with gold (XAUUSD) for comparison" right={<span className="badge b-cyan" id="topCoinsUpd">LIVE · BINANCE</span>} />
        <div className="table-scroll">
          <table className="coins-table cmc-table">
            <thead><tr><th className="cmc-rank">#</th><th>Coin</th><th>Price</th><th>1h %</th><th>24h %</th><th>Market Cap</th><th>Circulating Supply</th><th>Volume (24h)</th></tr></thead>
            <tbody id="coinsBody"></tbody>
          </table>
        </div>
      </div>

      <div className="card mk-card" id="mkFut">
        <SecHead icon={MK_ICONS.perp} tone="purple" title="Perpetual Futures" sub="Mark price, funding and open interest on Binance USDⓈ-M" right={<span className="badge b-purple">USDT-M · BINANCE</span>} />
        <div className="table-scroll">
          <table className="coins-table cmc-table">
            <thead><tr><th className="cmc-rank">#</th><th>Contract</th><th>Mark Price</th><th>24h %</th><th>Funding (8h)</th><th>Open Interest</th><th>Volume (24h)</th></tr></thead>
            <tbody id="futuresBody"></tbody>
          </table>
        </div>
        <div className="disclaimer">Funding is charged/paid every 8h between longs and shorts — positive means longs pay shorts. Open interest is notional (contracts × mark price).</div>
      </div>

      <div className="card mk-card" id="mkCeleb">
        <SecHead icon={MK_ICONS.star} tone="pink" title="Celebrity & Meme Coins" sub="Narrative-driven coins with a live scanner call" right={<span className="badge b-pink">HIGH VOLATILITY</span>} />
        <div className="celeb-grid" id="celebGrid"></div>
        <div className="disclaimer">Meme assets routinely draw down 30–80%. Position sizes should reflect that these trade on narrative flow, not cash flows.</div>
      </div>

      <div className="card mk-card" id="mkMeme">
        <SecHead icon={MK_ICONS.flame} tone="amber" title="Meme Coin Universe" sub="Wider meme coverage; click a row to open its chart" right={<span className="badge b-pink" id="memeCount">SCANNING</span>} />
        <div className="table-scroll">
          <table className="coins-table">
            <thead><tr><th>Coin</th><th>Last Price</th><th>24h Change</th><th>24h Volume</th><th>Signal</th><th></th></tr></thead>
            <tbody id="memeBody"></tbody>
          </table>
        </div>
        <div className="disclaimer">Extended meme coverage — coins with high retail attention and narrative-driven price action. Click any row to load its chart.</div>
      </div>
    </>
  )
}
