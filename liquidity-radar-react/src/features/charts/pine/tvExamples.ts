// The owner's TradingView favourites and "My scripts" (2026-12-10), ported to
// this engine's v5 subset. Open-source community scripts carry their author in
// the header; the owner's own scripts were rewritten from Pine v3/v4.
//
// Kept out of examples.ts on purpose: ~110 KB of source that only the Pine
// panel's example list needs, loaded on demand (loadTvExamples) so the
// indicator picker chunk stays inside its bundle budget.
import type { PineExample } from './examples'

export const TV_EXAMPLES: PineExample[] = [
  {
    id: 'tv_macd_crystal',
    name: 'MACD (crystal)',
    group: 'TradingView · Favourites',
    script: `//@version=5
// From your TradingView "My scripts": MACD_customize_crystal (Pine v4), ported to this engine's v5 subset.
indicator("MACD (crystal)", shorttitle="MACD", overlay=false)

fast_length = input.int(12, "Fast Length", minval=1)
slow_length = input.int(26, "Slow Length", minval=1)
src = input.source(close, "Source")
signal_length = input.int(9, "Signal Smoothing", minval=1, maxval=50)
sma_source = input.bool(false, "Simple MA (Oscillator)")
sma_signal = input.bool(false, "Simple MA (Signal Line)")

fast_ma = sma_source ? ta.sma(src, fast_length) : ta.ema(src, fast_length)
slow_ma = sma_source ? ta.sma(src, slow_length) : ta.ema(src, slow_length)
macd = fast_ma - slow_ma
signal = sma_signal ? ta.sma(macd, signal_length) : ta.ema(macd, signal_length)
hist = macd - signal

col_grow_above = #26A69A
col_grow_below = #FFCDD2
col_fall_above = #B2DFDB
col_fall_below = #EF5350
col_macd = #0094ff
col_signal = #ff6a00

plot(hist, "Histogram", style=plot.style_columns, color=(hist >= 0 ? (hist[1] < hist ? col_grow_above : col_fall_above) : (hist[1] < hist ? col_grow_below : col_fall_below)))
plot(macd, "MACD", color=col_macd)
plot(signal, "Signal", color=col_signal)

// Histogram state colour: green while above zero, red while below, blue until it has been either.
var histState = 0
histState := hist > 0 ? 1 : hist < 0 ? -1 : nz(histState[1])
colorHist = histState == -1 ? color.red : histState == 1 ? color.green : color.blue
plot(hist, "Histogram (state)", color=colorHist, style=plot.style_histogram, linewidth=4)`,
  },
  {
    id: 'tv_squeeze_momentum',
    name: 'Squeeze Momentum [LazyBear]',
    group: 'TradingView · Favourites',
    script: `//@version=5
// From your TradingView favourites: "Squeeze Momentum Indicator [LazyBear]" (open-source).
// Ported to this engine's v5 subset; the original's quirk of using the KC multiplier for the
// Bollinger deviation is kept so the squeeze states match TradingView.
indicator("Squeeze Momentum [LazyBear]", shorttitle="SQZMOM_LB", overlay=false)

length = input.int(20, "BB Length", minval=1)
mult = input.float(2.0, "BB MultFactor")
lengthKC = input.int(20, "KC Length", minval=1)
multKC = input.float(1.5, "KC MultFactor")
useTrueRange = input.bool(true, "Use TrueRange (KC)")

source = close
basis = ta.sma(source, length)
dev = multKC * ta.stdev(source, length)
upperBB = basis + dev
lowerBB = basis - dev

ma = ta.sma(source, lengthKC)
rng = useTrueRange ? ta.tr : (high - low)
rangema = ta.sma(rng, lengthKC)
upperKC = ma + rangema * multKC
lowerKC = ma - rangema * multKC

sqzOn = lowerBB > lowerKC and upperBB < upperKC
sqzOff = lowerBB < lowerKC and upperBB > upperKC
noSqz = not sqzOn and not sqzOff

mid = (math.avg(ta.highest(high, lengthKC), ta.lowest(low, lengthKC)) + ta.sma(close, lengthKC)) / 2
val = ta.linreg(source - mid, lengthKC, 0)

bcolor = val > 0 ? (val > nz(val[1]) ? color.lime : color.green) : (val < nz(val[1]) ? color.red : color.maroon)
scolor = noSqz ? color.blue : sqzOn ? color.black : color.gray
plot(val, "Momentum", color=bcolor, style=plot.style_histogram, linewidth=4)
plot(0, "Squeeze", color=scolor, style=plot.style_cross, linewidth=2)`,
  },
  {
    id: 'tv_atr_trailing_stop',
    name: 'ATR Trailing Stops (Vervoort)',
    group: 'TradingView · Favourites',
    script: `//@version=5
// From your TradingView favourites: "Average True Range Trailing Stops Strategy, by Sylvain Vervoort"
// (HPotter, open-source). Ported to this engine's v5 subset.
indicator("ATR Trailing Stops (Vervoort)", shorttitle="ATR Stop", overlay=true)

nATRPeriod = input.int(5, "ATR Period", minval=1)
nATRMultip = input.float(3.5, "ATR Multiplier", minval=0.1, step=0.1)

xATR = ta.atr(nATRPeriod)
nLoss = nATRMultip * xATR

var stop = 0.0
prev = nz(stop[1], 0)
stop := close > prev and close[1] > prev ? math.max(prev, close - nLoss) : close < prev and close[1] < prev ? math.min(prev, close + nLoss) : close > prev ? close - nLoss : close + nLoss

var pos = 0
pos := close[1] < prev and close > prev ? 1 : close[1] > prev and close < prev ? -1 : nz(pos[1], 0)

barcolor(pos == -1 ? color.red : pos == 1 ? color.green : color.blue)
plot(stop, "ATR Trailing Stop", color=color.red)`,
  },
  {
    id: 'tv_smoothed_heiken_ashi',
    name: 'Smoothed Heiken Ashi Candles',
    group: 'TradingView · Favourites',
    script: `//@version=5
// From your TradingView favourites: "Smoothed Heiken Ashi Candles v1" (jackvmk, open-source).
// Ported to this engine's v5 subset.
indicator("Smoothed Heiken Ashi Candles", shorttitle="Smoothed HA", overlay=true)

len = input.int(10, "Smoothing before HA", minval=1)
len2 = input.int(10, "Smoothing after HA", minval=1)

o = ta.ema(open, len)
c = ta.ema(close, len)
h = ta.ema(high, len)
l = ta.ema(low, len)

haclose = (o + h + l + c) / 4
var haopen = 0.0
haopen := na(haopen[1]) or haopen[1] == 0 ? (o + c) / 2 : (haopen[1] + haclose[1]) / 2
hahigh = math.max(h, math.max(haopen, haclose))
halow = math.min(l, math.min(haopen, haclose))

o2 = ta.ema(haopen, len2)
c2 = ta.ema(haclose, len2)
h2 = ta.ema(hahigh, len2)
l2 = ta.ema(halow, len2)

col = o2 > c2 ? color.red : color.lime
plotcandle(o2, h2, l2, c2, title="Heikin smoothed", color=col)`,
  },
  {
    id: 'tv_mamona_bb_ut',
    name: 'Mamona Candles + BB + UT Bot',
    group: 'TradingView · My scripts',
    script: `//@version=5
// From your TradingView "My scripts": "Mamona Candles with Bollinger Bands and UT Bot Alerts".
// Ported to this engine's v5 subset: plots moved to top level (Pine does not allow them inside
// an if block), alertcondition() spelling, and the Doji Star typo math.abs(close, open) fixed.
indicator("Mamona Candles + BB + UT Bot", overlay=true)

showBollingerBands = input.bool(true, "Show Bollinger Bands")
showCandlesPatterns = input.bool(true, "Show Candle Patterns")
showUTBotAlerts = input.bool(true, "Show UT Bot Alerts")

length = input.int(20, "Bollinger Bands Length", minval=1)
mult = input.float(2.0, "Bollinger Bands Multiplier")

basis = ta.sma(close, length)
dev = mult * ta.stdev(close, length)
upperBand = basis + dev
lowerBand = basis - dev

plot(showBollingerBands ? basis : na, "BB Basis", color=color.blue)
p1 = plot(showBollingerBands ? upperBand : na, "BB Upper Band", color=color.red)
p2 = plot(showBollingerBands ? lowerBand : na, "BB Lower Band", color=color.green)
fill(p1, p2, color=color.new(color.blue, 90), title="BB Fill")

body = math.abs(close - open)
rangeHL = high - low
// Dark Cloud Cover
data1 = showCandlesPatterns and close[1] > open[1] and math.abs(close[1] - open[1]) / (high[1] - low[1]) >= 0.7 and close < open and body / rangeHL >= 0.7 and open >= close[1] and close > open[1] and close < ((open[1] + close[1]) / 2)
plotshape(data1, "Dark Cloud Cover", text="DarkCloudCover", color=color.red, style=shape.arrowdown, location=location.abovebar)
// Doji
data2 = showCandlesPatterns and body / rangeHL < 0.1 and (high - math.max(close, open)) > 3 * body and (math.min(close, open) - low) > 3 * body
plotshape(data2, "Doji", text="Doji", color=color.white, style=shape.circle, location=location.belowbar)
// Doji Star
data3 = showCandlesPatterns and close[1] > open[1] and math.abs(close[1] - open[1]) / (high[1] - low[1]) >= 0.7 and body / rangeHL < 0.1 and close[1] < close and close[1] < open and (high - math.max(close, open)) > 3 * body and (math.min(close, open) - low) > 3 * body
plotshape(data3, "Doji Star", text="DojiStar", color=color.red, style=shape.arrowdown, location=location.abovebar)

// UT Bot placeholder from the original: bullish / bearish candle flags.
utBull = showUTBotAlerts and close > open
utBear = showUTBotAlerts and close < open
alertcondition(utBull, "Bullish Signal", "Bullish signal from UT Bot!")
alertcondition(utBear, "Bearish Signal", "Bearish signal from UT Bot!")
plotshape(utBull, "UT Bull", style=shape.triangleup, location=location.belowbar, color=color.green, text="UT Bull")
plotshape(utBear, "UT Bear", style=shape.triangledown, location=location.abovebar, color=color.red, text="UT Bear")`,
  },
  {
    id: 'tv_mamona_trendlines',
    name: 'Mamona Candles + BB + UT Bot + Trendlines + SMC',
    group: 'TradingView · My scripts',
    script: `//@version=5
// Your TradingView script "Mamona Candles & Bollinger Bands & UT Bot Alerts & Trendlines with Breaks" plus
// Smart Money Concepts and ICT Killzones. Each module has its own settings group: an on/off switch and "show on"
// timeframes (All, Intraday, Up to / From one timeframe, or Only these, e.g. 1m,15m,1h,4h,1D).
indicator("Mamona Candles + BB + UT Bot + Trendlines + SMC", "Mamona", overlay = true, max_labels_count = 500, max_lines_count = 500, max_boxes_count = 500)

string G_MC = "Mamona candles"
string G_BB = "Bollinger Bands"
string G_UT = "UT Bot alerts"
string G_TL = "Trend lines"
string G_SMC = "Smart Money Concepts"
string G_KZ = "ICT Killzones"

mcOn = input.bool(true, "Show Mamona candles", group = G_MC)
mcMode = input.string("All", "Mamona candles: show on", options = ["All", "Intraday", "Up to", "From", "Only these"], group = G_MC)
mcTf = input.string("1h", "Mamona candles: up to / from", options = ["1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "1D", "1W"], group = G_MC)
mcList = input.string("1m,5m,15m,1h,4h,1D", "Mamona candles: only these", group = G_MC)

bbOn = input.bool(true, "Show Bollinger Bands", group = G_BB)
bbMode = input.string("All", "Bollinger Bands: show on", options = ["All", "Intraday", "Up to", "From", "Only these"], group = G_BB)
bbTf = input.string("1h", "Bollinger Bands: up to / from", options = ["1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "1D", "1W"], group = G_BB)
bbList = input.string("1m,5m,15m,1h,4h,1D", "Bollinger Bands: only these", group = G_BB)
length = input.int(20, "Length", minval=1, group = G_BB)
maType = input.string("SMA", "Basis MA Type", options = ["SMA", "EMA", "SMMA (RMA)", "WMA", "VWMA"], group = G_BB)
src = input.source(close, "Source", group = G_BB)
mult = input.float(2.0, minval=0.001, maxval=50, title="StdDev", group = G_BB)
offset = input.int(0, "Offset", minval = -500, maxval = 500, display = display.data_window, group = G_BB)

utOn = input.bool(true, "Show UT Bot alerts", group = G_UT)
utMode = input.string("All", "UT Bot: show on", options = ["All", "Intraday", "Up to", "From", "Only these"], group = G_UT)
utTf = input.string("1h", "UT Bot: up to / from", options = ["1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "1D", "1W"], group = G_UT)
utList = input.string("1m,5m,15m,1h,4h,1D", "UT Bot: only these", group = G_UT)
utBars = input.bool(true, "UT Bot: colour candles", group = G_UT)
a = input(1, title="Key Value. 'This changes the sensitivity'", group = G_UT)
c = input(10, title="ATR Period", group = G_UT)
h = input(false, title="Signals from Heikin Ashi Candles", group = G_UT)

tlOn = input.bool(true, "Show trend lines", group = G_TL)
tlMode = input.string("All", "Trend lines: show on", options = ["All", "Intraday", "Up to", "From", "Only these"], group = G_TL)
tlTf = input.string("1h", "Trend lines: up to / from", options = ["1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "1D", "1W"], group = G_TL)
tlList = input.string("1m,5m,15m,1h,4h,1D", "Trend lines: only these", group = G_TL)
lengths = input.int(14, 'Swing Detection Lookback', group = G_TL)
mults = input.float(1.0, 'Slope', minval = 0, step = 0.1, group = G_TL)
calcMethod = input.string('Atr', 'Slope Calculation Method', options = ['Atr','Stdev','Linreg'], group = G_TL)
backpaint = input(true, 'Backpaint', tooltip = 'Backpainting offset displayed elements in the past. Disable backpainting to see real time information returned by the indicator.', group = G_TL)
upCss = input.color(color.teal, 'Up Trendline Color', group = G_TL)
dnCss = input.color(color.red, 'Down Trendline Color', group = G_TL)
showExt = input(true, 'Show Extended Lines', group = G_TL)

smcOn = input.bool(true, "Show Smart Money Concepts", group = G_SMC)
smcMode = input.string("All", "SMC: show on", options = ["All", "Intraday", "Up to", "From", "Only these"], group = G_SMC)
smcTf = input.string("1h", "SMC: up to / from", options = ["1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "1D", "1W"], group = G_SMC)
smcList = input.string("1m,5m,15m,1h,4h,1D", "SMC: only these", group = G_SMC)
smcInternal = input.bool(true, "SMC: internal structure (BOS / CHoCH)", group = G_SMC)
smcIntLen = input.int(3, "SMC: internal pivot length", minval = 1, maxval = 20, group = G_SMC)
smcSwing = input.bool(true, "SMC: swing structure (BOS / CHoCH)", group = G_SMC)
smcSwLen = input.int(20, "SMC: swing pivot length", minval = 2, maxval = 100, group = G_SMC)
smcSwLabels = input.bool(true, "SMC: HH / HL / LH / LL labels", group = G_SMC)
smcConfirm = input.bool(true, "SMC: confirm on bar close", group = G_SMC)
smcOB = input.bool(true, "SMC: swing order blocks", group = G_SMC)
smcMaxOB = input.int(5, "SMC: order blocks per side", minval = 1, maxval = 50, group = G_SMC)
smcOBLook = input.int(12, "SMC: order block search length", minval = 2, maxval = 50, group = G_SMC)
smcOBMit = input.string("Wick", "SMC: order block mitigation", options = ["Wick", "Close"], group = G_SMC)
smcBullOBCol = input.color(color.new(#1848CC, 82), "SMC: bullish OB colour", group = G_SMC)
smcBearOBCol = input.color(color.new(#B22833, 82), "SMC: bearish OB colour", group = G_SMC)
smcFVG = input.bool(true, "SMC: fair value gaps", group = G_SMC)
smcMaxFVG = input.int(10, "SMC: maximum FVGs", minval = 1, maxval = 100, group = G_SMC)
smcFVGExt = input.int(30, "SMC: FVG extension bars", minval = 1, maxval = 500, group = G_SMC)
smcFVGRemove = input.bool(true, "SMC: remove filled FVGs", group = G_SMC)
smcBullFVGCol = input.color(color.new(#00FF68, 78), "SMC: bullish FVG colour", group = G_SMC)
smcBearFVGCol = input.color(color.new(#FF0008, 78), "SMC: bearish FVG colour", group = G_SMC)

kzOn = input.bool(true, "Show ICT Killzones", group = G_KZ)
kzMode = input.string("Intraday", "Killzones: show on", options = ["All", "Intraday", "Up to", "From", "Only these"], group = G_KZ)
kzTf = input.string("1h", "Killzones: up to / from", options = ["1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "1D", "1W"], group = G_KZ)
kzList = input.string("1m,5m,15m,1h", "Killzones: only these", group = G_KZ)
kzTz = input.string("New York (auto DST)", "Killzones: timezone", options = ["New York (auto DST)", "UTC"], group = G_KZ)
kzText = input.bool(true, "Killzones: show names", group = G_KZ)
kzKeep = input.int(5, "Killzones: sessions kept per zone", minval = 1, maxval = 50, group = G_KZ)
kzAsiaOn = input.bool(true, "Asia", group = G_KZ)
kzAsiaSess = input.session("2000-0000", "Asia session", group = G_KZ)
kzAsiaCol = input.color(color.blue, "Asia colour", group = G_KZ)
kzLonOn = input.bool(true, "London open", group = G_KZ)
kzLonSess = input.session("0200-0500", "London open session", group = G_KZ)
kzLonCol = input.color(color.red, "London open colour", group = G_KZ)
kzAmOn = input.bool(true, "New York AM", group = G_KZ)
kzAmSess = input.session("0930-1100", "New York AM session", group = G_KZ)
kzAmCol = input.color(#089981, "New York AM colour", group = G_KZ)
kzPmOn = input.bool(true, "New York PM", group = G_KZ)
kzPmSess = input.session("1330-1600", "New York PM session", group = G_KZ)
kzPmCol = input.color(color.purple, "New York PM colour", group = G_KZ)
kzLcOn = input.bool(false, "London close", group = G_KZ)
kzLcSess = input.session("1000-1200", "London close session", group = G_KZ)
kzLcCol = input.color(color.orange, "London close colour", group = G_KZ)

// ---- Timeframe filter
// "1m" / "15m" are minutes ("1M" stays a month), "1h" / "4h" hours, "1D" / "1W"; Pine's "60" or "D" work too.
f_tfSeconds(string s) =>
    string t = str.trim(s)
    if str.endswith(t, "m")
        t := str.substring(t, 0, str.length(t) - 1)
    timeframe.in_seconds(t)

// Worked out once (var): true when a module is switched on and the chart's timeframe passes its "show on" filter.
f_shownOn(bool enabled, string mode, string tf, string list) =>
    bool ok = enabled
    float cur = timeframe.in_seconds()
    if ok and mode == "Intraday"
        ok := timeframe.isintraday
    else if ok and mode != "All" and not na(cur)
        if mode == "Up to"
            ok := cur <= f_tfSeconds(tf)
        else if mode == "From"
            ok := cur >= f_tfSeconds(tf)
        else
            bool hit = false
            for item in str.split(list, ",")
                if f_tfSeconds(item) == cur
                    hit := true
            ok := hit
    ok

var bool mcShow = f_shownOn(mcOn, mcMode, mcTf, mcList)
var bool bbShow = f_shownOn(bbOn, bbMode, bbTf, bbList)
var bool utShow = f_shownOn(utOn, utMode, utTf, utList)
var bool tlShow = f_shownOn(tlOn, tlMode, tlTf, tlList)
var bool smcShow = f_shownOn(smcOn, smcMode, smcTf, smcList)
var bool kzShow = f_shownOn(kzOn, kzMode, kzTf, kzList)

// ---- Mamona candles (candle patterns)

// The original pattern rules, with the repeated candle maths named once:
// cb = body, cr = body / range, cu = upper wick, cw = lower wick (cr[1] = previous candle's, and so on).
cb = math.abs(close - open)
cr = cb / (high - low)
cu = high - math.max(close, open)
cw = math.min(close, open) - low

data1 = close[1] > open[1] and cr[1] >= 0.7 and close < open and cr >= 0.7 and open >= close[1] and close > open[1] and close < ((open[1] + close[1]) / 2)
plotshape(mcShow and data1, "Dark Cloud Cover", shape.arrowdown, location.abovebar, color.red, text = 'DarkCloudCover')
data2 = cr < 0.1 and cu > 3 * cb and cw > 3 * cb
plotshape(mcShow and data2, "Doji", shape.circle, location.belowbar, color.white, text = 'Doji')
data3 = close[1] > open[1] and cr[1] >= 0.7 and cr < 0.1 and close[1] < close and close[1] < open and cu > 3 * cb and cw > 3 * cb
plotshape(mcShow and data3, "Doji Star", shape.arrowdown, location.abovebar, color.red, text = 'DojiStar')
data4 = cr < 0.1 and cw > 3 * cb and cu < cb
plotshape(mcShow and data4, "Dragonfly Doji", shape.arrowup, location.belowbar, color.green, text = 'DragonflyDoji')
data5 = close[2] > open[2] and cr[2] >= 0.7 and cr[1] < 0.3 and cr[1] >= 0.1 and close < open and cr >= 0.7 and close[2] < close[1] and close[2] < open[1] and close[1] > open and open[1] > open and close < close[2]
plotshape(mcShow and data5, "Evening Star", shape.arrowdown, location.abovebar, color.red, text = 'EveningStar')
data6 = close[2] > open[2] and cr[2] >= 0.7 and cr[1] < 0.1 and close < open and cr >= 0.7 and close[2] < close[1] and close[2] < open[1] and close[1] > open and open[1] > open and close < close[2] and cu[1] > 3 * cb[1] and cw[1] > 3 * cb[1]
plotshape(mcShow and data6, "Evening Star Doji", shape.arrowdown, location.abovebar, color.red, text = 'EveningStarDoji')
data7 = cr < 0.1 and cu > 3 * cb and cw <= cb
plotshape(mcShow and data7, "Gravestone Doji", shape.arrowdown, location.abovebar, color.red, text = 'GravestoneDoji')
data8 = close < open and cr < 0.3 and cr >= 0.1 and cw >= 2 * cb and cu > 0.25 * cb
plotshape(mcShow and data8, "Hanging Man Red", shape.arrowdown, location.abovebar, color.red, text = 'HangingMan')
data9 = close > open and cr < 0.3 and cr >= 0.1 and cw >= 2 * cb and cu > 0.25 * cb
plotshape(mcShow and data9, "Hanging Man Green", shape.arrowdown, location.abovebar, color.green, text = 'HangingMan')
data10 = close[2] < open[2] and cr[2] >= 0.7 and cr[1] < 0.3 and cr[1] >= 0.1 and close > open and cr >= 0.7 and close[2] > close[1] and close[2] > open[1] and close[1] < open and open[1] < open and close > close[2]
plotshape(mcShow and data10, "Morning Star", shape.arrowup, location.belowbar, color.green, text = 'MorningStar')
data11 = close[2] < open[2] and cr[2] >= 0.7 and cr[1] < 0.1 and close > open and cr >= 0.7 and close[2] > close[1] and close[2] > open[1] and close[1] < open and open[1] < open and close > close[2] and cu[1] > 3 * cb[1] and cw[1] > 3 * cb[1]
plotshape(mcShow and data11, "Morning Star Doji", shape.arrowup, location.belowbar, color.green, text = 'MorningStarDoji')
data12 = close[1] < open[1] and cr[1] >= 0.7 and close > open and cr >= 0.7 and open <= close[1] and close < open[1] and close < ((open[1] + close[1]) / 2)
plotshape(mcShow and data12, "Piercing Pattern", shape.arrowup, location.belowbar, color.green, text = 'PiercingPattern')
data13 = close[1] < open[1] and cr[1] >= 0.7 and cr < 0.3 and cr >= 0.1 and close[1] > close and close[1] > open
plotshape(mcShow and data13, "Raindrop", shape.arrowup, location.belowbar, color.green, text = 'Raindrop')
data14 = close[1] < open[1] and cr[1] >= 0.7 and cr < 0.1 and close[1] > close and close[1] > open and cu > 3 * cb and cw > 3 * cb
plotshape(mcShow and data14, "Raindrop Doji", shape.arrowup, location.belowbar, color.green, text = 'RaindropDoji')
data15 = close < open and cr < 0.3 and cr >= 0.1 and cu >= 2 * cb and cw <= 0.25 * cb
plotshape(mcShow and data15, "Inverted Hammer color.Red", shape.arrowup, location.belowbar, color.green, text = 'InvertedHammer')
data16 = close > open and cr < 0.3 and cr >= 0.1 and cu >= 2 * cb and cw <= 0.25 * cb
plotshape(mcShow and data16, "Inverted Hammer color.Green", shape.arrowup, location.belowbar, color.green, text = 'InvertedHammer')
data17 = close[1] > open[1] and cr[1] >= 0.7 and cr < 0.3 and cr >= 0.1 and close[1] < close and close[1] < open
plotshape(mcShow and data17, "Star", shape.arrowdown, location.abovebar, color.red, text = 'Star')
data18 = close[1] > open[1] and cr[1] >= 0.7 and close < open and cr >= 0.7 and open >= close[1] and close < close[1] and close >= ((open[1] + close[1]) / 2)
plotshape(mcShow and data18, "Bearish Thrusting", shape.arrowdown, location.abovebar, color.red, text = 'BearishThrusting')
data19 = close[1] < open[1] and cr[1] >= 0.7 and close > open and cr >= 0.7 and open <= close[1] and close > close[1] and close <= ((open[1] + close[1]) / 2)
plotshape(mcShow and data19, "Bullish Thrusting Pattern", shape.arrowup, location.belowbar, color.green, text = 'BullishThrusting')
data20 = close[1] < open[1] and cr[1] >= 0.7 and close < open and cr < 0.3 and cr >= 0.1 and math.abs(low / low[1] - 1) < 0.05 and cb < 2 * cw
plotshape(mcShow and data20, "Tweezers Bottom", shape.arrowup, location.belowbar, color.green, text = 'TweezersBottom')
data21 = close[1] > open[1] and cr[1] >= 0.7 and close > open and cr < 0.3 and cr >= 0.1 and math.abs(high / high[1] - 1) < 0.05 and cb[1] < 2 * cu[1]
plotshape(mcShow and data21, "Tweezers Top", shape.arrowdown, location.abovebar, color.red, text = 'TweezersTop')
data22 = close[3] < open[3] and cr[3] >= 0.7 and close[2] > open[2] and cr[2] < 0.3 and cr[2] >= 0.1 and close[1] > open[1] and cr[1] < 0.3 and cr[1] >= 0.1 and close > open and cr >= 0.7 and close[2] > close[1] and close[1] > close[3] and open[2] < close[3] and open[1] < close[3] and close > ((open[3] + close[3]) / 2)
plotshape(mcShow and data22, "Tower Bottom", shape.arrowup, location.belowbar, color.green, text = 'TowerBottom')
data23 = close[3] > open[3] and cr[3] >= 0.7 and close[2] < open[2] and cr[2] < 0.3 and cr[2] >= 0.1 and close[1] < open[1] and cr[1] < 0.3 and cr[1] >= 0.1 and close < open and cr >= 0.7 and close[2] < close[1] and close[1] < close[3] and open[2] > close[3] and open[1] > close[3] and close < ((open[3] + close[3]) / 2)
plotshape(mcShow and data23, "Tower Top", shape.arrowdown, location.abovebar, color.red, text = 'TowerTop')
data24 = close[1] < open[1] and cr[1] < 0.7 and cr[1] >= 0.3 and close > open and cr < 0.7 and cr >= 0.3 and close <= close[1] and close > low[1]
plotshape(mcShow and data24, "Bullish In Neck", shape.arrowup, location.belowbar, color.green, text = 'BullishInNeck')
data25 = close[1] > open[1] and cr[1] < 0.7 and cr[1] >= 0.3 and close < open and cr < 0.7 and cr >= 0.3 and close >= close[1] and close < high[1]
plotshape(mcShow and data25, "Bearish In Neck", shape.arrowdown, location.abovebar, color.red, text = 'BearishInNeck')
data26 = close[1] > open[1] and cr[1] < 0.7 and cr[1] >= 0.3 and close < open and cr < 0.7 and cr >= 0.3 and open <= open[1] and open > low[1]
plotshape(mcShow and data26, "Bullish Separating Lines", shape.arrowup, location.belowbar, color.green, text = 'BullishSeparatingLines')
data27 = close[1] < open[1] and cr[1] < 0.7 and cr[1] >= 0.3 and close > open and cr < 0.7 and cr >= 0.3 and open >= open[1] and open < high[1]
plotshape(mcShow and data27, "Bearish Separating Lines", shape.arrowdown, location.abovebar, color.red, text = 'BearishSeparatingLines')
data28 = close[1] < open[1] and cr[1] >= 0.7 and cr < 0.3 and cr >= 0.1 and high < open[1] and low > close[1]
plotshape(mcShow and data28, "Bullish Harami", shape.arrowup, location.belowbar, color.green, text = 'BullishHarami')
data29 = close[1] > open[1] and cr[1] >= 0.7 and cr < 0.3 and cr >= 0.1 and high < close[1] and low > open[1]
plotshape(mcShow and data29, "Bearish Harami", shape.arrowdown, location.abovebar, color.red, text = 'BearishHarami')
data30 = close[1] < open[1] and cr[1] < 0.3 and cr[1] >= 0.1 and close > open and cr >= 0.7 and high[1] < close and low[1] > open
plotshape(mcShow and data30, "Bullish Engulfing", shape.arrowup, location.belowbar, color.green, text = 'BullishEngulfing')
data31 = close[1] > open[1] and cr[1] < 0.3 and cr[1] >= 0.1 and close < open and cr >= 0.7 and high[1] < open and low[1] > close
plotshape(mcShow and data31, "Bearish Engulfing", shape.arrowdown, location.abovebar, color.red, text = 'BearishEngulfing')
data32 = cr[1] < 0.1 and close > open and cr >= 0.7 and high[1] < close and low[1] > open and cu[1] > 3 * cb[1] and cw[1] <= cb[1]
plotshape(mcShow and data32, "Doji Bullish Engulfing", shape.arrowup, location.belowbar, color.green, text = 'DojiBullishEngulfing')
data33 = cr[1] < 0.1 and close < open and cr >= 0.7 and high[1] < open and low[1] > close and cu[1] > 3 * cb[1] and cw[1] <= cb[1]
plotshape(mcShow and data33, "Doji Bearish Engulfing", shape.arrowdown, location.abovebar, color.red, text = 'DojiBearishEngulfing')

// ---- Bollinger Bands

ma(source, length, _type) =>
    switch _type
        "SMA" => ta.sma(source, length)
        "EMA" => ta.ema(source, length)
        "SMMA (RMA)" => ta.rma(source, length)
        "WMA" => ta.wma(source, length)
        "VWMA" => ta.vwma(source, length)

basis = ma(src, length, maType)
dev = mult * ta.stdev(src, length)
upper = basis + dev
lower = basis - dev
plot(bbShow ? basis : na, "Basis", color=#2962FF, offset = offset)
p1 = plot(bbShow ? upper : na, "Upper", color=#F23645, offset = offset)
p2 = plot(bbShow ? lower : na, "Lower", color=#089981, offset = offset)
fill(p1, p2, title = "Background", color=color.rgb(33, 150, 243, 95))

// ---- UT Bot alerts

var float haClose = na
haClose := (open + high + low + close) / 4

xATR = ta.atr(c)
nLoss = a * xATR

srch = h ? haClose : close

var float xATRTrailingStop = na
if na(xATRTrailingStop[1])
    xATRTrailingStop := srch

if srch > xATRTrailingStop[1] and srch[1] > xATRTrailingStop[1]
    xATRTrailingStop := math.max(xATRTrailingStop[1], srch - nLoss)
else if srch < xATRTrailingStop[1] and srch[1] < xATRTrailingStop[1]
    xATRTrailingStop := math.min(xATRTrailingStop[1], srch + nLoss)
else if srch > xATRTrailingStop[1]
    xATRTrailingStop := srch - nLoss
else
    xATRTrailingStop := srch + nLoss

ema = ta.ema(srch, 1)
above = ta.crossover(ema, xATRTrailingStop)
below = ta.crossover(xATRTrailingStop, ema)

buy = utShow and srch > xATRTrailingStop and above
sell = utShow and srch < xATRTrailingStop and below

barbuy = utShow and utBars and srch > xATRTrailingStop
barsell = utShow and utBars and srch < xATRTrailingStop

plotshape(buy, title="Buy", text='Buy', style=shape.labelup, location=location.belowbar, color=color.green, textcolor=color.white, size=size.tiny)
plotshape(sell, title="Sell", text='Sell', style=shape.labeldown, location=location.abovebar, color=color.red, textcolor=color.white, size=size.tiny)

barcolor(barbuy ? color.green : na)
barcolor(barsell ? color.red : na)

alertcondition(buy, title="UT Long", message="UT Long")
alertcondition(sell, title="UT Short", message="UT Short")

// ---- Trend lines with breaks

var uppers = 0.0
var lowers = 0.0
var slope_phs = 0.0
var slope_pls = 0.0

var backpaintOffset = backpaint ? lengths : 0

n = bar_index
srcs = close

ph = ta.pivothigh(lengths, lengths)
pl = ta.pivotlow(lengths, lengths)

slope = switch calcMethod
    'Atr'    => ta.atr(lengths) / lengths * mults
    'Stdev'  => ta.stdev(srcs,lengths) / lengths * mults
    'Linreg' => math.abs(ta.sma(srcs * n, lengths) - ta.sma(srcs, lengths) * ta.sma(n, lengths)) / ta.variance(n, lengths) / 2 * mults

slope_phs := ph ? slope : slope_phs
slope_pls := pl ? slope : slope_pls

uppers := ph ? ph : uppers - slope_phs
lowers := pl ? pl : lowers + slope_pls

var upos = 0
var dnos = 0
upos := ph ? 0 : close > uppers - slope_phs * lengths ? 1 : upos
dnos := pl ? 0 : close < lowers + slope_pls * lengths ? 1 : dnos

// Created on the first pivot, so a hidden module leaves no line behind.
var line uptl = na
var line dntl = na

if ph and showExt and tlShow
    float uy1 = backpaint ? ph : uppers - slope_phs * lengths
    float uy2 = backpaint ? ph - slope : uppers - slope_phs * (lengths+1)
    if na(uptl)
        uptl := line.new(n-backpaintOffset, uy1, n-backpaintOffset+1, uy2, color = upCss, style = line.style_dashed, extend = extend.right)
    else
        uptl.set_xy1(n-backpaintOffset, uy1)
        uptl.set_xy2(n-backpaintOffset+1, uy2)

if pl and showExt and tlShow
    float dy1 = backpaint ? pl : lowers + slope_pls * lengths
    float dy2 = backpaint ? pl + slope : lowers + slope_pls * (lengths+1)
    if na(dntl)
        dntl := line.new(n-backpaintOffset, dy1, n-backpaintOffset+1, dy2, color = dnCss, style = line.style_dashed, extend = extend.right)
    else
        dntl.set_xy1(n-backpaintOffset, dy1)
        dntl.set_xy2(n-backpaintOffset+1, dy2)

// engine: no per-bar na colour, so the pivot bar is skipped with a na value
plot(not tlShow or ph ? na : backpaint ? uppers : uppers - slope_phs * lengths, 'Uppers', color = upCss, offset = -backpaintOffset)
plot(not tlShow or pl ? na : backpaint ? lowers : lowers + slope_pls * lengths, 'Lowers', color = dnCss, offset = -backpaintOffset)

upBreak = tlShow and upos > upos[1]
dnBreak = tlShow and dnos > dnos[1]

plotshape(upBreak ? low : na, "Uppers Break"
  , shape.labelup
  , location.absolute
  , upCss
  , text = "B"
  , textcolor = color.white
  , size = size.tiny)

plotshape(dnBreak ? high : na, "Lowers Break"
  , shape.labeldown
  , location.absolute
  , dnCss
  , text = "B"
  , textcolor = color.white
  , size = size.tiny)

alertcondition(upBreak, 'Upward Breakout', 'Price broke the down-trendline upward')
alertcondition(dnBreak, 'Downward Breakout', 'Price broke the up-trendline downward')

// ---- Smart Money Concepts (rules from the "Smart Money Concepts & ICT Killzones" example)

int BULLISH = 1
int BEARISH = -1
color SMC_BULL = #089981
color SMC_BEAR = #F23645

type OrderBlock
    box zone
    float top
    float bottom

type FairValueGap
    box zone
    float top
    float bottom

var array<OrderBlock> bullOBs = array.new<OrderBlock>()
var array<OrderBlock> bearOBs = array.new<OrderBlock>()
var array<FairValueGap> bullFVGs = array.new<FairValueGap>()
var array<FairValueGap> bearFVGs = array.new<FairValueGap>()

var int intTrend = 0
var int swTrend = 0
var float intHigh = na
var float intLow = na
var int intHighBar = na
var int intLowBar = na
var bool intHighBroken = false
var bool intLowBroken = false
var float swHigh = na
var float swLow = na
var int swHighBar = na
var int swLowBar = na
var bool swHighBroken = false
var bool swLowBroken = false
var float prevSwHigh = na
var float prevSwLow = na

f_smcStructure(int pivotBar, float price, string txt, color col, bool bullish, bool internal) =>
    line.new(pivotBar, price, bar_index, price, xloc = xloc.bar_index, color = col, style = internal ? line.style_dashed : line.style_solid, width = internal ? 1 : 2)
    label.new(math.floor((pivotBar + bar_index) / 2), price, txt, xloc = xloc.bar_index, color = color.new(color.white, 100), textcolor = col, style = bullish ? label.style_label_down : label.style_label_up, size = internal ? size.tiny : size.small)

f_smcSwingLabel(int pivotBar, float price, string txt, bool bullish) =>
    label.new(pivotBar, price, txt, xloc = xloc.bar_index, color = color.new(color.white, 100), textcolor = bullish ? SMC_BULL : SMC_BEAR, style = bullish ? label.style_label_up : label.style_label_down, size = size.tiny)

f_smcAddOB(array<OrderBlock> blocks, float top, float bottom, color col) =>
    if not na(top) and not na(bottom) and top > bottom
        box zone = box.new(left = bar_index, top = top, right = bar_index + 1, bottom = bottom, xloc = xloc.bar_index, bgcolor = col, border_color = color.new(col, 0), extend = extend.right)
        blocks.unshift(OrderBlock.new(zone, top, bottom))
        while blocks.size() > smcMaxOB
            OrderBlock old = blocks.pop()
            box.delete(old.zone)

f_smcFindOB(bool bullish, int len) =>
    float resultTop = na
    float resultBottom = na
    bool found = false
    for i = 1 to len
        if not found and (bullish ? close[i] < open[i] : close[i] > open[i])
            resultTop := high[i]
            resultBottom := low[i]
            found := true
    [resultTop, resultBottom]

f_smcUpdateOBs(array<OrderBlock> blocks, bool bullish) =>
    int index = blocks.size() - 1
    while index >= 0
        OrderBlock ob = blocks.get(index)
        float price = smcOBMit == "Close" ? close : bullish ? low : high
        if bullish ? price < ob.bottom : price > ob.top
            box.delete(ob.zone)
            blocks.remove(index)
        index -= 1

f_smcAddFVG(array<FairValueGap> gaps, float top, float bottom, color col) =>
    if not na(top) and not na(bottom) and top > bottom
        box zone = box.new(left = bar_index - 2, top = top, right = bar_index + smcFVGExt, bottom = bottom, xloc = xloc.bar_index, bgcolor = col, border_color = color.new(col, 0))
        gaps.unshift(FairValueGap.new(zone, top, bottom))
        while gaps.size() > smcMaxFVG
            FairValueGap old = gaps.pop()
            box.delete(old.zone)

f_smcUpdateFVGs(array<FairValueGap> gaps, bool bullish) =>
    int index = gaps.size() - 1
    while index >= 0
        FairValueGap gap = gaps.get(index)
        if (bullish ? low <= gap.bottom : high >= gap.top) and smcFVGRemove
            box.delete(gap.zone)
            gaps.remove(index)
        else
            box.set_right(gap.zone, bar_index + smcFVGExt)
        index -= 1

float intPH = ta.pivothigh(high, smcIntLen, smcIntLen)
float intPL = ta.pivotlow(low, smcIntLen, smcIntLen)
float swPH = ta.pivothigh(high, smcSwLen, smcSwLen)
float swPL = ta.pivotlow(low, smcSwLen, smcSwLen)

if not na(intPH)
    intHigh := intPH
    intHighBar := bar_index - smcIntLen
    intHighBroken := false

if not na(intPL)
    intLow := intPL
    intLowBar := bar_index - smcIntLen
    intLowBroken := false

if not na(swPH)
    prevSwHigh := swHigh
    swHigh := swPH
    swHighBar := bar_index - smcSwLen
    swHighBroken := false
    if smcShow and smcSwing and smcSwLabels and not na(prevSwHigh)
        f_smcSwingLabel(swHighBar, swHigh, swHigh > prevSwHigh ? "HH" : "LH", false)

if not na(swPL)
    prevSwLow := swLow
    swLow := swPL
    swLowBar := bar_index - smcSwLen
    swLowBroken := false
    if smcShow and smcSwing and smcSwLabels and not na(prevSwLow)
        f_smcSwingLabel(swLowBar, swLow, swLow > prevSwLow ? "HL" : "LL", true)

bool smcConfirmed = smcConfirm ? barstate.isconfirmed : true

bool intBullBreak = smcShow and smcInternal and smcConfirmed and not na(intHigh) and close > intHigh and not intHighBroken
bool intBearBreak = smcShow and smcInternal and smcConfirmed and not na(intLow) and close < intLow and not intLowBroken
bool intBullCHoCH = intBullBreak and intTrend == BEARISH
bool intBullBOS = intBullBreak and intTrend != BEARISH
bool intBearCHoCH = intBearBreak and intTrend == BULLISH
bool intBearBOS = intBearBreak and intTrend != BULLISH

if intBullBreak
    intHighBroken := true
    intTrend := BULLISH
    f_smcStructure(intHighBar, intHigh, intBullCHoCH ? "CHoCH" : "BOS", SMC_BULL, true, true)

if intBearBreak
    intLowBroken := true
    intTrend := BEARISH
    f_smcStructure(intLowBar, intLow, intBearCHoCH ? "CHoCH" : "BOS", SMC_BEAR, false, true)

bool swBullBreak = smcShow and smcSwing and smcConfirmed and not na(swHigh) and close > swHigh and not swHighBroken
bool swBearBreak = smcShow and smcSwing and smcConfirmed and not na(swLow) and close < swLow and not swLowBroken
bool swBullCHoCH = swBullBreak and swTrend == BEARISH
bool swBullBOS = swBullBreak and swTrend != BEARISH
bool swBearCHoCH = swBearBreak and swTrend == BULLISH
bool swBearBOS = swBearBreak and swTrend != BULLISH

if swBullBreak
    swHighBroken := true
    swTrend := BULLISH
    f_smcStructure(swHighBar, swHigh, swBullCHoCH ? "CHoCH" : "BOS", SMC_BULL, true, false)
    if smcOB
        [obTop, obBottom] = f_smcFindOB(true, smcOBLook)
        f_smcAddOB(bullOBs, obTop, obBottom, smcBullOBCol)

if swBearBreak
    swLowBroken := true
    swTrend := BEARISH
    f_smcStructure(swLowBar, swLow, swBearCHoCH ? "CHoCH" : "BOS", SMC_BEAR, false, false)
    if smcOB
        [obTop, obBottom] = f_smcFindOB(false, smcOBLook)
        f_smcAddOB(bearOBs, obTop, obBottom, smcBearOBCol)

f_smcUpdateOBs(bullOBs, true)
f_smcUpdateOBs(bearOBs, false)

bool bullFVG = smcShow and smcFVG and smcConfirmed and low > high[2] and close[1] > open[1]
bool bearFVG = smcShow and smcFVG and smcConfirmed and high < low[2] and close[1] < open[1]

if bullFVG
    f_smcAddFVG(bullFVGs, low, high[2], smcBullFVGCol)

if bearFVG
    f_smcAddFVG(bearFVGs, low[2], high, smcBearFVGCol)

f_smcUpdateFVGs(bullFVGs, true)
f_smcUpdateFVGs(bearFVGs, false)

alertcondition(intBullBOS or swBullBOS, "SMC Bullish BOS", "Bullish break of structure")
alertcondition(intBullCHoCH or swBullCHoCH, "SMC Bullish CHoCH", "Bullish change of character")
alertcondition(intBearBOS or swBearBOS, "SMC Bearish BOS", "Bearish break of structure")
alertcondition(intBearCHoCH or swBearCHoCH, "SMC Bearish CHoCH", "Bearish change of character")
alertcondition(bullFVG, "SMC Bullish FVG", "Bullish fair value gap")
alertcondition(bearFVG, "SMC Bearish FVG", "Bearish fair value gap")

// ---- ICT Killzones (session boxes from the session's high to low)

type Killzone
    string title
    box activeBox
    float hi
    float lo
    array<box> history

var Killzone kzAsia = Killzone.new("Asia", na, na, na, array.new_box())
var Killzone kzLon = Killzone.new("London open", na, na, na, array.new_box())
var Killzone kzAm = Killzone.new("NY AM", na, na, na, array.new_box())
var Killzone kzPm = Killzone.new("NY PM", na, na, na, array.new_box())
var Killzone kzLc = Killzone.new("London close", na, na, na, array.new_box())

// New York UTC offset (minutes): daylight saving from the 2nd Sunday of March 07:00 UTC to the 1st Sunday of November 06:00 UTC.
f_nyOffset() =>
    int sunday = dayofmonth - (dayofweek - 1)
    bool dst = month > 3 and month < 11
    if month == 3
        dst := dayofweek == 1 and dayofmonth >= 8 and dayofmonth <= 14 ? hour >= 7 : sunday >= 8
    if month == 11
        dst := dayofweek == 1 and dayofmonth <= 7 ? hour < 6 : sunday < 1
    dst ? -240 : -300

f_sessMinutes(string hhmm) =>
    str.tonumber(str.substring(hhmm, 0, 2)) * 60 + str.tonumber(str.substring(hhmm, 2, 4))

// Sessions are "HHMM-HHMM" in the chosen timezone, read once (var); overnight ones wrap past midnight.
f_sessStart(string sess) =>
    f_sessMinutes(str.substring(sess, 0, 4))

f_sessEnd(string sess) =>
    f_sessMinutes(str.substring(sess, 5, 9))

f_inSess(float startMin, float endMin, float localMin) =>
    startMin < endMin ? localMin >= startMin and localMin < endMin : startMin == endMin ? true : localMin >= startMin or localMin < endMin

f_killzone(Killzone kz, bool active, bool wasActive, color col) =>
    if active and not wasActive
        kz.hi := high
        kz.lo := low
        kz.activeBox := box.new(left = bar_index, top = high, right = bar_index, bottom = low, xloc = xloc.bar_index, bgcolor = color.new(col, 85), border_color = color.new(col, 40), text = kzText ? kz.title : "", text_color = color.new(col, 0))
    else if active and not na(kz.activeBox)
        kz.hi := math.max(kz.hi, high)
        kz.lo := math.min(kz.lo, low)
        box.set_right(kz.activeBox, bar_index)
        box.set_top(kz.activeBox, kz.hi)
        box.set_bottom(kz.activeBox, kz.lo)
    if not active and wasActive and not na(kz.activeBox)
        kz.history.unshift(kz.activeBox)
        kz.activeBox := na
        while kz.history.size() > kzKeep
            box.delete(kz.history.pop())

float kzMin = kzShow ? ((hour * 60 + minute + (kzTz == "UTC" ? 0 : f_nyOffset())) % 1440 + 1440) % 1440 : 0

var float kzAsiaS = f_sessStart(kzAsiaSess)
var float kzAsiaE = f_sessEnd(kzAsiaSess)
bool kzAsiaAct = kzShow and kzAsiaOn and f_inSess(kzAsiaS, kzAsiaE, kzMin)
var float kzLonS = f_sessStart(kzLonSess)
var float kzLonE = f_sessEnd(kzLonSess)
bool kzLonAct = kzShow and kzLonOn and f_inSess(kzLonS, kzLonE, kzMin)
var float kzAmS = f_sessStart(kzAmSess)
var float kzAmE = f_sessEnd(kzAmSess)
bool kzAmAct = kzShow and kzAmOn and f_inSess(kzAmS, kzAmE, kzMin)
var float kzPmS = f_sessStart(kzPmSess)
var float kzPmE = f_sessEnd(kzPmSess)
bool kzPmAct = kzShow and kzPmOn and f_inSess(kzPmS, kzPmE, kzMin)
var float kzLcS = f_sessStart(kzLcSess)
var float kzLcE = f_sessEnd(kzLcSess)
bool kzLcAct = kzShow and kzLcOn and f_inSess(kzLcS, kzLcE, kzMin)

f_killzone(kzAsia, kzAsiaAct, kzAsiaAct[1], kzAsiaCol)
f_killzone(kzLon, kzLonAct, kzLonAct[1], kzLonCol)
f_killzone(kzAm, kzAmAct, kzAmAct[1], kzAmCol)
f_killzone(kzPm, kzPmAct, kzPmAct[1], kzPmCol)
f_killzone(kzLc, kzLcAct, kzLcAct[1], kzLcCol)`,
  },
  {
    id: 'tv_tenup_sr',
    name: 'TenUp Bots S R',
    group: 'TradingView · My scripts',
    script: `//@version=5
// From your TradingView "My scripts": "TenUp Bots S R" (Pine v3), ported to this engine's v5 subset.
// Each level is the highest high / lowest low over Sensitivity x N bars, drawn as a horizontal
// line at its current value (the original used offset=-9999 + trackprice for the same effect).
indicator("TenUp Bots S R", overlay=true)

a = input.int(10, "Sensitivity", minval=1, maxval=9999)
d = input.int(85, "Transparency", minval=1, maxval=100)
b = #00ff66
c = #ffcc00
resCol = color.new(b, d)
supCol = color.new(c, d)

level(v, col) =>
    if barstate.islast and not na(v)
        line.new(bar_index - 200, v, bar_index + 20, v, color=col, width=2, extend=extend.right)

level(ta.highest(high, a*1), resCol)
level(ta.lowest(low, a*1), supCol)
level(ta.highest(high, a*2), resCol)
level(ta.lowest(low, a*2), supCol)
level(ta.highest(high, a*3), resCol)
level(ta.lowest(low, a*3), supCol)
level(ta.highest(high, a*4), resCol)
level(ta.lowest(low, a*4), supCol)
level(ta.highest(high, a*5), resCol)
level(ta.lowest(low, a*5), supCol)
level(ta.highest(high, a*6), resCol)
level(ta.lowest(low, a*6), supCol)
level(ta.highest(high, a*7), resCol)
level(ta.lowest(low, a*7), supCol)
level(ta.highest(high, a*8), resCol)
level(ta.lowest(low, a*8), supCol)
level(ta.highest(high, a*9), resCol)
level(ta.lowest(low, a*9), supCol)
level(ta.highest(high, a*10), resCol)
level(ta.lowest(low, a*10), supCol)
level(ta.highest(high, a*15), resCol)
level(ta.lowest(low, a*15), supCol)
level(ta.highest(high, a*20), resCol)
level(ta.lowest(low, a*20), supCol)
level(ta.highest(high, a*25), resCol)
level(ta.lowest(low, a*25), supCol)
level(ta.highest(high, a*30), resCol)
level(ta.lowest(low, a*30), supCol)
level(ta.highest(high, a*35), resCol)
level(ta.lowest(low, a*35), supCol)
level(ta.highest(high, a*40), resCol)
level(ta.lowest(low, a*40), supCol)
level(ta.highest(high, a*45), resCol)
level(ta.lowest(low, a*45), supCol)
level(ta.highest(high, a*50), resCol)
level(ta.lowest(low, a*50), supCol)
level(ta.highest(high, a*75), resCol)
level(ta.lowest(low, a*75), supCol)
level(ta.highest(high, a*100), resCol)
level(ta.lowest(low, a*100), supCol)
level(ta.highest(high, a*150), resCol)
level(ta.lowest(low, a*150), supCol)
level(ta.highest(high, a*200), resCol)
level(ta.lowest(low, a*200), supCol)
level(ta.highest(high, a*250), resCol)
level(ta.lowest(low, a*250), supCol)
level(ta.highest(high, a*300), resCol)
level(ta.lowest(low, a*300), supCol)
level(ta.highest(high, a*350), resCol)
level(ta.lowest(low, a*350), supCol)
level(ta.highest(high, a*400), resCol)
level(ta.lowest(low, a*400), supCol)
level(ta.highest(high, a*450), resCol)
level(ta.lowest(low, a*450), supCol)
level(ta.highest(high, a*500), resCol)
level(ta.lowest(low, a*500), supCol)
level(ta.highest(high, a*750), resCol)
level(ta.lowest(low, a*750), supCol)
level(ta.highest(high, a*1000), resCol)
level(ta.lowest(low, a*1000), supCol)
level(ta.highest(high, a*1250), resCol)
level(ta.lowest(low, a*1250), supCol)
level(ta.highest(high, a*1500), resCol)
level(ta.lowest(low, a*1500), supCol)`,
  },
  {
    id: 'tv_tenup_sr_mas',
    name: 'TenUp Bots S R + MAs',
    group: 'TradingView · My scripts',
    script: `//@version=5
// This Pine Script code is subject to the terms of the Mozilla Public License 2.0 at https://mozilla.org/MPL/2.0/
// (c) Mr_Crystal
// From your TradingView "My scripts": "TenUp Bots S R + MAs" (Pine v3), ported to this engine's v5 subset.
// S/R levels are the highest high / lowest low over Sensitivity x N bars, drawn as horizontal lines at
// their current value (the original used offset=-9999 + trackprice); the moving averages are plotted as is.
indicator("TenUp Bots S R + MAs", overlay=true)

a = input.int(10, "Sensitivity", minval=1, maxval=9999)
d = input.int(85, "Transparency", minval=1, maxval=100)
resCol = color.new(#FF0000, d)
supCol = color.new(#0000FF, d)

level(v, col) =>
    if barstate.islast and not na(v)
        line.new(bar_index - 200, v, bar_index + 20, v, color=col, width=2, extend=extend.right)

level(ta.highest(high, a*1), resCol)
level(ta.lowest(low, a*1), supCol)
level(ta.highest(high, a*2), resCol)
level(ta.lowest(low, a*2), supCol)
level(ta.highest(high, a*3), resCol)
level(ta.lowest(low, a*3), supCol)
level(ta.highest(high, a*4), resCol)
level(ta.lowest(low, a*4), supCol)
level(ta.highest(high, a*5), resCol)
level(ta.lowest(low, a*5), supCol)
level(ta.highest(high, a*6), resCol)
level(ta.lowest(low, a*6), supCol)
level(ta.highest(high, a*7), resCol)
level(ta.lowest(low, a*7), supCol)
level(ta.highest(high, a*8), resCol)
level(ta.lowest(low, a*8), supCol)
level(ta.highest(high, a*9), resCol)
level(ta.lowest(low, a*9), supCol)
level(ta.highest(high, a*10), resCol)
level(ta.lowest(low, a*10), supCol)
level(ta.highest(high, a*15), resCol)
level(ta.lowest(low, a*15), supCol)
level(ta.highest(high, a*20), resCol)
level(ta.lowest(low, a*20), supCol)
level(ta.highest(high, a*25), resCol)
level(ta.lowest(low, a*25), supCol)
level(ta.highest(high, a*30), resCol)
level(ta.lowest(low, a*30), supCol)
level(ta.highest(high, a*35), resCol)
level(ta.lowest(low, a*35), supCol)
level(ta.highest(high, a*40), resCol)
level(ta.lowest(low, a*40), supCol)
level(ta.highest(high, a*45), resCol)
level(ta.lowest(low, a*45), supCol)
level(ta.highest(high, a*50), resCol)
level(ta.lowest(low, a*50), supCol)
level(ta.highest(high, a*75), resCol)
level(ta.lowest(low, a*75), supCol)
level(ta.highest(high, a*100), resCol)
level(ta.lowest(low, a*100), supCol)
level(ta.highest(high, a*150), resCol)
level(ta.lowest(low, a*150), supCol)
level(ta.highest(high, a*200), resCol)
level(ta.lowest(low, a*200), supCol)
level(ta.highest(high, a*250), resCol)
level(ta.lowest(low, a*250), supCol)
level(ta.highest(high, a*300), resCol)
level(ta.lowest(low, a*300), supCol)
level(ta.highest(high, a*350), resCol)
level(ta.lowest(low, a*350), supCol)
level(ta.highest(high, a*400), resCol)
level(ta.lowest(low, a*400), supCol)
level(ta.highest(high, a*450), resCol)
level(ta.lowest(low, a*450), supCol)
level(ta.highest(high, a*500), resCol)
level(ta.lowest(low, a*500), supCol)
level(ta.highest(high, a*750), resCol)
level(ta.lowest(low, a*750), supCol)

// Moving averages
plot(ta.sma(close, 50), "MA 50", color=#FFFF00, linewidth=2)
plot(ta.sma(close, 25), "MA 25", color=#d810d8, linewidth=1)
plot(ta.sma(close, 200), "MA 200", color=#5b05ed, linewidth=3)
plot(ta.ema(close, 20), "EMA 20", color=#00FF00, linewidth=1)
plot(ta.ema(close, 99), "EMA 99", color=#800000, linewidth=1)`,
  },
  {
    id: 'tv_tenup_sr_dynamic_mas',
    name: 'TenUp Bots S R with Dynamic MAs',
    group: 'TradingView · My scripts',
    script: `//@version=5
// This Pine Script code is subject to the terms of the Mozilla Public License 2.0 at https://mozilla.org/MPL/2.0/
// (c) Mr_Crystal
// From your TradingView "My scripts": "TenUp Bots S R with Dynamic MAs (Fixed)" (Pine v3), ported to
// this engine's v5 subset. The moving-average set follows the chart timeframe (scalp / intraday /
// swing / long). S/R levels are the highest high / lowest low over Sensitivity x N bars, drawn as
// horizontal lines at their current value (the original used offset=-9999 + trackprice).
indicator("TenUp Bots S R with Dynamic MAs", overlay=true)

// Timeframe detection (timeframe.period: minutes as a number, or D / W / M)
tf = timeframe.period
useScalp = tf == "1" or tf == "3" or tf == "5"
useIntra = tf == "15" or tf == "30"
useSwing = tf == "60" or tf == "120" or tf == "240"
useLong = tf == "D" or tf == "W" or tf == "M"

// Scalping MAs (1m, 3m, 5m)
ema_s1 = ta.ema(close, 9)
ema_s2 = ta.ema(close, 21)
ema_s3 = ta.ema(close, 200)
// Intraday MAs (15m, 30m)
ema_i1 = ta.ema(close, 20)
sma_i2 = ta.sma(close, 50)
ema_i3 = ta.ema(close, 200)
// Swing MAs (1h, 2h, 4h)
ema_sw1 = ta.ema(close, 21)
sma_sw2 = ta.sma(close, 100)
sma_sw3 = ta.sma(close, 200)
// Long-term MAs (D, W, M)
sma_l1 = ta.sma(close, 50)
sma_l2 = ta.sma(close, 100)
sma_l3 = ta.sma(close, 200)

a = input.int(10, "Sensitivity", minval=1, maxval=9999)
d = input.int(85, "Transparency", minval=1, maxval=100)
resCol = color.new(#FF0000, d)
supCol = color.new(#0000FF, d)

// Candlestick patterns: five-bar tower top / bottom with a strong middle candle
towerTop = high[4] < high[3] and high[3] < high[2] and high[2] > high[1] and high[1] > high and close[4] < close[3] and close[3] < close[2] and close[2] > close[1] and close[1] > close and math.abs(close[2] - open[2]) > (high[2] - low[2]) * 0.6
towerBottom = low[4] > low[3] and low[3] > low[2] and low[2] < low[1] and low[1] < low and close[4] > close[3] and close[3] > close[2] and close[2] < close[1] and close[1] < close and math.abs(close[2] - open[2]) > (high[2] - low[2]) * 0.6
plotshape(towerTop, "Tower Top", style=shape.triangledown, location=location.abovebar, color=color.red, size=size.small)
plotshape(towerBottom, "Tower Bottom", style=shape.triangleup, location=location.belowbar, color=color.green, size=size.small)

// Conditional plotting: only the set for this timeframe shows
plot(useScalp ? ema_s1 : na, "EMA 9", color=#FFA500, linewidth=1)
plot(useScalp ? ema_s2 : na, "EMA 21", color=#00FF00, linewidth=2)
plot(useScalp ? ema_s3 : na, "EMA 200", color=#FF0000, linewidth=3)
plot(useIntra ? ema_i1 : na, "EMA 20", color=#00FFAA, linewidth=1)
plot(useIntra ? sma_i2 : na, "SMA 50", color=#AA00FF, linewidth=2)
plot(useIntra ? ema_i3 : na, "EMA 200", color=#FF0000, linewidth=3)
plot(useSwing ? ema_sw1 : na, "EMA 21", color=#00ff2a, linewidth=1)
plot(useSwing ? sma_sw2 : na, "SMA 100", color=#8888FF, linewidth=2)
plot(useSwing ? sma_sw3 : na, "SMA 200", color=#FF00AA, linewidth=3)
plot(useLong ? sma_l1 : na, "SMA 50", color=#AAAA00, linewidth=1)
plot(useLong ? sma_l2 : na, "SMA 100", color=#5500FF, linewidth=2)
plot(useLong ? sma_l3 : na, "SMA 200", color=#AA0000, linewidth=3)

level(v, col) =>
    if barstate.islast and not na(v)
        line.new(bar_index - 200, v, bar_index + 20, v, color=col, width=2, extend=extend.right)
level(ta.highest(high, a*1), resCol)
level(ta.lowest(low, a*1), supCol)
level(ta.highest(high, a*2), resCol)
level(ta.lowest(low, a*2), supCol)
level(ta.highest(high, a*3), resCol)
level(ta.lowest(low, a*3), supCol)
level(ta.highest(high, a*4), resCol)
level(ta.lowest(low, a*4), supCol)
level(ta.highest(high, a*5), resCol)
level(ta.lowest(low, a*5), supCol)
level(ta.highest(high, a*6), resCol)
level(ta.lowest(low, a*6), supCol)
level(ta.highest(high, a*7), resCol)
level(ta.lowest(low, a*7), supCol)
level(ta.highest(high, a*8), resCol)
level(ta.lowest(low, a*8), supCol)
level(ta.highest(high, a*9), resCol)
level(ta.lowest(low, a*9), supCol)
level(ta.highest(high, a*10), resCol)
level(ta.lowest(low, a*10), supCol)
level(ta.highest(high, a*15), resCol)
level(ta.lowest(low, a*15), supCol)
level(ta.highest(high, a*20), resCol)
level(ta.lowest(low, a*20), supCol)
level(ta.highest(high, a*25), resCol)
level(ta.lowest(low, a*25), supCol)
level(ta.highest(high, a*30), resCol)
level(ta.lowest(low, a*30), supCol)
level(ta.highest(high, a*35), resCol)
level(ta.lowest(low, a*35), supCol)
level(ta.highest(high, a*40), resCol)
level(ta.lowest(low, a*40), supCol)
level(ta.highest(high, a*45), resCol)
level(ta.lowest(low, a*45), supCol)
level(ta.highest(high, a*50), resCol)
level(ta.lowest(low, a*50), supCol)
level(ta.highest(high, a*75), resCol)
level(ta.lowest(low, a*75), supCol)
level(ta.highest(high, a*100), resCol)
level(ta.lowest(low, a*100), supCol)
level(ta.highest(high, a*150), resCol)
level(ta.lowest(low, a*150), supCol)
level(ta.highest(high, a*200), resCol)
level(ta.lowest(low, a*200), supCol)
level(ta.highest(high, a*250), resCol)
level(ta.lowest(low, a*250), supCol)
level(ta.highest(high, a*300), resCol)
level(ta.lowest(low, a*300), supCol)
level(ta.highest(high, a*350), resCol)
level(ta.lowest(low, a*350), supCol)`,
  },
  {
    id: 'tv_smc_ict_killzones',
    name: 'Smart Money Concepts & ICT Killzones',
    group: 'TradingView · My scripts',
    script: `//@version=5
// Smart Money Concepts & ICT Killzones -- ported from the owner's TradingView
// script "Advanced SMC & ICT Killzones" (My scripts, Pine v5) to this project's
// Pine interpreter. Behaviour, inputs and groups are kept; changes for this engine:
//  * line.all.last() / label.all.last() (Display Mode "Present") are not available:
//    the last structure line/label are kept in own var references instead.
//  * Sessions: the engine has no timezone-aware sessions (hour/minute are UTC), so
//    "Killzone Timezone" is mapped to a fixed UTC offset (America/New_York = UTC-5,
//    no daylight-saving) and the session strings are tested against the shifted
//    UTC clock in f_inSession below.
//  * active[1] inside f_manageKillzone: the previous-bar state is computed at
//    global scope and passed in as a parameter.
//  * The inline session / colour inputs had empty titles; they are titled here
//    because this engine keys inputs by their title.
//  * The source file was cut off inside the Premium/Discount block; the zone update,
//    the killzone calls, HTF levels, candle colouring and alerts were completed from
//    the inputs the script already declared.
indicator(
     "Smart Money Concepts & ICT Killzones",
     "SMC ICT",
     overlay = true,
     max_labels_count = 500,
     max_lines_count = 500,
     max_boxes_count = 500
)

// CONSTANTS

string GROUP_SMC       = "01. Smart Money Concepts"
string GROUP_INTERNAL  = "02. Internal Structure"
string GROUP_SWING     = "03. Swing Structure"
string GROUP_OB        = "04. Order Blocks"
string GROUP_FVG       = "05. Fair Value Gaps"
string GROUP_EQUAL     = "06. Equal Highs / Lows"
string GROUP_ZONES     = "07. Premium / Discount Zones"
string GROUP_KZ        = "08. ICT Killzones"
string GROUP_LEVELS    = "09. HTF Levels"
string GROUP_ALERTS    = "10. Alerts"

int BULLISH = 1
int BEARISH = -1

color GREEN = #089981
color RED   = #F23645
color BLUE  = #2157F3
color GRAY  = #878B94

// INPUTS

string displayMode = input.string("Historical", "Display Mode", options = ["Historical", "Present"], group = GROUP_SMC)
string colorMode = input.string("Colored", "Color Theme", options = ["Colored", "Monochrome"], group = GROUP_SMC)
bool colorCandles = input.bool(false, "Color Candles According To Trend", group = GROUP_SMC)

bool confirmOnClose = input.bool(true, "Confirm Signals On Bar Close", tooltip = "Prevents intrabar structure alerts.", group = GROUP_ALERTS)

bool showInternal = input.bool(true, "Show Internal Structure", group = GROUP_INTERNAL)
int internalLength = input.int(3, "Internal Pivot Length", minval = 1, maxval = 20, group = GROUP_INTERNAL)
string internalBullFilter = input.string("All", "Internal Bullish Signals", options = ["All", "BOS", "CHoCH"], group = GROUP_INTERNAL)
string internalBearFilter = input.string("All", "Internal Bearish Signals", options = ["All", "BOS", "CHoCH"], group = GROUP_INTERNAL)

bool showSwing = input.bool(true, "Show Swing Structure", group = GROUP_SWING)
int swingLength = input.int(20, "Swing Pivot Length", minval = 2, maxval = 100, group = GROUP_SWING)
string swingBullFilter = input.string("All", "Swing Bullish Signals", options = ["All", "BOS", "CHoCH"], group = GROUP_SWING)
string swingBearFilter = input.string("All", "Swing Bearish Signals", options = ["All", "BOS", "CHoCH"], group = GROUP_SWING)
bool showSwingLabels = input.bool(true, "Show HH, HL, LH, LL Labels", group = GROUP_SWING)

int maxOrderBlocks = input.int(10, "Maximum Order Blocks Per Direction", minval = 1, maxval = 50, group = GROUP_OB)
int orderBlockLookback = input.int(12, "Order Block Search Length", minval = 2, maxval = 50, group = GROUP_OB)
bool showInternalOB = input.bool(true, "Show Internal Order Blocks", group = GROUP_OB)
bool showSwingOB = input.bool(true, "Show Swing Order Blocks", group = GROUP_OB)
string obMitigation = input.string("Wick", "Order Block Mitigation", options = ["Wick", "Close"], group = GROUP_OB)
color internalBullOBColor = input.color(color.new(#3179F5, 82), "Internal Bullish OB", group = GROUP_OB)
color internalBearOBColor = input.color(color.new(#F77C80, 82), "Internal Bearish OB", group = GROUP_OB)
color swingBullOBColor = input.color(color.new(#1848CC, 82), "Swing Bullish OB", group = GROUP_OB)
color swingBearOBColor = input.color(color.new(#B22833, 82), "Swing Bearish OB", group = GROUP_OB)

bool showFVG = input.bool(true, "Show Fair Value Gaps", group = GROUP_FVG)
int maxFVGs = input.int(30, "Maximum FVGs", minval = 1, maxval = 100, group = GROUP_FVG)
int fvgExtension = input.int(30, "FVG Extension Bars", minval = 1, maxval = 500, group = GROUP_FVG)
bool removeFilledFVG = input.bool(true, "Remove Filled FVGs", group = GROUP_FVG)
color bullishFVGColor = input.color(color.new(#00FF68, 78), "Bullish FVG", group = GROUP_FVG)
color bearishFVGColor = input.color(color.new(#FF0008, 78), "Bearish FVG", group = GROUP_FVG)

bool showEqualLevels = input.bool(true, "Show Equal Highs / Lows", group = GROUP_EQUAL)
int equalLength = input.int(3, "Confirmation Length", minval = 1, maxval = 20, group = GROUP_EQUAL)
float equalThreshold = input.float(0.10, "ATR Threshold", minval = 0.01, maxval = 1.00, step = 0.01, group = GROUP_EQUAL)

bool showZones = input.bool(false, "Show Premium / Discount Zones", group = GROUP_ZONES)
color premiumColor = input.color(color.new(RED, 88), "Premium Zone", group = GROUP_ZONES)
color equilibriumColor = input.color(color.new(GRAY, 88), "Equilibrium Zone", group = GROUP_ZONES)
color discountColor = input.color(color.new(GREEN, 88), "Discount Zone", group = GROUP_ZONES)

bool showKillzones = input.bool(true, "Show Killzone Boxes", group = GROUP_KZ)
bool showKillzoneLevels = input.bool(true, "Show Killzone High/Low", group = GROUP_KZ)
bool showKillzoneText = input.bool(true, "Show Killzone Text", group = GROUP_KZ)
int maxKillzoneHistory = input.int(5, "Killzone History", minval = 1, maxval = 20, group = GROUP_KZ)

// Engine note: mapped to a fixed UTC offset in f_tzOffsetMinutes (no DST).
string killzoneTimezone = input.string("America/New_York", "Killzone Timezone", options = ["America/New_York", "Etc/UTC", "GMT+0", "GMT+1", "GMT+2", "GMT+3", "GMT+4", "GMT+5", "GMT+5:30", "GMT+6", "GMT+7", "GMT+8", "GMT+9", "GMT+10", "GMT+11", "GMT+12"], group = GROUP_KZ)

// Engine note: the original inline inputs had empty titles; titled here.
bool useAsia = input.bool(true, "Asia", inline = "ASIA", group = GROUP_KZ)
string asiaSession = input.session("2000-0000", "Asia Session", inline = "ASIA", group = GROUP_KZ)
color asiaColor = input.color(color.blue, "Asia Color", inline = "ASIA", group = GROUP_KZ)

bool useLondon = input.bool(true, "London", inline = "LONDON", group = GROUP_KZ)
string londonSession = input.session("0200-0500", "London Session", inline = "LONDON", group = GROUP_KZ)
color londonColor = input.color(color.red, "London Color", inline = "LONDON", group = GROUP_KZ)

bool useNewYorkAM = input.bool(true, "NY AM", inline = "NYAM", group = GROUP_KZ)
string nyamSession = input.session("0930-1100", "NY AM Session", inline = "NYAM", group = GROUP_KZ)
color nyamColor = input.color(GREEN, "NY AM Color", inline = "NYAM", group = GROUP_KZ)

bool useNewYorkLunch = input.bool(true, "NY Lunch", inline = "NYL", group = GROUP_KZ)
string nylSession = input.session("1200-1300", "NY Lunch Session", inline = "NYL", group = GROUP_KZ)
color nylColor = input.color(color.yellow, "NY Lunch Color", inline = "NYL", group = GROUP_KZ)

bool useNewYorkPM = input.bool(true, "NY PM", inline = "NYPM", group = GROUP_KZ)
string nypmSession = input.session("1330-1600", "NY PM Session", inline = "NYPM", group = GROUP_KZ)
color nypmColor = input.color(color.purple, "NY PM Color", inline = "NYPM", group = GROUP_KZ)

bool showPreviousDay = input.bool(false, "Previous Day High / Low", group = GROUP_LEVELS)
bool showPreviousWeek = input.bool(false, "Previous Week High / Low", group = GROUP_LEVELS)
bool showPreviousMonth = input.bool(false, "Previous Month High / Low", group = GROUP_LEVELS)
color previousDayColor = input.color(color.blue, "Previous Day Color", group = GROUP_LEVELS)
color previousWeekColor = input.color(GREEN, "Previous Week Color", group = GROUP_LEVELS)
color previousMonthColor = input.color(RED, "Previous Month Color", group = GROUP_LEVELS)

// COLOR SETTINGS

color bullishStructureColor = colorMode == "Monochrome" ? color.silver : GREEN
color bearishStructureColor = colorMode == "Monochrome" ? color.gray : RED

// USER-DEFINED TYPES

type OrderBlock
    box zone
    float top
    float bottom
    int direction
    int createdBar

type FairValueGap
    box zone
    float top
    float bottom
    int direction
    int createdBar

type Killzone
    string title
    box activeBox
    line highLine
    line lowLine
    float high
    float low
    color zoneColor
    array<box> historyBoxes
    array<line> historyHighLines
    array<line> historyLowLines

// PERSISTENT VARIABLES

var array<OrderBlock> internalBullOBs = array.new<OrderBlock>()
var array<OrderBlock> internalBearOBs = array.new<OrderBlock>()
var array<OrderBlock> swingBullOBs = array.new<OrderBlock>()
var array<OrderBlock> swingBearOBs = array.new<OrderBlock>()

var array<FairValueGap> bullishFVGs = array.new<FairValueGap>()
var array<FairValueGap> bearishFVGs = array.new<FairValueGap>()

var int internalTrend = 0
var int swingTrend = 0

var float internalHigh = na
var float internalLow = na
var int internalHighBar = na
var int internalLowBar = na
var bool internalHighBroken = false
var bool internalLowBroken = false

var float swingHigh = na
var float swingLow = na
var int swingHighBar = na
var int swingLowBar = na
var bool swingHighBroken = false
var bool swingLowBroken = false

var float previousSwingHigh = na
var float previousSwingLow = na

var box premiumBox = na
var box equilibriumBox = na
var box discountBox = na

// Engine note: replaces line.all.last() / label.all.last() for "Present" mode.
var line lastStructureLine = na
var label lastStructureLabel = na

var line previousDayHighLine = na
var line previousDayLowLine = na
var line previousWeekHighLine = na
var line previousWeekLowLine = na
var line previousMonthHighLine = na
var line previousMonthLowLine = na

var Killzone asiaKZ = Killzone.new("Asia", na, na, na, na, na, color.blue, array.new_box(), array.new_line(), array.new_line())
var Killzone londonKZ = Killzone.new("London", na, na, na, na, na, color.red, array.new_box(), array.new_line(), array.new_line())
var Killzone nyamKZ = Killzone.new("NY AM", na, na, na, na, na, GREEN, array.new_box(), array.new_line(), array.new_line())
var Killzone nylKZ = Killzone.new("NY Lunch", na, na, na, na, na, color.yellow, array.new_box(), array.new_line(), array.new_line())
var Killzone nypmKZ = Killzone.new("NY PM", na, na, na, na, na, color.purple, array.new_box(), array.new_line(), array.new_line())

// HELPER FUNCTIONS

f_signalAllowed(string selected, string signal) =>
    selected == "All" or selected == signal

// Engine note: fixed UTC offsets stand in for timezone names (no DST).
f_tzOffsetMinutes(string tz) =>
    int result = switch tz
        "America/New_York" => -300
        "Etc/UTC" => 0
        "GMT+0" => 0
        "GMT+1" => 60
        "GMT+2" => 120
        "GMT+3" => 180
        "GMT+4" => 240
        "GMT+5" => 300
        "GMT+5:30" => 330
        "GMT+6" => 360
        "GMT+7" => 420
        "GMT+8" => 480
        "GMT+9" => 540
        "GMT+10" => 600
        "GMT+11" => 660
        "GMT+12" => 720
        => 0
    result

f_sessionMinutes(string hhmm) =>
    str.tonumber(str.substring(hhmm, 0, 2)) * 60 + str.tonumber(str.substring(hhmm, 2, 4))

// Engine note: replaces time(timeframe.period, session, timezone); hour/minute
// are UTC here, shifted by the chosen offset. Session strings are "HHMM-HHMM".
f_inSession(string sess, int offsetMinutes) =>
    float startMin = f_sessionMinutes(str.substring(sess, 0, 4))
    float endMin = f_sessionMinutes(str.substring(sess, 5, 9))
    float localMin = ((hour * 60 + minute + offsetMinutes) % 1440 + 1440) % 1440
    bool inside = false
    if startMin < endMin
        inside := localMin >= startMin and localMin < endMin
    else if startMin == endMin
        inside := true
    else
        inside := localMin >= startMin or localMin < endMin
    inside

f_createStructure(int pivotBar, float price, string labelText, color structureColor, bool bullish, bool internal) =>
    string lineStyle = internal ? line.style_dashed : line.style_solid
    string labelStyle = bullish ? label.style_label_down : label.style_label_up

    if displayMode == "Present"
        // Engine note: line.all.last() / label.all.last() -> own references.
        line.delete(lastStructureLine)
        label.delete(lastStructureLabel)

    lastStructureLine := line.new(
         pivotBar,
         price,
         bar_index,
         price,
         xloc = xloc.bar_index,
         color = structureColor,
         style = lineStyle,
         width = internal ? 1 : 2
    )

    lastStructureLabel := label.new(
         math.floor((pivotBar + bar_index) / 2),
         price,
         labelText,
         xloc = xloc.bar_index,
         color = color.new(color.white, 100),
         textcolor = structureColor,
         style = labelStyle,
         size = internal ? size.tiny : size.small
    )

f_createSwingLabel(int pivotBar, float price, string labelText, bool bullish) =>
    if showSwingLabels
        label.new(
             pivotBar,
             price,
             labelText,
             xloc = xloc.bar_index,
             color = color.new(color.white, 100),
             textcolor = bullish ? bullishStructureColor : bearishStructureColor,
             style = bullish ? label.style_label_up : label.style_label_down,
             size = size.tiny
        )

f_addOrderBlock(array<OrderBlock> collection, float top, float bottom, int direction, color blockColor) =>
    if not na(top) and not na(bottom) and top > bottom
        box newBox = box.new(
             left = bar_index,
             top = top,
             right = bar_index + 1,
             bottom = bottom,
             xloc = xloc.bar_index,
             bgcolor = blockColor,
             border_color = color.new(blockColor, 0),
             extend = extend.right
        )

        OrderBlock newBlock = OrderBlock.new(newBox, top, bottom, direction, bar_index)

        collection.unshift(newBlock)

        while collection.size() > maxOrderBlocks
            OrderBlock oldBlock = collection.pop()
            box.delete(oldBlock.zone)

f_findOrderBlock(bool bullish, int length) =>
    float resultTop = na
    float resultBottom = na
    bool found = false

    for i = 1 to length
        bool bearishCandle = close[i] < open[i]
        bool bullishCandle = close[i] > open[i]

        if not found and bullish and bearishCandle
            resultTop := high[i]
            resultBottom := low[i]
            found := true

        if not found and not bullish and bullishCandle
            resultTop := high[i]
            resultBottom := low[i]
            found := true

    [resultTop, resultBottom]

f_updateOrderBlocks(array<OrderBlock> collection, bool bullish) =>
    int index = collection.size() - 1

    while index >= 0
        OrderBlock currentBlock = collection.get(index)

        float mitigationPrice = obMitigation == "Close" ? close : bullish ? low : high
        bool mitigated = bullish ? mitigationPrice < currentBlock.bottom : mitigationPrice > currentBlock.top

        if mitigated
            box.delete(currentBlock.zone)
            collection.remove(index)

        index -= 1

f_addFVG(array<FairValueGap> collection, float top, float bottom, int direction, color gapColor) =>
    if not na(top) and not na(bottom) and top > bottom
        box gapBox = box.new(
             left = bar_index - 2,
             top = top,
             right = bar_index + fvgExtension,
             bottom = bottom,
             xloc = xloc.bar_index,
             bgcolor = gapColor,
             border_color = color.new(gapColor, 0)
        )

        FairValueGap gap = FairValueGap.new(gapBox, top, bottom, direction, bar_index)

        collection.unshift(gap)

        while collection.size() > maxFVGs
            FairValueGap oldGap = collection.pop()
            box.delete(oldGap.zone)

f_updateFVGs(array<FairValueGap> collection, bool bullish) =>
    int index = collection.size() - 1

    while index >= 0
        FairValueGap currentGap = collection.get(index)

        bool filled = bullish ? low <= currentGap.bottom : high >= currentGap.top

        if filled and removeFilledFVG
            box.delete(currentGap.zone)
            collection.remove(index)
        else
            box.set_right(currentGap.zone, bar_index + fvgExtension)

        index -= 1

// Engine note: wasActive replaces active[1] inside the function.
f_manageKillzone(Killzone kz, bool enabled, bool active, bool wasActive, color zoneColor) =>
    bool newSession = active and not wasActive
    bool finishedSession = not active and wasActive

    if enabled
        if newSession
            kz.high := high
            kz.low := low
            kz.zoneColor := zoneColor

            if showKillzones
                kz.activeBox := box.new(
                     left = bar_index,
                     top = high,
                     right = bar_index,
                     bottom = low,
                     xloc = xloc.bar_index,
                     bgcolor = color.new(zoneColor, 85),
                     border_color = color.new(zoneColor, 0),
                     text = showKillzoneText ? kz.title : na,
                     text_color = color.new(zoneColor, 0)
                )

            if showKillzoneLevels
                kz.highLine := line.new(bar_index, high, bar_index, high, xloc = xloc.bar_index, color = zoneColor, width = 1)
                kz.lowLine := line.new(bar_index, low, bar_index, low, xloc = xloc.bar_index, color = zoneColor, width = 1)

        if active
            kz.high := math.max(kz.high, high)
            kz.low := math.min(kz.low, low)

            if showKillzones and not na(kz.activeBox)
                box.set_right(kz.activeBox, bar_index)
                box.set_top(kz.activeBox, kz.high)
                box.set_bottom(kz.activeBox, kz.low)

            if showKillzoneLevels
                if not na(kz.highLine)
                    line.set_x2(kz.highLine, bar_index)
                    line.set_y1(kz.highLine, kz.high)
                    line.set_y2(kz.highLine, kz.high)

                if not na(kz.lowLine)
                    line.set_x2(kz.lowLine, bar_index)
                    line.set_y1(kz.lowLine, kz.low)
                    line.set_y2(kz.lowLine, kz.low)

        if finishedSession
            if showKillzones and not na(kz.activeBox)
                kz.historyBoxes.unshift(kz.activeBox)

            if showKillzoneLevels
                if not na(kz.highLine)
                    kz.historyHighLines.unshift(kz.highLine)

                if not na(kz.lowLine)
                    kz.historyLowLines.unshift(kz.lowLine)

            kz.activeBox := na
            kz.highLine := na
            kz.lowLine := na

            while kz.historyBoxes.size() > maxKillzoneHistory
                box.delete(kz.historyBoxes.pop())

            while kz.historyHighLines.size() > maxKillzoneHistory
                line.delete(kz.historyHighLines.pop())

            while kz.historyLowLines.size() > maxKillzoneHistory
                line.delete(kz.historyLowLines.pop())

// HTF level line: one live dashed segment per level, restarted when the level
// changes (the old segment is dropped so the line budget stays with structure).
f_updateLevel(line current, float price, color levelColor) =>
    line result = current
    if not na(price)
        if na(result)
            result := line.new(bar_index, price, bar_index, price, xloc = xloc.bar_index, color = levelColor, style = line.style_dashed, width = 1)
        else if price != line.get_y1(result)
            line.delete(result)
            result := line.new(bar_index, price, bar_index, price, xloc = xloc.bar_index, color = levelColor, style = line.style_dashed, width = 1)
        else
            line.set_x2(result, bar_index)
    result

// MARKET STRUCTURE

float atr = ta.atr(14)

float internalPivotHigh = ta.pivothigh(high, internalLength, internalLength)
float internalPivotLow = ta.pivotlow(low, internalLength, internalLength)

float swingPivotHigh = ta.pivothigh(high, swingLength, swingLength)
float swingPivotLow = ta.pivotlow(low, swingLength, swingLength)

// Internal pivot updates
if not na(internalPivotHigh)
    internalHigh := internalPivotHigh
    internalHighBar := bar_index - internalLength
    internalHighBroken := false

if not na(internalPivotLow)
    internalLow := internalPivotLow
    internalLowBar := bar_index - internalLength
    internalLowBroken := false

// Swing pivot updates
if not na(swingPivotHigh)
    previousSwingHigh := swingHigh
    swingHigh := swingPivotHigh
    swingHighBar := bar_index - swingLength
    swingHighBroken := false

    if not na(previousSwingHigh)
        f_createSwingLabel(swingHighBar, swingHigh, swingHigh > previousSwingHigh ? "HH" : "LH", false)

if not na(swingPivotLow)
    previousSwingLow := swingLow
    swingLow := swingPivotLow
    swingLowBar := bar_index - swingLength
    swingLowBroken := false

    if not na(previousSwingLow)
        f_createSwingLabel(swingLowBar, swingLow, swingLow > previousSwingLow ? "HL" : "LL", true)

bool confirmed = confirmOnClose ? barstate.isconfirmed : true

// Internal bullish break
bool internalBullBreak = showInternal and confirmed and not na(internalHigh) and close > internalHigh and not internalHighBroken
bool internalBearBreak = showInternal and confirmed and not na(internalLow) and close < internalLow and not internalLowBroken

bool internalBullCHoCH = internalBullBreak and internalTrend == BEARISH
bool internalBullBOS = internalBullBreak and internalTrend != BEARISH

bool internalBearCHoCH = internalBearBreak and internalTrend == BULLISH
bool internalBearBOS = internalBearBreak and internalTrend != BULLISH

if internalBullBreak
    internalHighBroken := true
    internalTrend := BULLISH

    string signalText = internalBullCHoCH ? "CHoCH" : "BOS"

    if f_signalAllowed(internalBullFilter, signalText)
        f_createStructure(internalHighBar, internalHigh, signalText, bullishStructureColor, true, true)

    if showInternalOB
        [obTop, obBottom] = f_findOrderBlock(true, orderBlockLookback)
        f_addOrderBlock(internalBullOBs, obTop, obBottom, BULLISH, colorMode == "Monochrome" ? color.new(color.silver, 82) : internalBullOBColor)

if internalBearBreak
    internalLowBroken := true
    internalTrend := BEARISH

    string signalText = internalBearCHoCH ? "CHoCH" : "BOS"

    if f_signalAllowed(internalBearFilter, signalText)
        f_createStructure(internalLowBar, internalLow, signalText, bearishStructureColor, false, true)

    if showInternalOB
        [obTop, obBottom] = f_findOrderBlock(false, orderBlockLookback)
        f_addOrderBlock(internalBearOBs, obTop, obBottom, BEARISH, colorMode == "Monochrome" ? color.new(color.gray, 82) : internalBearOBColor)

// Swing bullish break
bool swingBullBreak = showSwing and confirmed and not na(swingHigh) and close > swingHigh and not swingHighBroken
bool swingBearBreak = showSwing and confirmed and not na(swingLow) and close < swingLow and not swingLowBroken

bool swingBullCHoCH = swingBullBreak and swingTrend == BEARISH
bool swingBullBOS = swingBullBreak and swingTrend != BEARISH

bool swingBearCHoCH = swingBearBreak and swingTrend == BULLISH
bool swingBearBOS = swingBearBreak and swingTrend != BULLISH

if swingBullBreak
    swingHighBroken := true
    swingTrend := BULLISH

    string signalText = swingBullCHoCH ? "CHoCH" : "BOS"

    if f_signalAllowed(swingBullFilter, signalText)
        f_createStructure(swingHighBar, swingHigh, signalText, bullishStructureColor, true, false)

    if showSwingOB
        [obTop, obBottom] = f_findOrderBlock(true, orderBlockLookback)
        f_addOrderBlock(swingBullOBs, obTop, obBottom, BULLISH, colorMode == "Monochrome" ? color.new(color.silver, 82) : swingBullOBColor)

if swingBearBreak
    swingLowBroken := true
    swingTrend := BEARISH

    string signalText = swingBearCHoCH ? "CHoCH" : "BOS"

    if f_signalAllowed(swingBearFilter, signalText)
        f_createStructure(swingLowBar, swingLow, signalText, bearishStructureColor, false, false)

    if showSwingOB
        [obTop, obBottom] = f_findOrderBlock(false, orderBlockLookback)
        f_addOrderBlock(swingBearOBs, obTop, obBottom, BEARISH, colorMode == "Monochrome" ? color.new(color.gray, 82) : swingBearOBColor)

// ORDER-BLOCK MANAGEMENT

if showInternalOB
    f_updateOrderBlocks(internalBullOBs, true)
    f_updateOrderBlocks(internalBearOBs, false)

if showSwingOB
    f_updateOrderBlocks(swingBullOBs, true)
    f_updateOrderBlocks(swingBearOBs, false)

// FAIR VALUE GAPS

bool bullishFVG = showFVG and confirmed and low > high[2] and close[1] > open[1]
bool bearishFVG = showFVG and confirmed and high < low[2] and close[1] < open[1]

if bullishFVG
    f_addFVG(bullishFVGs, low, high[2], BULLISH, bullishFVGColor)

if bearishFVG
    f_addFVG(bearishFVGs, low[2], high, BEARISH, bearishFVGColor)

if showFVG
    f_updateFVGs(bullishFVGs, true)
    f_updateFVGs(bearishFVGs, false)

// EQUAL HIGHS AND EQUAL LOWS

float equalHighPivot = ta.pivothigh(high, equalLength, equalLength)
float equalLowPivot = ta.pivotlow(low, equalLength, equalLength)

var float lastEqualHigh = na
var int lastEqualHighBar = na
var float lastEqualLow = na
var int lastEqualLowBar = na

bool equalHighSignal = false
bool equalLowSignal = false

if showEqualLevels and not na(equalHighPivot)
    int currentBar = bar_index - equalLength

    if not na(lastEqualHigh) and math.abs(equalHighPivot - lastEqualHigh) <= atr * equalThreshold
        line.new(lastEqualHighBar, lastEqualHigh, currentBar, equalHighPivot, xloc = xloc.bar_index, color = bearishStructureColor, style = line.style_dotted)
        label.new(currentBar, equalHighPivot, "EQH", xloc = xloc.bar_index, color = color.new(color.white, 100), textcolor = bearishStructureColor, style = label.style_label_down, size = size.tiny)
        equalHighSignal := true

    lastEqualHigh := equalHighPivot
    lastEqualHighBar := currentBar

if showEqualLevels and not na(equalLowPivot)
    int currentBar = bar_index - equalLength

    if not na(lastEqualLow) and math.abs(equalLowPivot - lastEqualLow) <= atr * equalThreshold
        line.new(lastEqualLowBar, lastEqualLow, currentBar, equalLowPivot, xloc = xloc.bar_index, color = bullishStructureColor, style = line.style_dotted)
        label.new(currentBar, equalLowPivot, "EQL", xloc = xloc.bar_index, color = color.new(color.white, 100), textcolor = bullishStructureColor, style = label.style_label_up, size = size.tiny)
        equalLowSignal := true

    lastEqualLow := equalLowPivot
    lastEqualLowBar := currentBar

// PREMIUM / EQUILIBRIUM / DISCOUNT ZONES

if showZones and not na(swingHigh) and not na(swingLow)
    float zoneTop = math.max(swingHigh, swingLow)
    float zoneBottom = math.min(swingHigh, swingLow)
    float equilibrium = (zoneTop + zoneBottom) / 2
    float premiumFloor = equilibrium + (zoneTop - equilibrium) * 0.5
    float discountCeiling = equilibrium - (equilibrium - zoneBottom) * 0.5

    if na(premiumBox)
        premiumBox := box.new(bar_index, zoneTop, bar_index + 1, premiumFloor, xloc = xloc.bar_index, bgcolor = premiumColor, border_color = color.new(color.white, 100), extend = extend.right)
        equilibriumBox := box.new(bar_index, premiumFloor, bar_index + 1, discountCeiling, xloc = xloc.bar_index, bgcolor = equilibriumColor, border_color = color.new(color.white, 100), extend = extend.right)
        discountBox := box.new(bar_index, discountCeiling, bar_index + 1, zoneBottom, xloc = xloc.bar_index, bgcolor = discountColor, border_color = color.new(color.white, 100), extend = extend.right)
    else
        // Completed from the truncated source: keep the three zones on the current range.
        box.set_top(premiumBox, zoneTop)
        box.set_bottom(premiumBox, premiumFloor)
        box.set_top(equilibriumBox, premiumFloor)
        box.set_bottom(equilibriumBox, discountCeiling)
        box.set_top(discountBox, discountCeiling)
        box.set_bottom(discountBox, zoneBottom)

// ICT KILLZONES

int kzOffset = f_tzOffsetMinutes(killzoneTimezone)

bool asiaActive = useAsia and f_inSession(asiaSession, kzOffset)
bool londonActive = useLondon and f_inSession(londonSession, kzOffset)
bool nyamActive = useNewYorkAM and f_inSession(nyamSession, kzOffset)
bool nylActive = useNewYorkLunch and f_inSession(nylSession, kzOffset)
bool nypmActive = useNewYorkPM and f_inSession(nypmSession, kzOffset)

f_manageKillzone(asiaKZ, useAsia, asiaActive, asiaActive[1], asiaColor)
f_manageKillzone(londonKZ, useLondon, londonActive, londonActive[1], londonColor)
f_manageKillzone(nyamKZ, useNewYorkAM, nyamActive, nyamActive[1], nyamColor)
f_manageKillzone(nylKZ, useNewYorkLunch, nylActive, nylActive[1], nylColor)
f_manageKillzone(nypmKZ, useNewYorkPM, nypmActive, nypmActive[1], nypmColor)

// HTF LEVELS (previous day / week / month high and low)

float previousDayHigh = showPreviousDay ? request.security(syminfo.tickerid, "D", high[1]) : na
float previousDayLow = showPreviousDay ? request.security(syminfo.tickerid, "D", low[1]) : na
float previousWeekHigh = showPreviousWeek ? request.security(syminfo.tickerid, "W", high[1]) : na
float previousWeekLow = showPreviousWeek ? request.security(syminfo.tickerid, "W", low[1]) : na
float previousMonthHigh = showPreviousMonth ? request.security(syminfo.tickerid, "M", high[1]) : na
float previousMonthLow = showPreviousMonth ? request.security(syminfo.tickerid, "M", low[1]) : na

previousDayHighLine := f_updateLevel(previousDayHighLine, previousDayHigh, previousDayColor)
previousDayLowLine := f_updateLevel(previousDayLowLine, previousDayLow, previousDayColor)
previousWeekHighLine := f_updateLevel(previousWeekHighLine, previousWeekHigh, previousWeekColor)
previousWeekLowLine := f_updateLevel(previousWeekLowLine, previousWeekLow, previousWeekColor)
previousMonthHighLine := f_updateLevel(previousMonthHighLine, previousMonthHigh, previousMonthColor)
previousMonthLowLine := f_updateLevel(previousMonthLowLine, previousMonthLow, previousMonthColor)

// CANDLE COLOURING

color trendColor = internalTrend == BULLISH ? bullishStructureColor : internalTrend == BEARISH ? bearishStructureColor : na
barcolor(colorCandles ? trendColor : na)

// ALERTS

alertcondition(internalBullBOS, "Internal Bullish BOS", "Internal bullish BOS")
alertcondition(internalBullCHoCH, "Internal Bullish CHoCH", "Internal bullish CHoCH")
alertcondition(internalBearBOS, "Internal Bearish BOS", "Internal bearish BOS")
alertcondition(internalBearCHoCH, "Internal Bearish CHoCH", "Internal bearish CHoCH")
alertcondition(swingBullBOS, "Swing Bullish BOS", "Swing bullish BOS")
alertcondition(swingBullCHoCH, "Swing Bullish CHoCH", "Swing bullish CHoCH")
alertcondition(swingBearBOS, "Swing Bearish BOS", "Swing bearish BOS")
alertcondition(swingBearCHoCH, "Swing Bearish CHoCH", "Swing bearish CHoCH")
alertcondition(equalHighSignal, "Equal Highs", "Equal highs detected")
alertcondition(equalLowSignal, "Equal Lows", "Equal lows detected")
alertcondition(bullishFVG, "Bullish FVG", "Bullish fair value gap")
alertcondition(bearishFVG, "Bearish FVG", "Bearish fair value gap")`,
  },
  {
    id: 'tv_mission_control',
    name: 'Mission Control Dashboard (SebK85)',
    group: 'TradingView · My scripts',
    script: `//@version=5
// Mission Control v127.26 [Flash Crash Protection + Pulse] -- original by SebK85 on TradingView
// (community open-source script, written for Pine v6). Ported to this engine's Pine v5 subset.
// The original source carries no licence line.
//
// Changes made for this engine:
//  * //@version=6 -> 5 (the syntax used is inside the v5 subset).
//  * timenow is not available: the AGE column measures from the current bar's open time (time).
//  * request.financial() is not available: the AI Capex / Supply Health / RAM rows it fed show "n/a".
//  * request.security() here only serves the host chart's own symbol at other timeframes; the
//    FRED / ECONOMICS / TVC / CRYPTOCAP / stock tickers (and spread tickers such as "A / B") return na.
//    Every dependent value is guarded: its cell shows "n/a", a section score counts only the metrics
//    that have data, and the regime header reads "NO DATA" when nothing resolved. With all data
//    present the arithmetic is the original's.
//  * Comma-separated multiple statements on one line were split onto separate lines.
indicator("Mission Control v127.26 [Flash Crash Protection + Pulse]", overlay=true, max_bars_back=1000)

// 1. INPUTS
grp_risk = "RISK THRESHOLDS (LIQUIDITY)"
th_alpha   = input.float(-0.8, "Liquidity Alpha Limit (%)", group=grp_risk)
th_beta    = input.float(0.0,  "Liquidity Beta Limit (%)",  group=grp_risk)
th_debt    = input.float(4.5,  "Debt Wall Limit (10Y %)",   group=grp_risk)
th_tga_chg = input.float(50.0, "TGA Drain Limit ($B)",      group=grp_risk)

grp_pulse = "LIQUIDITY PULSE (NEW)"
th_pulse_c = input.float(-1.5, "Pulse Flash Crash Sigma", group=grp_pulse)

grp_sent  = "RISK THRESHOLDS (SENTIMENT)"
th_stable = input.float(5.0,  "Stablecoin Flight Limit (%)", group=grp_sent)
th_alt    = input.float(55.0, "Altcoin Euphoria Limit (%)",  group=grp_sent)

grp_nuc   = "RISK THRESHOLDS (NUCLEAR & AI)"
th_sput   = input.float(20.0, "Spot vs Term Premium (%)",    group=grp_nuc)
factor_u  = input.float(3.40, "SRUUF Unit Conversion Factor", group=grp_nuc)
th_urnm   = input.float(15.0, "Miners vs SPY ROC (%)",       group=grp_nuc)
th_aicorr = input.float(0.6,  "AI/Power Correlation Min",    group=grp_nuc)

grp_layout = "LAYOUT OPTIONS"
show_ledger = input.bool(true, "Show Ledger", group=grp_layout)
compact = input.bool(true, "Hide rows without data (feeds this app cannot fetch)", group=grp_layout)
dash_pos = input.string("Top Right", "Dashboard Position", options=["Top Left", "Top Center", "Top Right", "Middle Left", "Middle Center", "Middle Right", "Bottom Left", "Bottom Center", "Bottom Right"], group=grp_layout)
ledger_pos = input.string("Middle Left", "Ledger Position", options=["Top Left", "Top Center", "Top Right", "Middle Left", "Middle Center", "Middle Right", "Bottom Left", "Bottom Center", "Bottom Right"], group=grp_layout)

// 2. HELPER FUNCTIONS
f_unit_fix(_v) =>
    float v = na(_v) ? 0.0 : _v
    if v > 100000000
        v := v / 1000000000
    else if v > 20000
        v := v / 1000
    v

// Robust RRP normalizer: Forces all inputs into Billions ($B)
f_rrp_fix(_v) =>
    float v = na(_v) ? 0.0 : _v
    if v > 10000000
        v := v / 1000000000
    else if v > 10000
        v := v / 1000
    v

// Engine change: timenow is not available, so the age is measured from the current bar's
// open time (time). On the live bar this is the time since the value last changed, in bar time.
f_get_age(_src) =>
    var int last_upd = time
    chg = ta.change(_src)
    if not na(_src) and chg != 0
        last_upd := time
    elapsed = time - last_upd
    na(_src) ? "n/a" :
      elapsed < 60000 ? str.tostring(math.floor(elapsed/1000)) + "s" :
      elapsed < 3600000 ? str.tostring(math.floor(elapsed/60000)) + "m" :
      elapsed < 86400000 ? str.tostring(math.floor(elapsed/3600000)) + "h" :
      str.tostring(math.floor(elapsed/86400000)) + "d"

// Helper for Pulse Z-Score
f_zscore(_src, _len) =>
    _mean = ta.sma(_src, _len)
    _std = ta.stdev(_src, _len)
    (_src - _mean) / (_std != 0 ? _std : 1)

// --- TITANIUM TIME-SCAN LOGIC (Kept for Original Sentiment) ---
f_pack_history() =>
    p = array.new_float(0)
    t = array.new_int(0)
    for i = 0 to 49
        array.push(p, close[i])
        array.push(t, time[i])
    [p, t]

// Engine change: timenow -> time (current bar's open time).
f_find_val_by_time(_p_arr, _t_arr, _days_ago) =>
    float res = na
    cutoff = time - (_days_ago * 86400000)
    if not na(_t_arr) and not na(_p_arr) and array.size(_t_arr) > 0
        for i = 0 to array.size(_t_arr) - 1
            t_val = array.get(_t_arr, i)
            if t_val <= cutoff
                res := array.get(_p_arr, i)
                break
    res

f_calc_roc_from_arrays(_p_arr, _t_arr, _days) =>
    v_now = not na(_p_arr) and array.size(_p_arr) > 0 ? array.get(_p_arr, 0) : 0.0
    v_old = f_find_val_by_time(_p_arr, _t_arr, _days)
    v_old != 0 ? ((v_now - v_old) / v_old) * 100 : 0

f_req_history(_sym) =>
    request.security(_sym, "D", f_pack_history(), lookahead=barmerge.lookahead_on, ignore_invalid_symbol=true)

// Engine helpers: "n/a" display and availability-aware scoring (no effect when all data is present).
f_fmt(_v, _f, _sfx) => na(_v) ? "n/a" : str.tostring(_v, _f) + _sfx
f_av(_ok) => _ok ? 1 : 0
f_bad(_b, _ok) => _ok ? (_b ? 1 : 0) : 0
f_score(_bad, _av) => _av > 0 ? math.round(((_av - _bad) / _av) * 100) : na

// 3. OPTIMIZED DATA FETCHING (CONSOLIDATED)
// In this engine every symbol below other than the host chart's own returns na (see header).

// --- A. US LIQUIDITY (Monthly for Ledger, Daily for Pulse) ---
[r_fed_n, r_fed_o] = request.security("FRED:WALCL", "M", [close, close[1]], lookahead=barmerge.lookahead_on)
[r_tga_n, r_tga_o] = request.security("FRED:WDTGAL", "M", [close, close[1]], lookahead=barmerge.lookahead_on)
[r_rrp_n, r_rrp_o] = request.security("FRED:RRPONTSYD", "M", [close, close[1]], lookahead=barmerge.lookahead_on)

// Daily Fetch for Pulse
d_fed = request.security("FRED:WALCL", "D", close)
d_tga = request.security("FRED:WDTGAL", "D", close)
d_rrp = request.security("FRED:RRPONTSYD", "D", close)

fed_n = f_unit_fix(r_fed_n)
fed_o = f_unit_fix(r_fed_o)
tga_n = f_unit_fix(r_tga_n)
tga_o = f_unit_fix(r_tga_o)
rrp_n = f_rrp_fix(r_rrp_n)
rrp_o = f_rrp_fix(r_rrp_o)
tga_flux = tga_n - tga_o

// --- B. STABLES (Consolidated to Total Market) ---
[stable_m_n, stable_m_o] = request.security("CRYPTOCAP:STABLE.C", "M", [close, close[1]], lookahead=barmerge.lookahead_on)
s_n = nz(stable_m_n) / 1e9
s_o = nz(stable_m_o) / 1e9

// Daily for Pulse
[d_stables_sum, d_stables_sum_3] = request.security("CRYPTOCAP:STABLE.C", "D", [close, close[3]])

us_liq_now = fed_n - tga_n - rrp_n + s_n
us_liq_old = fed_o - tga_o - rrp_o + s_o

// --- C. GLOBAL LIQUIDITY ---
[cn_n, cn_o] = request.security("ECONOMICS:CNM2 * FX_IDC:CNYUSD", "M", [close, close[1]], lookahead=barmerge.lookahead_on)
[eu_n, eu_o] = request.security("ECONOMICS:EUM2 * FX_IDC:EURUSD", "M", [close, close[1]], lookahead=barmerge.lookahead_on)
[jp_n, jp_o] = request.security("ECONOMICS:JPM2 * FX_IDC:JPYUSD", "M", [close, close[1]], lookahead=barmerge.lookahead_on)

cn_now = cn_n / 1e12
cn_prev = cn_o / 1e12
eu_now = eu_n / 1e12
eu_prev = eu_o / 1e12
jp_now = jp_n / 1e12
jp_prev = jp_o / 1e12
gl_now = cn_now + eu_now + jp_now
gl_old = cn_prev + eu_prev + jp_prev

// --- D. MACRO & FRICTION ---
[dxy_n, dxy_7d, dxy_21d, dxy_5_lag] = request.security("TVC:DXY", "D", [close, close[5], close[15], close[5]], ignore_invalid_symbol=true)
[u2_n, u2_7d, u2_21d]   = request.security("TVC:US02Y", "D", [close, close[5], close[15]], ignore_invalid_symbol=true)
[u10_n, u10_21d]        = request.security("TVC:US10Y", "D", [close, close[15]], ignore_invalid_symbol=true)

pmi = request.security("ECONOMICS:USBCOI", "D", close)

// --- E. FINANCIALS (Capex) ---
// Engine change: request.financial() is not supported here, so the capex figures are na
// (the original read CAPITAL_EXPENDITURES FQ and took the current, previous and year-ago quarter).
f_get_capex(_ticker) =>
    float v = na
    [v, v, v]

[mc, mq, my] = f_get_capex("NASDAQ:MSFT")
[gc, gq, gy] = f_get_capex("NASDAQ:GOOG")
[ac, aq, ay] = f_get_capex("NASDAQ:AMZN")
[tc, tq, ty] = f_get_capex("NASDAQ:META")
[nc, nq, ny] = f_get_capex("NASDAQ:NVDA")
capexYoY = (my+gy+ay+ty != 0) ? (((mc+gc+ac+tc) - (my+gy+ay+ty))/(my+gy+ay+ty))*100 : 0
capexQoQ = (mq+gq+aq+tq != 0) ? (((mc+gc+ac+tc) - (mq+gq+aq+tq))/(mq+gq+aq+tq))*100 : 0
nvdaYoY  = ny != 0 ? ((nc - ny) / ny) * 100 : 0
// Engine change: was request.security("NASDAQ:MU", "D", nz(request.financial("NASDAQ:MU", "DAYS_INVENT", "FQ")))
float muInv = na

// --- F. RATIOS ---
[digest_rat, digest_sma, digest_prev] = request.security("NYSE:ANET / NASDAQ:NVDA", "D", [close, ta.sma(close, 20), close[1]], ignore_invalid_symbol=true)
digest_drop = (digest_prev != 0) ? (digest_rat - digest_prev) / digest_prev : 0
bad_digestion = (digest_rat < digest_sma) or (digest_drop < -0.025)

[util_rat, util_sma, util_prev] = request.security("NYSE:VST / AMEX:XLU", "D", [close, ta.sma(close, 20), close[1]], ignore_invalid_symbol=true)
util_drop = (util_prev != 0) ? (util_rat - util_prev) / util_prev : 0
bad_util = (util_rat < util_sma) or (util_drop < -0.025)

fab_ticker = "(NASDAQ:LRCX + NASDAQ:AMAT + NASDAQ:KLAC + NASDAQ:ASML) / AMEX:SPY"
[fab_rat, fab_sma, fab_prev] = request.security(fab_ticker, "D", [close, ta.sma(close, 20), close[1]], ignore_invalid_symbol=true)
fab_drop = (fab_prev != 0) ? (fab_rat - fab_prev) / fab_prev : 0
bad_fab = (fab_rat < fab_sma) or (fab_drop < -0.025)

// --- G. SENTIMENT & CRYPTO ---
[sd_p, sd_t] = f_req_history("CRYPTOCAP:STABLE.D")
usd_now = (not na(sd_p) and array.size(sd_p) > 0) ? array.get(sd_p, 0) : 0.0
usd_old = f_find_val_by_time(sd_p, sd_t, 7)
stableD5_pct = usd_old != 0 ? ((usd_now - usd_old) / usd_old) * 100 : 0

[eb_p, eb_t] = f_req_history("BINANCE:ETHBTC")
eth_btc_roc = f_calc_roc_from_arrays(eb_p, eb_t, 7)
[t3_p, t3_t] = f_req_history("CRYPTOCAP:TOTAL3")
altROC = f_calc_roc_from_arrays(t3_p, t3_t, 7)

// Consolidated FOMO
[fomo_n, fomo_d] = request.security("NASDAQ:COIN", "D", [close, close[1]], lookahead=barmerge.lookahead_on)
[btc_n, btc_d]   = request.security("COINBASE:BTCUSD", "D", [close, close[1]], lookahead=barmerge.lookahead_on)
fomo = (btc_n != 0) ? (fomo_n / btc_n) * 1000 : 0
fomoH = (btc_d != 0) ? (fomo_d / btc_d) * 1000 * 1.2 : 1000

// --- H. NUCLEAR ---
roc_dxy_7  = (not na(dxy_7d) and dxy_7d != 0) ? ((dxy_n - dxy_7d) / dxy_7d) * 100 : 0
roc_dxy_21 = (not na(dxy_21d) and dxy_21d != 0) ? ((dxy_n - dxy_21d) / dxy_21d) * 100 : 0
roc_u2_7   = (not na(u2_7d) and u2_7d != 0) ? ((u2_n - u2_7d) / u2_7d) * 100 : 0
roc_u2_21  = (not na(u2_21d) and u2_21d != 0) ? ((u2_n - u2_21d) / u2_21d) * 100 : 0
y10_roc    = (not na(u10_21d) and u10_21d != 0) ? ((u10_n - u10_21d) / u10_21d) * 100 : 0

sput_p = request.security("OTC:SRUUF", "D", close, ignore_invalid_symbol=true)
ux_p   = request.security("COMEX:UX1!", "D", close, ignore_invalid_symbol=true)
sput_adjusted = sput_p * factor_u
u_spread_pct = (ux_p != 0 and not na(sput_p)) ? ((sput_adjusted - ux_p) / ux_p) * 100 : 0

[urnm_now, urnm_21, u_vol, u_vol_avg] = request.security("AMEX:URNM", "D", [close, close[21], volume, ta.sma(volume, 20)], ignore_invalid_symbol=true)
[spy_now, spy_21]   = request.security("AMEX:SPY", "D", [close, close[21]], ignore_invalid_symbol=true)
rs_ratio      = (not na(urnm_now) and spy_now != 0) ? urnm_now / spy_now : 0
rs_ratio_prev = (not na(urnm_21) and spy_21 != 0) ? urnm_21 / spy_21 : 0
rs_roc        = rs_ratio_prev != 0 ? ((rs_ratio - rs_ratio_prev) / rs_ratio_prev) * 100 : 0
vol_is_weak   = not na(u_vol) and not na(u_vol_avg) and u_vol < u_vol_avg

[leu_w, leu_sma20] = request.security("AMEX:LEU", "W", [close, ta.sma(close, 20)], ignore_invalid_symbol=true)
leu_risk = leu_w < leu_sma20

[vst_c, vst_sma] = request.security("NYSE:VST", "D", [close, ta.sma(close, 20)], ignore_invalid_symbol=true)
nvda_d = request.security("NASDAQ:NVDA", "D", close, ignore_invalid_symbol=true)
ai_corr = ta.correlation(vst_c, nvda_d, 60)
ai_decouple_risk = ai_corr < th_aicorr and vst_c < vst_sma

// 4. CALCULATIONS
beta_us     = us_liq_old != 0 ? ((us_liq_now - us_liq_old) / us_liq_old) * 100 : 0
beta_global = gl_old != 0 ? ((gl_now - gl_old) / gl_old) * 100 : 0
liqBeta     = (beta_us * 0.6) + (beta_global * 0.4)

friction_std = roc_dxy_21 + roc_u2_21
liqAlpha     = liqBeta - friction_std

friction_fast = roc_dxy_7 + roc_u2_7
liqAlpha_fast = liqBeta - friction_fast
liqAlpha_US      = beta_us - friction_std
liqAlpha_US_fast = beta_us - friction_fast

// --- LIQUIDITY PULSE CALCULATION ---
// 1. Structural (Net Liq Z-Score 90d) - Using Daily Data
d_fed_b = f_unit_fix(d_fed)
d_tga_b = f_unit_fix(d_tga)
d_rrp_b = f_rrp_fix(d_rrp)
d_net_liq = (d_fed_b - d_tga_b - d_rrp_b) + (d_stables_sum)/1e9

d_liq_mean = ta.sma(d_net_liq, 90)
d_liq_std  = ta.stdev(d_net_liq, 90)
pulse_struct = (d_net_liq - d_liq_mean) / (d_liq_std != 0 ? d_liq_std : 1)

// 2. Impulse (Stables ROC 3d smoothed)
d_stables_roc = (d_stables_sum - d_stables_sum_3) / d_stables_sum_3 * 100
pulse_impulse = f_zscore(d_stables_roc, 20)

// 3. Friction (Inverted DXY 5d smoothed) - Reusing dxy_5_lag from shared request
d_dxy_roc = (dxy_n - dxy_5_lag) / dxy_5_lag * 100
pulse_dxy = f_zscore(d_dxy_roc * -1, 20)

// Combined
pulse_raw = (0.4 * pulse_struct) + (0.4 * pulse_impulse) + (0.2 * pulse_dxy)
liq_pulse = ta.alma(pulse_raw, 9, 0.85, 6)
bad_pulse = liq_pulse < -0.5
pulse_crash = (liq_pulse - liq_pulse[1]) < th_pulse_c

// --- DATA AVAILABILITY (engine addition: which feeds actually resolved) ---
fed_ok   = not na(r_fed_n) and not na(r_fed_o)
tga_ok   = not na(r_tga_n) and not na(r_tga_o)
rrp_ok   = not na(r_rrp_n) and not na(r_rrp_o)
stb_ok   = not na(stable_m_n) and not na(stable_m_o)
us_ok    = fed_ok and tga_ok and rrp_ok and stb_ok
cn_ok    = not na(cn_n) and not na(cn_o)
eu_ok    = not na(eu_n) and not na(eu_o)
jp_ok    = not na(jp_n) and not na(jp_o)
gl_ok    = cn_ok and eu_ok and jp_ok
fric_ok  = not na(dxy_n) and not na(dxy_21d) and not na(u2_n) and not na(u2_21d)
alpha_ok = us_ok and gl_ok and fric_ok
alpha_us_ok = us_ok and fric_ok
y10_ok   = not na(u10_n) and not na(u10_21d)
pulse_ok = not na(liq_pulse)
stable_ok = not na(sd_p)
eth_ok   = not na(eb_p)
alt_ok   = not na(t3_p)
fomo_ok  = not na(fomo) and not na(fomoH)
pmi_ok   = not na(pmi)
capex_ok = not na(capexYoY) and not na(capexQoQ)
nvda_ok  = not na(nvdaYoY)
mu_ok    = not na(muInv)
digest_ok = not na(digest_rat) and not na(digest_sma)
fab_ok   = not na(fab_rat) and not na(fab_sma)
util_ok  = not na(util_rat) and not na(util_sma)
sput_ok  = not na(sput_p) and not na(ux_p)
urnm_ok  = not na(urnm_now) and not na(spy_now) and not na(urnm_21) and not na(spy_21)
leu_ok   = not na(leu_w) and not na(leu_sma20)
ai_ok    = not na(ai_corr) and not na(vst_sma)

// Ages
age_fed = f_get_age(fed_n + tga_n)
age_tga = f_get_age(tga_n)
age_crypto = f_get_age(s_n)
age_global = f_get_age(gl_now)
age_alpha = f_get_age(liqAlpha)
age_pmi = f_get_age(pmi)
age_capex = f_get_age(capexYoY)
age_y10 = f_get_age(y10_roc)
age_eth = f_get_age(eth_btc_roc)
age_alt = f_get_age(altROC)
age_fomo = f_get_age(fomo)
age_mu = f_get_age(muInv)
age_nuc = f_get_age(sput_p)
age_alpha_us = f_get_age(liqAlpha_US)
age_digest = f_get_age(digest_rat)
age_util = f_get_age(util_rat)
age_fab = f_get_age(fab_rat)
age_pulse = "D"

// Logic
bad_alpha = liqAlpha < th_alpha
bad_alpha_f = liqAlpha_fast < th_alpha
bad_alpha_us = liqAlpha_US < th_alpha
bad_alpha_us_f = liqAlpha_US_fast < th_alpha
bad_beta = beta_us < th_beta
bad_global = beta_global < 0
bad_debt = y10_roc > th_debt
bad_tga  = tga_flux > th_tga_chg
pmi_risk = pmi > 60 ? 2 : pmi > 58 ? 1 : 0
bad_cay = capexYoY < 25.0
bad_caq = capexQoQ < 2.0
bad_nvda = nvdaYoY < 20.0
// MU Logic
mu_prev = muInv[65]
bad_mu = (mu_prev != 0) and (muInv > mu_prev * 1.05)
bad_sput = u_spread_pct > th_sput
bad_leu = leu_risk
bad_urnm = rs_roc > th_urnm and vol_is_weak
bad_ai   = ai_decouple_risk

// Scoring Updates (engine change: only metrics with data are counted; identical when all resolve)
liq_bad = f_bad(bad_tga, tga_ok) + f_bad(bad_beta, us_ok) + f_bad(bad_alpha, alpha_ok) + f_bad(bad_debt, y10_ok) + f_bad(bad_global, gl_ok)
liq_av  = f_av(tga_ok) + f_av(us_ok) + f_av(alpha_ok) + f_av(y10_ok) + f_av(gl_ok)
score_liq = f_score(liq_bad, liq_av)
sent_bad = f_bad(stableD5_pct > th_stable, stable_ok) + f_bad(altROC > th_alt, alt_ok) + f_bad(fomo > fomoH, fomo_ok) + f_bad(eth_btc_roc < -1.5, eth_ok)
sent_av  = f_av(stable_ok) + f_av(alt_ok) + f_av(fomo_ok) + f_av(eth_ok)
score_sent = f_score(sent_bad, sent_av)
str_bad = f_bad(bad_cay, capex_ok) + f_bad(bad_caq, capex_ok) + f_bad(bad_nvda, nvda_ok) + f_bad(bad_mu, mu_ok) + f_bad(pmi_risk > 0, pmi_ok) + f_bad(bad_digestion, digest_ok) + f_bad(bad_fab, fab_ok)
str_av  = f_av(capex_ok) + f_av(capex_ok) + f_av(nvda_ok) + f_av(mu_ok) + f_av(pmi_ok) + f_av(digest_ok) + f_av(fab_ok)
score_str = f_score(str_bad, str_av)
nuc_bad = f_bad(bad_sput, sput_ok) + f_bad(bad_urnm, urnm_ok) + f_bad(bad_leu, leu_ok) + f_bad(bad_ai, ai_ok) + f_bad(bad_util, util_ok)
nuc_av  = f_av(sput_ok) + f_av(urnm_ok) + f_av(leu_ok) + f_av(ai_ok) + f_av(util_ok)
score_nuc = f_score(nuc_bad, nuc_av)
sc_av = f_av(not na(score_liq)) + f_av(not na(score_sent)) + f_av(not na(score_str)) + f_av(not na(score_nuc))
total_score = sc_av > 0 ? math.round((nz(score_liq) + nz(score_sent) + nz(score_str) + nz(score_nuc)) / sc_av) : na

// 5. RENDER
c_bg_dark = #0a0e1a
c_bg_main = #131722
c_bg_zebra = #1a1f2e
c_header_dark = #1e2330
c_header_accent = #2d3441
c_border_light = #4a5260
c_success = #00e676
c_warning = #ffb74d
c_danger = #ff5252
c_text_primary = #ffffff
c_text_secondary = #b0bec5
c_text_muted = #78909c
f_zebra(_r) => _r % 2 == 0 ? c_bg_zebra : na
f_get_dash_pos() =>
    dash_pos == "Top Left" ? position.top_left : dash_pos == "Top Center" ? position.top_center : dash_pos == "Top Right" ? position.top_right : dash_pos == "Middle Left" ? position.middle_left : dash_pos == "Middle Center" ? position.middle_center : dash_pos == "Middle Right" ? position.middle_right : dash_pos == "Bottom Left" ? position.bottom_left : dash_pos == "Bottom Center" ? position.bottom_center : position.bottom_right
f_get_ledger_pos() =>
    ledger_pos == "Top Left" ? position.top_left : ledger_pos == "Top Center" ? position.top_center : ledger_pos == "Top Right" ? position.top_right : ledger_pos == "Middle Left" ? position.middle_left : ledger_pos == "Middle Center" ? position.middle_center : ledger_pos == "Middle Right" ? position.middle_right : ledger_pos == "Bottom Left" ? position.bottom_left : ledger_pos == "Bottom Center" ? position.bottom_center : position.bottom_right

// Expanded table size to 40 rows
var table dash = table.new(f_get_dash_pos(), 5, 40, bgcolor=color.new(c_bg_main, 0), border_width=2, border_color=c_border_light, frame_color=c_bg_dark, frame_width=1)

// Engine change: extra _ok flag -- a row whose feed did not resolve shows "n/a" in a neutral colour.
f_row(_r, _l, _v, _t, _ok, _method, _upd) =>
    if _ok or not compact
        row_bg = f_zebra(_r)
        status_bg = not _ok ? color.new(c_text_muted, 85) : _t ? color.new(c_danger, 85) : color.new(c_success, 85)
        status_text = not _ok ? c_text_muted : _t ? c_danger : c_success
        status_lbl = not _ok ? "n/a" : _t ? "⚠ RISK" : "✓ OK"
        table.cell(dash, 0, _r, "   " + _l, text_halign=text.align_left, text_color=c_text_primary, bgcolor=row_bg, text_size=size.normal)
        table.cell(dash, 1, _r, _ok ? _v : "n/a", text_color=status_text, bgcolor=row_bg, text_size=size.normal)
        table.cell(dash, 2, _r, status_lbl, bgcolor=status_bg, text_color=status_text, text_size=size.small)
        table.cell(dash, 3, _r, _method, text_color=c_text_muted, bgcolor=row_bg, text_size=size.small)
        table.cell(dash, 4, _r, _ok ? _upd : "n/a", text_color=c_text_muted, bgcolor=row_bg, text_size=size.small)

f_section(_r, _l, _score, _icon_tag) =>
    has = not na(_score)
    scol = not has ? c_text_muted : _score >= 80 ? c_success : _score >= 50 ? c_warning : c_danger
    section_bg = color.new(c_bg_dark, 0)
    section_label = not has ? "NO DATA" : _score >= 80 ? "🟢 BULL" : _score >= 50 ? "🟡 NEUTRAL" : "🔴 BEAR"
    table.cell(dash, 0, _r, _icon_tag + "  " + _l, text_halign=text.align_left, text_color=c_text_primary, bgcolor=section_bg, text_size=size.normal)
    table.cell(dash, 1, _r, f_fmt(_score, "0", "%"), text_color=scol, bgcolor=section_bg, text_size=size.normal)
    table.cell(dash, 2, _r, section_label, text_color=scol, bgcolor=section_bg, text_size=size.small)
    table.cell(dash, 3, _r, "", bgcolor=section_bg)
    table.cell(dash, 4, _r, "", bgcolor=section_bg)

if barstate.islast
    header_bg = color.new(c_bg_dark, 0)
    has_total = not na(total_score)
    scol = not has_total ? c_text_muted : total_score >= 80 ? c_success : total_score <= 40 ? c_danger : c_warning
    regime_label = not has_total ? "NO DATA" : total_score >= 80 ? "🟢 BULL MARKET" : total_score <= 40 ? "🔴 BEAR MARKET" : "🟡 NEUTRAL"
    table.cell(dash, 0, 0, "📊 MACRO REGIME", bgcolor=header_bg, text_color=c_text_primary, text_halign=text.align_left, text_size=size.normal)
    table.cell(dash, 1, 0, f_fmt(total_score, "0", "/100"), text_color=scol, bgcolor=header_bg, text_size=size.large)
    table.cell(dash, 2, 0, regime_label, text_color=scol, bgcolor=header_bg, text_size=size.normal)

    f_section(1, "LIQUIDITY", score_liq, "🌊")
    header_col_bg = color.new(c_header_accent, 0)
    table.cell(dash, 3, 1, "METHOD", text_color=c_text_secondary, bgcolor=header_col_bg, text_size=size.small)
    table.cell(dash, 4, 1, "AGE", text_color=c_text_secondary, bgcolor=header_col_bg, text_size=size.small)

    f_row(2, "Liquidity Pulse (Nowcast)", str.tostring(liq_pulse, "0.0")+"σ", pulse_crash or bad_pulse, pulse_ok, "2-Speed Model", age_pulse)

    f_row(3, "Liquidity Alpha (Global) fast", str.tostring(liqAlpha_fast, "0.01") + "%", bad_alpha_f, alpha_ok, "Rolling 7d", age_alpha)
    f_row(4, "Liquidity Alpha (Global)", str.tostring(liqAlpha, "0.01") + "%", bad_alpha, alpha_ok, "Rolling 21d", age_alpha)
    f_row(5, "Liquidity Alpha (US) fast", str.tostring(liqAlpha_US_fast, "0.01") + "%", bad_alpha_us_f, alpha_us_ok, "Rolling 7d", age_alpha_us)
    f_row(6, "Liquidity Alpha (US)", str.tostring(liqAlpha_US, "0.01") + "%", bad_alpha_us, alpha_us_ok, "Rolling 21d", age_alpha_us)
    f_row(7, "Liquidity Beta (Global ex. US)", str.tostring(beta_global, "0.01") + "%", bad_global, gl_ok, "Monthly", age_global)
    f_row(8, "Liquidity Beta (US)", str.tostring(beta_us, "0.01") + "%", bad_beta, us_ok, "Monthly", age_fed)
    f_row(9, "Debt Wall (10Y)", str.tostring(y10_roc, "0.1") + "%", bad_debt, y10_ok, "Rolling 21d", age_y10)

    tga_col = tga_flux > 0 ? "+" : ""
    f_row(10, "TGA Liquidity Flux", tga_col + str.tostring(tga_flux, "0.1") + "B", bad_tga, tga_ok, "Ledger Change", age_tga)

    f_section(11, "SENTIMENT", score_sent, "🧠")
    f_row(12, "Stablecoin Flight", str.tostring(stableD5_pct, "0.01") + "%", stableD5_pct > th_stable, stable_ok, "Rolling 7d %", age_crypto)
    f_row(13, "ETH Strength vs BTC", str.tostring(eth_btc_roc, "0.01") + "%", eth_btc_roc < -1.5, eth_ok, "Rolling 7d", age_eth)
    f_row(14, "Altcoin Euphoria", str.tostring(altROC, "0.01") + "%", altROC > th_alt, alt_ok, "Rolling 7d", age_alt)
    f_row(15, "Retail FOMO", str.tostring(fomo, "0.01"), fomo > fomoH, fomo_ok, "Live Ratio", age_fomo)

    f_section(16, "STRUCTURAL", score_str, "🏗️")
    pmi_c = not pmi_ok ? c_text_muted : pmi_risk == 2 ? c_danger : pmi_risk == 1 ? c_warning : c_success
    pmi_bg = f_zebra(17)
    pmi_status_bg = not pmi_ok ? color.new(c_text_muted, 85) : pmi_risk == 0 ? color.new(c_success, 85) : color.new(pmi_c, 85)
    table.cell(dash, 0, 17, "   PMI Manufacturing", text_halign=text.align_left, text_color=c_text_primary, bgcolor=pmi_bg)
    table.cell(dash, 1, 17, f_fmt(pmi, "0.1", ""), text_color=pmi_c, bgcolor=pmi_bg)
    table.cell(dash, 2, 17, not pmi_ok ? "n/a" : pmi_risk == 0 ? "✓ OK" : "⚠ RISK", bgcolor=pmi_status_bg, text_color=pmi_c, text_size=size.small)
    table.cell(dash, 3, 17, "Monthly", text_color=c_text_muted, bgcolor=pmi_bg, text_size=size.small)
    table.cell(dash, 4, 17, age_pmi, text_color=c_text_muted, bgcolor=pmi_bg, text_size=size.small)
    f_row(18, "AI Capex (Buyers) YoY", str.tostring(capexYoY, "0") + "%", bad_cay, capex_ok, "Quarterly", age_capex)
    f_row(19, "AI Capex (Buyers) QoQ", str.tostring(capexQoQ, "0") + "%", bad_caq, capex_ok, "Quarterly", age_capex)
    f_row(20, "AI Supply Health YoY", str.tostring(nvdaYoY, "0") + "%", bad_nvda, nvda_ok, "Quarterly", age_capex)
    f_row(21, "RAM stock pile", str.tostring(muInv, "0") + "d", bad_mu, mu_ok, "Quarterly", age_mu)

    f_row(22, "Digestion Ratio (ANET/NVDA)", str.tostring(digest_rat, "0.00"), bad_digestion, digest_ok, "Trend or Flash Crash", age_digest)
    f_row(23, "Fab Tool Strength (WFE vs SPY)", str.tostring(fab_rat, "0.00"), bad_fab, fab_ok, "Trend or Flash Crash", age_fab)

    f_section(24, "NUCLEAR & AI POWER", score_nuc, "☢️")
    sput_val_str = str.tostring(u_spread_pct, "0.1") + "%"
    f_row(25, "Spot Premium (SPUT vs Term)", sput_val_str, bad_sput, sput_ok, "Daily Spread", age_nuc)
    urnm_val_str = str.tostring(rs_roc, "0.1") + "%"
    f_row(26, "Retail Divergence (Vol Filter)", urnm_val_str, bad_urnm, urnm_ok, "21d ROC Ratio", age_nuc)

    f_row(27, "Utility Premium (VST/XLU)", str.tostring(util_rat, "0.00"), bad_util, util_ok, "Trend or Flash Crash", age_util)

    leu_stat = not leu_ok ? "n/a" : bad_leu ? "BREAKDOWN" : "HOLDING"
    leu_bg = f_zebra(28)
    leu_c = not leu_ok ? c_text_muted : bad_leu ? c_danger : c_success
    leu_status_bg = not leu_ok ? color.new(c_text_muted, 85) : bad_leu ? color.new(c_danger, 85) : color.new(c_success, 85)
    table.cell(dash, 0, 28, "   Enrichment Trend (LEU)", text_halign=text.align_left, text_color=c_text_primary, bgcolor=leu_bg)
    table.cell(dash, 1, 28, leu_stat, text_color=leu_c, bgcolor=leu_bg)
    table.cell(dash, 2, 28, not leu_ok ? "n/a" : bad_leu ? "⚠ RISK" : "✓ OK", bgcolor=leu_status_bg, text_color=leu_c, text_size=size.small)
    table.cell(dash, 3, 28, "vs 20W SMA", text_color=c_text_muted, bgcolor=leu_bg, text_size=size.small)
    table.cell(dash, 4, 28, age_nuc, text_color=c_text_muted, bgcolor=leu_bg, text_size=size.small)
    f_row(29, "AI/Power Robust (60d Corr)", str.tostring(ai_corr, "0.00"), bad_ai, ai_ok, "60d + Trend Filter", age_nuc)

var tbl = table.new(f_get_ledger_pos(), 5, 15, bgcolor=color.new(c_bg_main, 0), border_width=2, border_color=c_border_light, frame_color=c_bg_dark, frame_width=1)
c_header_bg = c_header_accent
c_accent_us = #00e676
c_accent_gl = #40c4ff
// Engine change: extra _ok flag -- an unresolved feed shows "n/a" instead of zeros.
f_ledger_row(_r, _l, _n, _p, _prec, _is_inverse, _ok, _age) =>
    if _ok or not compact
        delta = _n - _p
        eff_delta = _is_inverse ? (delta * -1) : delta
        d_col = not _ok ? c_text_muted : eff_delta > 0 ? c_success : eff_delta < 0 ? c_danger : c_text_muted
        row_bg = f_zebra(_r)
        table.cell(tbl, 0, _r, _l, bgcolor=row_bg, text_halign=text.align_left, text_color=c_text_primary, text_size=size.small)
        table.cell(tbl, 1, _r, _ok ? str.tostring(_n, _prec) : "n/a", bgcolor=row_bg, text_color=c_text_primary, text_size=size.small)
        table.cell(tbl, 2, _r, _ok ? str.tostring(_p, _prec) : "n/a", bgcolor=row_bg, text_color=c_text_secondary, text_size=size.small)
        table.cell(tbl, 3, _r, _ok ? (eff_delta > 0 ? "+" : "") + str.tostring(eff_delta, _prec) : "n/a", bgcolor=row_bg, text_color=d_col, text_size=size.small)
        table.cell(tbl, 4, _r, _ok ? _age : "n/a", bgcolor=row_bg, text_color=c_text_muted, text_size=size.tiny)

if barstate.islast and show_ledger
    table.cell(tbl, 0, 0, "📈 METRIC", bgcolor=c_header_bg, text_color=c_text_primary, text_size=size.small, text_halign=text.align_left)
    table.cell(tbl, 1, 0, "NOW",    bgcolor=c_header_bg, text_color=c_text_primary, text_size=size.small)
    table.cell(tbl, 2, 0, "OLD M",  bgcolor=c_header_bg, text_color=c_text_primary, text_size=size.small)
    table.cell(tbl, 3, 0, "Δ LIQ",  bgcolor=c_header_bg, text_color=c_text_primary, text_size=size.small)
    table.cell(tbl, 4, 0, "AGE",    bgcolor=c_header_bg, text_color=c_text_primary, text_size=size.small)
    f_ledger_row(1, "FED (WALCL) B", fed_n, fed_o, "#", false, fed_ok, age_fed)
    f_ledger_row(2, "   - TGA B",     tga_n, tga_o, "#", true,  tga_ok, age_fed)
    f_ledger_row(3, "   - RRP B",     rrp_n, rrp_o, "#", true,  rrp_ok, age_fed)
    f_ledger_row(4, "   + STABLES B", s_n,   s_o,   "#", false, stb_ok, age_crypto)
    u_delta = us_liq_now - us_liq_old
    us_bg = color.new(c_accent_us, 90)
    table.cell(tbl, 0, 5, "🇺🇸 US NET LIQUIDITY", bgcolor=us_bg, text_color=c_accent_us, text_halign=text.align_left, text_size=size.small)
    table.cell(tbl, 1, 5, us_ok ? str.tostring(us_liq_now, "0.1") + "B" : "n/a", bgcolor=us_bg, text_color=c_text_primary, text_size=size.small)
    table.cell(tbl, 2, 5, us_ok ? str.tostring(us_liq_old, "0.1") + "B" : "n/a", bgcolor=us_bg, text_color=c_text_secondary, text_size=size.small)
    table.cell(tbl, 3, 5, us_ok ? (u_delta > 0 ? "+" : "") + str.tostring(u_delta, "0.1") + "B" : "n/a", bgcolor=us_bg, text_color=not us_ok ? c_text_muted : u_delta >= 0 ? c_success : c_danger, text_size=size.small)
    table.cell(tbl, 4, 5, us_ok ? age_fed : "n/a", bgcolor=us_bg, text_color=c_text_muted, text_size=size.tiny)
    f_ledger_row(6, "CHINA M2 $T",  cn_now, cn_prev, "0.01", false, cn_ok, age_global)
    f_ledger_row(7, "EUROPE M2 $T", eu_now, eu_prev, "0.01", false, eu_ok, age_global)
    f_ledger_row(8, "JAPAN M2 $T",  jp_now, jp_prev, "0.01", false, jp_ok, age_global)

    cn_delta = cn_now - cn_prev
    eu_delta = eu_now - eu_prev
    jp_delta = jp_now - jp_prev
    g_now_sync = cn_now + eu_now + jp_now
    g_old_sync = cn_prev + eu_prev + jp_prev
    g_delta_sync = cn_delta + eu_delta + jp_delta

    gl_bg = color.new(c_accent_gl, 90)
    table.cell(tbl, 0, 9, "🌍 GLOBAL M2 TOTAL", bgcolor=gl_bg, text_color=c_accent_gl, text_halign=text.align_left, text_size=size.small)
    table.cell(tbl, 1, 9, gl_ok ? str.tostring(g_now_sync, "0.01") + "T" : "n/a",   bgcolor=gl_bg, text_color=c_text_primary, text_size=size.small)
    table.cell(tbl, 2, 9, gl_ok ? str.tostring(g_old_sync, "0.01") + "T" : "n/a",   bgcolor=gl_bg, text_color=c_text_secondary, text_size=size.small)
    table.cell(tbl, 3, 9, gl_ok ? (g_delta_sync > 0 ? "+" : "") + str.tostring(g_delta_sync, "0.01") + "T" : "n/a", bgcolor=gl_bg, text_color=not gl_ok ? c_text_muted : g_delta_sync >= 0 ? c_success : c_danger, text_size=size.small)
    table.cell(tbl, 4, 9, gl_ok ? age_global : "n/a", bgcolor=gl_bg, text_color=c_text_muted, text_size=size.tiny)
    f_ledger_row(10, "BETA (US %)",     beta_us,     0, "0.001", false, us_ok, age_fed)
    f_ledger_row(11, "BETA (GLOBAL %)", beta_global, 0, "0.001", false, gl_ok, age_global)

alertcondition(pulse_crash, "Pulse Crash", "Liquidity Pulse dropping fast")`,
  },
  {
    id: 'tv_candleking_mmc',
    name: 'Candle King MMC Toolkit (unofficial)',
    group: 'TradingView · My scripts',
    // Added verbatim from CandleKing/indicator/candleking_mmc_toolkit.pine (Pine v6), no edits.
    script: `// This Pine Script® code is subject to the terms of the Mozilla Public License 2.0 at https://mozilla.org/MPL/2.0/
// Candle King MMC Toolkit (unofficial)
// Built from "Candle King — Complete Trading Academy" (a book compiled from the public videos of @candleking19).
// It is NOT made, endorsed or checked by the channel's creator. Where the creator gave no numeric rule
// (wick ratios, zone width, how many bars, etc.) the value is an input you can tune, and the tooltip says so.
// Educational tool only. It does not predict prices and is not financial advice.

//@version=6
indicator("Candle King MMC Toolkit (unofficial)", shorttitle = "CK-MMC", overlay = true,
     max_boxes_count = 500, max_lines_count = 500, max_labels_count = 500)

// ─────────────────────────────────────────────────────────────────────────────── Inputs
const string G1 = "1 · Structure (swings, BOS / CHoCH)"
pivLen     = input.int(5, "Swing pivot length (bars each side)", minval = 2, maxval = 50, group = G1,
     tooltip = "How many bars on each side make a swing high/low. Not specified by the creator; tune it.")
showStruct = input.bool(true, "Show BOS / CHoCH", group = G1,
     tooltip = "Body close beyond the last swing. Trend-continuing break = BOS, trend-flipping break = CHoCH (SMC sense).")
htfTf      = input.timeframe("240", "Higher-timeframe bias", group = G1,
     tooltip = "The creator uses higher timeframes for direction and lower ones (5m minimum) for entry.")

const string G0 = "0 · Rules version"
rulesVer    = input.string("v2 creator-aligned", "Rules", options = ["v2 creator-aligned", "v1 original"], group = G0,
     tooltip = "v2: only the nearest reversal area per side, 200% area only after the 100% area fails, pattern tail must be inside the zone, no signals inside a stuck (non-tradeable) range. v1: the first version (more zones, more signals).")
hideBelow5  = input.bool(true, "Hide signals below 5-minute charts", group = G0,
     tooltip = "Creator: 5m is the smallest timeframe for entries; higher timeframes for the analysis area.")
htfZoneReq  = input.bool(false, "Also require the higher-timeframe reversal area", group = G0,
     tooltip = "Creator: the higher-timeframe reversal area sets the direction. Gives very few signals.")
bool V2 = rulesVer == "v2 creator-aligned"

const string G2 = "2 · Measured supply / demand (reversal areas)"
showProj   = input.bool(true, "Show measured projections", group = G2)
refMode    = input.string("Previous same-direction leg", "Reference move to copy",
     options = ["Previous same-direction leg", "Last opposite leg (mirror)"], group = G2,
     tooltip = "The creator copies a measured supply/demand forward but gives no single rule for which move to copy. Pick one.")
useBodies  = input.bool(true, "Measure body to body", group = G2, tooltip = "The creator measures legs body to body.")
zoneAtr    = input.float(0.25, "Reversal-area half-height (× ATR)", minval = 0.0, step = 0.05, group = G2,
     tooltip = "The creator draws a small box, not a line, but gives no width. Approximation.")
burstPct   = input.float(0.25, "Volume-burst depth beyond 100% (× leg)", minval = 0.0, step = 0.05, group = G2,
     tooltip = "Extra stretch beyond the reversal area where price may overshoot. The creator gives no fixed size. 0 hides it.")
showHalf   = input.bool(true, "Show 50% (half) area", group = G2)
showDouble = input.bool(true, "Show 200% (double) area", group = G2)
projBars   = input.int(60, "Extend zones forward (bars)", minval = 10, maxval = 400, group = G2)
maxProj    = input.int(3, "Keep last N projections", minval = 1, maxval = 20, group = G2)

const string G3 = "3 · Candles and engulfing modules"
naming     = input.string("Creator (by colour)", "Candle naming", options = ["Creator (by colour)", "Textbook (by trend)"], group = G3,
     tooltip = "Creator: green lower-wick = hammer, red = hanging man; green upper-wick = inverted hammer, red = shooting star. Textbook: named by prior trend.")
wickMult   = input.float(2.0, "Long wick ≥ × body", minval = 1.0, step = 0.1, group = G3, tooltip = "Not specified by the creator.")
oppWick    = input.float(0.25, "Opposite wick ≤ × range", minval = 0.0, maxval = 1.0, step = 0.05, group = G3, tooltip = "Not specified by the creator.")
dojiPct    = input.float(0.08, "Doji: body ≤ × range", minval = 0.0, maxval = 0.5, step = 0.01, group = G3)
spinPct    = input.float(0.30, "Spinning top: body ≤ × range", minval = 0.05, maxval = 0.6, step = 0.01, group = G3)
maruPct    = input.float(0.55, "Second candle: body ≥ × range", minval = 0.3, maxval = 1.0, step = 0.05, group = G3,
     tooltip = "Creator: the engulfing candle's body must be larger than its wicks; burned (wick-heavy) candles are rejected. This sets how strong.")
engulfRef  = input.string("First candle's high / low", "Second candle must close beyond", options = ["First candle's high / low", "First candle's body"], group = G3,
     tooltip = "The creator says the second candle 'closes above' the first but does not define the exact reference.")
shapeFirst = input.bool(true, "First candle must be a named shape", group = G3,
     tooltip = "Creator names every module by its first candle (hammer, hanging man, inverted hammer, shooting star, doji, spinning top). Untick to allow any candle.")
requireZone = input.bool(true, "Only show modules at a zone", group = G3,
     tooltip = "The creator wants patterns ON a pre-drawn zone (reversal area, half/double, IFC gap). Untick to see every module.")
showSingles = input.bool(false, "Label single reversal candles at zones", group = G3)

const string G4 = "4 · Liquidity, after effect, IFC, FMFR"
showSweep  = input.bool(true, "Liquidity sweeps", group = G4)
sweepShape = input.bool(true, "Sweep needs a rejection-shaped candle", group = G4,
     tooltip = "Creator: hammer/hanging man at lows, shooting star/inverted hammer at highs.")
showAE     = input.bool(true, "After effect (re-entry after a failed module)", group = G4)
aeWindow   = input.int(20, "After effect: max bars after failure", minval = 2, maxval = 200, group = G4, tooltip = "Not specified by the creator.")
aeProx     = input.float(1.0, "After effect: max distance from failed low/high (× ATR)", minval = 0.0, step = 0.1, group = G4, tooltip = "The creator says 'on the same extended zone'. Approximation.")
showIFC    = input.bool(true, "IFC + its gap (FVG) and gapism", group = G4)
ifcLook    = input.int(20, "IFC: biggest body / structure lookback (bars)", minval = 5, maxval = 200, group = G4, tooltip = "Not specified by the creator.")
showFM     = input.bool(true, "FMFR (first move fake, then reversal)", group = G4)
fmMin      = input.int(10, "FMFR: bars stuck between high and low", minval = 3, maxval = 200, group = G4, tooltip = "Not specified by the creator.")
fmWin      = input.int(10, "FMFR: bars allowed for the reversal", minval = 2, maxval = 100, group = G4, tooltip = "Not specified by the creator.")

const string G5 = "5 · Entry, stop and profit booking (creator's trade handling)"
showEntry  = input.bool(true, "Draw entry, stop, break-even and target on the latest module", group = G5)
entryMode  = input.string("Shifted limit 50–60%", "Entry", options = ["Shifted limit 50–60%", "Direct at close"], group = G5,
     tooltip = "Creator uses both: a direct entry at the close of the confirming candle, or a limit order in the 50–60% band of the two-candle pattern, which makes the stop smaller (DGJmijxkDAY @ 19:27). Only after the candle has closed (3Y1nAgVpOBQ @ 7:21).")
bandLo     = input.float(0.50, "Band from (retrace %)", minval = 0.0, maxval = 1.0, step = 0.05, group = G5)
bandHi     = input.float(0.60, "Band to (retrace %)", minval = 0.0, maxval = 1.0, step = 0.05, group = G5)
limitWait  = input.int(5, "Limit order valid for (bars)", minval = 1, maxval = 50, group = G5, tooltip = "Not specified by the creator.")
slBufAtr   = input.float(0.05, "Stop buffer beyond the pattern (× ATR)", minval = 0.0, step = 0.01, group = G5,
     tooltip = "Creator: stop a little beyond the entry pattern, about the spread (XRyWUsFZPNw @ 13:03).")
targetMode = input.string("Fixed R", "Target", options = ["Fixed R", "Opposing zone"], group = G5,
     tooltip = "Creator measures to the opposing zone or projects the earlier move (9FbzJ_GwWEU @ 0:00). Opposing zone = the nearest reversal area on the other side (v2 rules).")
rr1        = input.float(2.0, "First target / booking level (R)", minval = 0.5, step = 0.5, group = G5,
     tooltip = "Creator: close 90% at 1:2 or 1:2.5 (vcw66kJYtgk @ 1:08:07); a normal 1:2 or 1:3 is enough (HwTGSEijIsA @ 12:47).")
minRR      = input.float(2.0, "Opposing zone: skip if closer than (R)", minval = 0.5, step = 0.5, group = G5)
bookPct    = input.float(90.0, "Book at the first target (%)", minval = 10.0, maxval = 100.0, step = 5.0, group = G5,
     tooltip = "Creator's 90:10 ratio: 90% at the first target, 10% trails. 100 = close everything at the target.")
beAt       = input.float(1.2, "Move stop to break-even at (R, 0 = off)", minval = 0.0, step = 0.1, group = G5,
     tooltip = "Creator: after 1:1.2 the stop goes to entry (7IRghJxhgrE @ 0:00); 'if there is nothing, break-even; if there is something, trailing' (Y2P36CCB74U @ 1:13:42).")
useFeeCap  = input.bool(true, "Skip signals whose stop is too small for costs", group = G5,
     tooltip = "Creator: the stop should be at least about 10 times the costs (Ga9RVgtNwiM @ 13:48). In the backtest this was the biggest single improvement.")
feePct     = input.float(0.05, "Fee per side (%)", minval = 0.0, step = 0.01, group = G5,
     tooltip = "Your broker/exchange fee per side. Binance futures taker is about 0.05%.")
maxFeeShare = input.float(10.0, "Max round-trip costs as % of risk", minval = 1.0, maxval = 100.0, step = 1.0, group = G5,
     tooltip = "10% = stop at least 10x the round-trip costs (creator). 20% gives more signals.")
showTracker = input.bool(true, "Track each trade on the chart (hypothetical)", group = G5,
     tooltip = "Follows the latest signal with the rules above: fill, break-even, 90% booking, last 10% trailing at the biggest candle of the leg once a new high/low breaks, exit on a body close (vcw66kJYtgk @ 1:03:09). Fees included. Hypothetical, not a broker statement.")

const string G7 = "7 · Discipline (creator's psychology rules)"
dailyCap   = input.int(3, "Max trades per day (0 = off)", minval = 0, maxval = 20, group = G7,
     tooltip = "Creator: give yourself one, two or three trades a day (HwTGSEijIsA @ 33:22); he stops after three (Y2P36CCB74U @ 1:39:09).")
stopLosses = input.int(2, "Stop for the day after N losses in a row (0 = off)", minval = 0, maxval = 10, group = G7,
     tooltip = "His sheet shows a stop after consecutive losses, but the number is not readable in the captions: not specified by the creator.")
hideAfterLimit = input.bool(true, "Hide new signals after the daily limit", group = G7)

const string G6 = "6 · Dashboard and performance"
calcBars   = input.int(1500, "Analyse only the last N bars", minval = 200, maxval = 20000, group = G6,
     tooltip = "Keeps the script inside TradingView's calculation-time limit. Raise it on paid plans.")
showTable  = input.bool(true, "Show dashboard", group = G6)
tablePos   = input.string("Top right", "Position", options = ["Top right", "Bottom right", "Top left", "Bottom left"], group = G6)

// ─────────────────────────────────────────────────────────────────────────────── Colours
colDemand = #26a69a
colSupply = #ef5350
colPos    = #00bcd4   // positive engulfing (creator)
colBullE  = #4caf50   // bullish engulfing (creator's red-first family)
colNeg    = #ff9800   // negative engulfing (creator)
colBearE  = #e91e63   // bearish engulfing (creator's green-first family)
colAE     = #ab47bc
colIFC    = #2962ff
colGap    = #fbc02d

// ─────────────────────────────────────────────────────────────────────────────── Candle anatomy
atr   = ta.atr(14)
rng   = high - low
body  = math.abs(close - open)
upW   = high - math.max(open, close)
loW   = math.min(open, close) - low
isGreen = close > open
isRed   = close < open
isDoji  = rng > 0 and body <= dojiPct * rng
isSpin  = rng > 0 and not isDoji and body <= spinPct * rng and upW >= body and loW >= body
neutral = isDoji or isSpin
lowerWickShape = rng > 0 and not isDoji and loW >= wickMult * body and upW <= oppWick * rng
upperWickShape = rng > 0 and not isDoji and upW >= wickMult * body and loW <= oppWick * rng
strong  = rng > 0 and body > upW and body > loW and body >= maruPct * rng

bool inWin = last_bar_index - bar_index <= calcBars
hiBody = ta.highest(body, ifcLook)
hiHigh = ta.highest(high, ifcLook)
loLow  = ta.lowest(low, ifcLook)

// ─────────────────────────────────────────────────────────────────────────────── Zone registry
var array<float> zTop = array.new<float>()
var array<float> zBot = array.new<float>()
var array<int>   zDir = array.new<int>()     // +1 demand (expect up), -1 supply (expect down)
var array<int>   zExp = array.new<int>()
var array<box>   projBoxes = array.new<box>()
var array<line>  projLines = array.new<line>()

f_addZone(float top, float bot, int dir, int expBar) =>
    array.push(zTop, top)
    array.push(zBot, bot)
    array.push(zDir, dir)
    array.push(zExp, expBar)
    if array.size(zTop) > 120
        array.shift(zTop)
        array.shift(zBot)
        array.shift(zDir)
        array.shift(zExp)
    true

f_pruneZones() =>
    int n = array.size(zTop)
    if n > 0
        for i = n - 1 to 0
            if bar_index > array.get(zExp, i)
                array.remove(zTop, i)
                array.remove(zBot, i)
                array.remove(zDir, i)
                array.remove(zExp, i)
    true

f_inZone(int dir, float hi, float lo) =>
    bool hit = false
    int n = array.size(zTop)
    if n > 0
        for i = 0 to n - 1
            if array.get(zDir, i) == dir and bar_index <= array.get(zExp, i) and lo <= array.get(zTop, i) and hi >= array.get(zBot, i)
                hit := true
                break
    hit

// Copy a measured leg forward from startP. dir = +1 projects up (supply zones), -1 projects down (demand zones).
f_project(int startBar, float startP, float len, int dir) =>
    int right = bar_index + projBars
    float w = nz(atr) * zoneAtr
    color zc = dir > 0 ? colSupply : colDemand
    int zd = dir > 0 ? -1 : 1
    float full = startP + dir * len
    box bFull = box.new(startBar, full + w, right, full - w, border_color = zc, bgcolor = color.new(zc, 75),
         text = "Reversal area 100%", text_size = size.tiny, text_color = zc, text_halign = text.align_right)
    f_addZone(full + w, full - w, zd, right)
    box bBurst = na
    if burstPct > 0
        float bEnd = full + dir * (burstPct * len)
        bBurst := box.new(startBar, math.max(full + dir * w, bEnd), right, math.min(full + dir * w, bEnd), border_color = color.new(zc, 50),
             bgcolor = color.new(zc, 92), border_style = line.style_dotted, text = "Volume burst (approx.)", text_size = size.tiny,
             text_color = color.new(zc, 30), text_halign = text.align_right)
    box bHalf = na
    if showHalf
        float half = startP + dir * 0.5 * len
        bHalf := box.new(startBar, half + w * 0.5, right, half - w * 0.5, border_color = color.new(zc, 40), bgcolor = color.new(zc, 88),
             text = "50% half", text_size = size.tiny, text_color = color.new(zc, 20), text_halign = text.align_right)
        f_addZone(half + w * 0.5, half - w * 0.5, zd, right)
    box bDouble = na
    if showDouble
        float dbl = startP + dir * 2.0 * len
        bDouble := box.new(startBar, dbl + w, right, dbl - w, border_color = zc, bgcolor = color.new(zc, 82), border_style = line.style_dashed,
             text = "Double 200%", text_size = size.tiny, text_color = zc, text_halign = text.align_right)
        f_addZone(dbl + w, dbl - w, zd, right)
    array.push(projBoxes, bFull)
    array.push(projBoxes, bBurst)
    array.push(projBoxes, bHalf)
    array.push(projBoxes, bDouble)
    array.push(projLines, line.new(startBar, startP, right, startP, color = color.new(color.gray, 40), style = line.style_dotted))
    while array.size(projBoxes) > maxProj * 4
        box.delete(array.shift(projBoxes))
    while array.size(projLines) > maxProj
        line.delete(array.shift(projLines))
    true

// ─────────────────────────────────────────────────────────────────────────────── v2 nearest reversal areas (one per side)
var int   fmState = 0       // FMFR: 0 idle, 1 stuck, 2 first move up, -2 first move down
var float fmHi = na
var float fmLo = na
var float dTop = na
var float dBot = na
var float dDblTop = na
var float dDblBot = na
var int   dExp = na
var int   dState = 0
var bool  dReacted = false
var bool  dDblOn = false
var float dLen = na
var box   dBoxRA = na
var box   dBoxDbl = na
var box   dBoxBurst = na
var box   dBoxHalf = na
var float sTop = na
var float sBot = na
var float sDblTop = na
var float sDblBot = na
var int   sExp = na
var int   sState = 0
var bool  sReacted = false
var bool  sDblOn = false
var float sLen = na
var box   sBoxRA = na
var box   sBoxDbl = na
var box   sBoxBurst = na
var box   sBoxHalf = na

// ─────────────────────────────────────────────────────────────────────────────── Swings, legs, structure
ph = ta.pivothigh(high, pivLen, pivLen)
pl = ta.pivotlow(low, pivLen, pivLen)
phMeasure = useBodies ? math.max(open[pivLen], close[pivLen]) : high[pivLen]
plMeasure = useBodies ? math.min(open[pivLen], close[pivLen]) : low[pivLen]

var float lastPH = na
var int   lastPHBar = na
var float lastPHm = na
var bool  phBroken = true
var bool  phSwept = true
var float lastPL = na
var int   lastPLBar = na
var float lastPLm = na
var bool  plBroken = true
var bool  plSwept = true
var float upLen = na
var float dnLen = na
var int   trend = 0

if not na(ph)
    if not na(lastPLm) and lastPLBar < bar_index - pivLen
        upLen := phMeasure - lastPLm
    lastPH := ph
    lastPHBar := bar_index - pivLen
    lastPHm := phMeasure
    phBroken := false
    phSwept := false
    float ref = refMode == "Previous same-direction leg" ? dnLen : upLen
    if inWin and not na(ref) and ref > 0
        if not V2
            if showProj
                f_project(lastPHBar, phMeasure, ref, -1)
        else
            float w = nz(atr) * zoneAtr
            float lv = phMeasure + (-1) * ref
            dTop := lv + w
            dBot := lv - w
            dDblTop := phMeasure + (-1) * 2 * ref + w
            dDblBot := phMeasure + (-1) * 2 * ref - w
            dExp := bar_index + projBars
            dState := 0
            dReacted := false
            dDblOn := false
            dLen := ref
            box.delete(dBoxRA)
            box.delete(dBoxDbl)
            box.delete(dBoxBurst)
            box.delete(dBoxHalf)
            if showProj
                dBoxRA := box.new(lastPHBar, dTop, dExp, dBot, border_color = colDemand, bgcolor = color.new(colDemand, 75),
                     text = "Reversal area 100% (nearest)", text_size = size.tiny, text_color = colDemand, text_halign = text.align_right)
                if showHalf
                    float hv = phMeasure + (-1) * 0.5 * ref
                    dBoxHalf := box.new(lastPHBar, hv + w * 0.5, dExp, hv - w * 0.5, border_color = color.new(colDemand, 60), bgcolor = color.new(colDemand, 92),
                         text = "50% half", text_size = size.tiny, text_color = color.new(colDemand, 30), text_halign = text.align_right)

if not na(pl)
    if not na(lastPHm) and lastPHBar < bar_index - pivLen
        dnLen := lastPHm - plMeasure
    lastPL := pl
    lastPLBar := bar_index - pivLen
    lastPLm := plMeasure
    plBroken := false
    plSwept := false
    float ref = refMode == "Previous same-direction leg" ? upLen : dnLen
    if inWin and not na(ref) and ref > 0
        if not V2
            if showProj
                f_project(lastPLBar, plMeasure, ref, 1)
        else
            float w = nz(atr) * zoneAtr
            float lv = plMeasure + (1) * ref
            sTop := lv + w
            sBot := lv - w
            sDblTop := plMeasure + (1) * 2 * ref + w
            sDblBot := plMeasure + (1) * 2 * ref - w
            sExp := bar_index + projBars
            sState := 0
            sReacted := false
            sDblOn := false
            sLen := ref
            box.delete(sBoxRA)
            box.delete(sBoxDbl)
            box.delete(sBoxBurst)
            box.delete(sBoxHalf)
            if showProj
                sBoxRA := box.new(lastPLBar, sTop, sExp, sBot, border_color = colSupply, bgcolor = color.new(colSupply, 75),
                     text = "Reversal area 100% (nearest)", text_size = size.tiny, text_color = colSupply, text_halign = text.align_right)
                if showHalf
                    float hv = plMeasure + (1) * 0.5 * ref
                    sBoxHalf := box.new(lastPLBar, hv + w * 0.5, sExp, hv - w * 0.5, border_color = color.new(colSupply, 60), bgcolor = color.new(colSupply, 92),
                         text = "50% half", text_size = size.tiny, text_color = color.new(colSupply, 30), text_halign = text.align_right)

// v2: the 200% (double) area appears only after price closes through the 100% area without a pattern there
if V2 and inWin
    if not na(dTop) and dState == 0 and bar_index <= dExp and close < dBot
        dState := 1
        if not dReacted
            dDblOn := true
            if showProj and showDouble
                dBoxDbl := box.new(bar_index, dDblTop, dExp, dDblBot, border_color = colDemand, bgcolor = color.new(colDemand, 82), border_style = line.style_dashed,
                     text = "Double 200% (100% failed)", text_size = size.tiny, text_color = colDemand, text_halign = text.align_right)
            if showProj and burstPct > 0
                dBoxBurst := box.new(bar_index, dBot, dExp, dBot - burstPct * dLen, border_color = color.new(colDemand, 50), bgcolor = color.new(colDemand, 92),
                     border_style = line.style_dotted, text = "Volume burst (approx.)", text_size = size.tiny, text_color = color.new(colDemand, 30), text_halign = text.align_right)
    if not na(sTop) and sState == 0 and bar_index <= sExp and close > sTop
        sState := 1
        if not sReacted
            sDblOn := true
            if showProj and showDouble
                sBoxDbl := box.new(bar_index, sDblTop, sExp, sDblBot, border_color = colSupply, bgcolor = color.new(colSupply, 82), border_style = line.style_dashed,
                     text = "Double 200% (100% failed)", text_size = size.tiny, text_color = colSupply, text_halign = text.align_right)
            if showProj and burstPct > 0
                sBoxBurst := box.new(bar_index, sTop + burstPct * sLen, sExp, sTop, border_color = color.new(colSupply, 50), bgcolor = color.new(colSupply, 92),
                     border_style = line.style_dotted, text = "Volume burst (approx.)", text_size = size.tiny, text_color = color.new(colSupply, 30), text_halign = text.align_right)

int prevTrend = trend
bool bosBull   = false
bool chochBull = false
bool bosBear   = false
bool chochBear = false
if not phBroken and not na(lastPH) and close > lastPH
    phBroken := true
    chochBull := prevTrend < 0
    bosBull := not chochBull
    trend := 1
    if showStruct and inWin
        line.new(lastPHBar, lastPH, bar_index, lastPH, color = colDemand, style = line.style_dashed)
        label.new(math.round((lastPHBar + bar_index) / 2), lastPH, chochBull ? "CHoCH" : "BOS", style = label.style_label_down,
             color = color(na), textcolor = colDemand, size = size.tiny)
if not plBroken and not na(lastPL) and close < lastPL
    plBroken := true
    chochBear := prevTrend > 0
    bosBear := not chochBear
    trend := -1
    if showStruct and inWin
        line.new(lastPLBar, lastPL, bar_index, lastPL, color = colSupply, style = line.style_dashed)
        label.new(math.round((lastPLBar + bar_index) / 2), lastPL, chochBear ? "CHoCH" : "BOS", style = label.style_label_up,
             color = color(na), textcolor = colSupply, size = size.tiny)

// Higher-timeframe structure bias (non-repainting: previous closed HTF bar)
f_trend(int len) =>
    var float hp = na
    var float lp = na
    var int t = 0
    float p1 = ta.pivothigh(high, len, len)
    float p2 = ta.pivotlow(low, len, len)
    if not na(p1)
        hp := p1
    if not na(p2)
        lp := p2
    if not na(hp) and close > hp
        t := 1
        hp := na
    if not na(lp) and close < lp
        t := -1
        lp := na
    t
htfTrend = request.security(syminfo.tickerid, htfTf, f_trend(pivLen)[1], lookahead = barmerge.lookahead_on)

f_htfZones(int len, float zm) =>
    var float hpm = na
    var float lpm = na
    var int hpb = na
    var int lpb = na
    var float uL = na
    var float dL = na
    var float zdT = na
    var float zdB = na
    var float zsT = na
    var float zsB = na
    float p1 = ta.pivothigh(high, len, len)
    float p2 = ta.pivotlow(low, len, len)
    float w = nz(ta.atr(14)) * zm
    float mh = math.max(open[len], close[len])
    float ml = math.min(open[len], close[len])
    if not na(p1)
        if not na(lpm) and lpb < bar_index - len
            uL := mh - lpm
        hpm := mh
        hpb := bar_index - len
        if not na(dL) and dL > 0
            zdT := mh - dL + w
            zdB := mh - dL - w
    if not na(p2)
        if not na(hpm) and hpb < bar_index - len
            dL := hpm - ml
        lpm := ml
        lpb := bar_index - len
        if not na(uL) and uL > 0
            zsT := ml + uL + w
            zsB := ml + uL - w
    [zdT[1], zdB[1], zsT[1], zsB[1]]
[hdT, hdB, hsT, hsB] = request.security(syminfo.tickerid, htfTf, f_htfZones(pivLen, zoneAtr), lookahead = barmerge.lookahead_on)

// ─────────────────────────────────────────────────────────────────────────────── Candle names
f_name(bool lws, bool uws, bool g, bool r, bool dj, bool sp, int tr) =>
    bool creator = naming == "Creator (by colour)"
    string n = g ? "Green candle" : "Red candle"
    if lws
        n := creator ? (g ? "Hammer" : r ? "Hanging man" : "Hammer shape") : (tr <= 0 ? "Hammer" : "Hanging man")
    else if uws
        n := creator ? (g ? "Inverted hammer" : r ? "Shooting star" : "Inverted shape") : (tr <= 0 ? "Inverted hammer" : "Shooting star")
    else if dj
        n := "Doji"
    else if sp
        n := "Spinning top"
    n

firstName = f_name(lowerWickShape[1], upperWickShape[1], isGreen[1], isRed[1], isDoji[1], isSpin[1], trend[1])
thisName  = f_name(lowerWickShape, upperWickShape, isGreen, isRed, isDoji, isSpin, trend)

// ─────────────────────────────────────────────────────────────────────────────── Engulfing modules (creator's 4 families)
float bullRef = engulfRef == "First candle's high / low" ? high[1] : math.max(open[1], close[1])
float bearRef = engulfRef == "First candle's high / low" ? low[1] : math.min(open[1], close[1])
bool bullSecondAny = isGreen and strong and close > bullRef
bool bearSecondAny = isRed and strong and close < bearRef
bool firstNeutral = neutral[1]
bool firstShaped = not shapeFirst or lowerWickShape[1] or upperWickShape[1] or neutral[1]
bool bullSecond = bullSecondAny and firstShaped
bool bearSecond = bearSecondAny and firstShaped
bool posEngRaw  = bullSecond and (isGreen[1] or firstNeutral)          // green/neutral first + green second
bool bullEngRaw = bullSecond and isRed[1] and not firstNeutral          // red first + green second
bool negEngRaw  = bearSecond and (isRed[1] or firstNeutral)            // red/neutral first + red second
bool bearEngRaw = bearSecond and isGreen[1] and not firstNeutral        // green first + red second

float modHi = math.max(high, high[1])
float modLo = math.min(low, low[1])
if inWin and bar_index % 20 == 0
    f_pruneZones()
bool bullAtZone = false
bool bearAtZone = false
if not V2 and requireZone and inWin and (posEngRaw or bullEngRaw)
    bullAtZone := f_inZone(1, modHi, modLo)
if not V2 and requireZone and inWin and (negEngRaw or bearEngRaw)
    bearAtZone := f_inZone(-1, modHi, modLo)
// v2: the pattern's tail (module low for buys, high for sells) must sit inside the nearest zone
float dTol = 0.5 * (dTop - dBot)
float sTol = 0.5 * (sTop - sBot)
bool bullOnRA  = V2 and not na(dTop) and bar_index <= dExp and modLo >= dBot - dTol and modLo <= dTop
bool bullOnDbl = V2 and dDblOn and bar_index <= dExp and modLo >= dDblBot - dTol and modLo <= dDblTop
bool bearOnRA  = V2 and not na(sTop) and bar_index <= sExp and modHi <= sTop + sTol and modHi >= sBot
bool bearOnDbl = V2 and sDblOn and bar_index <= sExp and modHi <= sDblTop + sTol and modHi >= sDblBot
bool bullZoneOk = V2 ? (bullOnRA or bullOnDbl) : bullAtZone
bool bearZoneOk = V2 ? (bearOnRA or bearOnDbl) : bearAtZone
bool inStuck = V2 and fmState == 1 and close <= fmHi and close >= fmLo
bool tfOkSig = not hideBelow5 or timeframe.in_seconds() >= 300
bool htfBullOk = not htfZoneReq or (not na(hdT) and modLo <= hdT and modHi >= hdB)
bool htfBearOk = not htfZoneReq or (not na(hsT) and modLo <= hsT and modHi >= hsB)
// discipline: trades per day and losses in a row
var int dayTrades = 0
var int dayLossRun = 0
if ta.change(time("D")) != 0
    dayTrades := 0
    dayLossRun := 0
bool dayLimitHit = (dailyCap > 0 and dayTrades >= dailyCap) or (stopLosses > 0 and dayLossRun >= stopLosses)
bool discOk = not hideAfterLimit or not dayLimitHit
// planned entry / stop for a module formed on this bar
float midPct = (bandLo + bandHi) / 2
bool direct = entryMode == "Direct at close"
float stopBull = modLo - slBufAtr * nz(atr)
float stopBear = modHi + slBufAtr * nz(atr)
float entBull = direct ? close : modHi - midPct * (modHi - modLo)
float entBear = direct ? close : modLo + midPct * (modHi - modLo)
float riskBull = entBull - stopBull
float riskBear = stopBear - entBear
bool feeOkBull = not useFeeCap or (riskBull > 0 and 2 * feePct / 100 * close <= maxFeeShare / 100 * riskBull)
bool feeOkBear = not useFeeCap or (riskBear > 0 and 2 * feePct / 100 * close <= maxFeeShare / 100 * riskBear)
float oppBull = V2 and not na(sBot) and bar_index <= sExp and sBot > close ? sBot : na
float oppBear = V2 and not na(dTop) and bar_index <= dExp and dTop < close ? dTop : na
bool tgtOkBull = targetMode == "Fixed R" or (not na(oppBull) and riskBull > 0 and (oppBull - entBull) / riskBull >= minRR)
bool tgtOkBear = targetMode == "Fixed R" or (not na(oppBear) and riskBear > 0 and (entBear - oppBear) / riskBear >= minRR)
bool gateBull = inWin and tfOkSig and not inStuck and htfBullOk and feeOkBull and tgtOkBull and discOk
bool gateBear = inWin and tfOkSig and not inStuck and htfBearOk and feeOkBear and tgtOkBear and discOk
var int skippedFee = 0
if inWin and tfOkSig and ((not feeOkBull and (posEngRaw or bullEngRaw)) or (not feeOkBear and (negEngRaw or bearEngRaw)))
    skippedFee += 1
bool posEng  = gateBull and posEngRaw and (not requireZone or bullZoneOk)
bool bullEng = gateBull and bullEngRaw and (not requireZone or bullZoneOk)
bool negEng  = gateBear and negEngRaw and (not requireZone or bearZoneOk)
bool bearEng = gateBear and bearEngRaw and (not requireZone or bearZoneOk)
if bullOnRA and (posEngRaw or bullEngRaw)
    dReacted := true
if bearOnRA and (negEngRaw or bearEngRaw)
    sReacted := true

var string lastPattern = "—"

// ─────────────────────────────────────────────────────────────────────────────── After effect
var float bModLow = na
var bool  bFailed = false
var int   bFailBar = na
var float sModHigh = na
var bool  sFailed = false
var int   sFailBar = na

bool aeBull = gateBull and (not V2 or not requireZone or bullZoneOk) and showAE and bFailed and bar_index - bFailBar <= aeWindow and lowerWickShape[1] and bullSecond and low[1] <= bModLow + aeProx * nz(atr)
bool aeBear = gateBear and (not V2 or not requireZone or bearZoneOk) and showAE and sFailed and bar_index - sFailBar <= aeWindow and upperWickShape[1] and bearSecond and high[1] >= sModHigh - aeProx * nz(atr)

if not bFailed and not na(bModLow) and low < bModLow and not (posEngRaw or bullEngRaw)
    bFailed := true
    bFailBar := bar_index
if bFailed and bar_index - bFailBar > aeWindow
    bFailed := false
    bModLow := na
if posEngRaw or bullEngRaw
    bModLow := modLo
    bFailed := false

if not sFailed and not na(sModHigh) and high > sModHigh and not (negEngRaw or bearEngRaw)
    sFailed := true
    sFailBar := bar_index
if sFailed and bar_index - sFailBar > aeWindow
    sFailed := false
    sModHigh := na
if negEngRaw or bearEngRaw
    sModHigh := modHi
    sFailed := false

// ─────────────────────────────────────────────────────────────────────────────── Module labels
f_modLabel(bool bull, string family, color c) =>
    string txt = firstName + "\\n" + family
    label.new(bar_index, bull ? low : high, txt, yloc = bull ? yloc.belowbar : yloc.abovebar,
         style = bull ? label.style_label_up : label.style_label_down, color = color.new(c, 15), textcolor = color.white, size = size.small,
         tooltip = "Creator's engulfing family is decided by the FIRST candle's colour. Wait for the close; confirm the zone yourself.")
    true

if aeBull
    label.new(bar_index, low, "After effect ▲\\n" + firstName, yloc = yloc.belowbar, style = label.style_label_up,
         color = color.new(colAE, 10), textcolor = color.white, size = size.small,
         tooltip = "Earlier bullish module failed (its low broke); a new lower-wick candle + strong green candle formed near it.")
    lastPattern := "After effect ▲"
else if posEng
    f_modLabel(true, "Positive engulfing", colPos)
    lastPattern := firstName + " positive engulfing"
else if bullEng
    f_modLabel(true, "Bullish engulfing", colBullE)
    lastPattern := firstName + " bullish engulfing"

if aeBear
    label.new(bar_index, high, "After effect ▼\\n" + firstName, yloc = yloc.abovebar, style = label.style_label_down,
         color = color.new(colAE, 10), textcolor = color.white, size = size.small,
         tooltip = "Earlier bearish module failed (its high broke); a new upper-wick candle + strong red candle formed near it.")
    lastPattern := "After effect ▼"
else if negEng
    f_modLabel(false, "Negative engulfing", colNeg)
    lastPattern := firstName + " negative engulfing"
else if bearEng
    f_modLabel(false, "Bearish engulfing", colBearE)
    lastPattern := firstName + " bearish engulfing"

if aeBull
    bFailed := false
if aeBear
    sFailed := false

if showSingles and inWin and (lowerWickShape or upperWickShape or isDoji) and (f_inZone(1, high, low) or f_inZone(-1, high, low))
    label.new(bar_index, high, thisName, yloc = yloc.abovebar, style = label.style_none, textcolor = color.gray, size = size.tiny)

// ─────────────────────────────────────────────────────────────────────────────── Entry, stop, break-even, target (latest module)
var box   eBand = na
var line  eEnt = na
var line  eSL = na
var line  eBE = na
var line  eT1 = na
var label eLbl = na
bool bullEntry = aeBull or posEng or bullEng
bool bearEntry = aeBear or negEng or bearEng
if showEntry and (bullEntry or bearEntry)
    box.delete(eBand)
    line.delete(eEnt)
    line.delete(eSL)
    line.delete(eBE)
    line.delete(eT1)
    label.delete(eLbl)
    int dir = bullEntry ? 1 : -1
    float ent = dir == 1 ? entBull : entBear
    float stp = dir == 1 ? stopBull : stopBear
    float rk = (ent - stp) * dir
    float opp = dir == 1 ? oppBull : oppBear
    float t1 = targetMode == "Opposing zone" and not na(opp) ? opp : ent + dir * rr1 * rk
    float t1R = rk > 0 ? (t1 - ent) * dir / rk : na
    int x2 = bar_index + 20
    color ec = dir == 1 ? colDemand : colSupply
    if direct
        eEnt := line.new(bar_index, ent, x2, ent, color = ec, width = 2)
    else
        float bA = dir == 1 ? modHi - bandLo * (modHi - modLo) : modLo + bandLo * (modHi - modLo)
        float bB = dir == 1 ? modHi - bandHi * (modHi - modLo) : modLo + bandHi * (modHi - modLo)
        eBand := box.new(bar_index - 1, math.max(bA, bB), x2, math.min(bA, bB), border_color = ec, bgcolor = color.new(ec, 80),
             text = "50–60% limit band", text_size = size.tiny, text_color = ec)
    eSL := line.new(bar_index - 1, stp, x2, stp, color = colSupply, width = 2)
    if beAt > 0
        eBE := line.new(bar_index, ent + dir * beAt * rk, x2, ent + dir * beAt * rk, color = color.gray, style = line.style_dotted)
    eT1 := line.new(bar_index - 1, t1, x2, t1, color = colDemand, style = line.style_dashed)
    eLbl := label.new(x2, t1, (bookPct < 100 ? "Book " + str.tostring(bookPct) + "% at " : "Target ") + str.tostring(t1R, "#.#") + "R" +
         (beAt > 0 ? " · BE at " + str.tostring(beAt) + "R" : "") + (bookPct < 100 ? " · rest trails" : ""),
         style = label.style_label_left, color = color(na), textcolor = color.gray, size = size.tiny)

// ─────────────────────────────────────────────────────────────────────────────── Trade tracker (hypothetical, one trade at a time)
var int   tState = 0          // 0 flat, 1 limit waiting, 2 open, 3 runner after booking
var int   tDir = 0
var int   tSigBar = na
var float tEntry = na
var float tStop = na
var float tCur = na
var float tRisk = na
var float tTP1R = na
var float tLimit = na
var float tBooked = 0.0
var float tBest = na
var float tBigBody = 0.0
var float tBigExt = na
var bool  tBEdone = false
var int   stTrades = 0
var int   stWins = 0
var int   stLoss = 0
var int   stBE = 0
var float stR = 0.0
var string tStatus = "Flat"
bool evBook = false
bool evBE = false
bool evExit = false
float exitR = na
string exitTxt = ""
bool tick = showTracker and inWin and barstate.isconfirmed
if tick
    if tState == 1
        if bar_index - tSigBar > limitWait
            tState := 0
            tStatus := "Limit expired (no fill)"
            label.new(bar_index, tDir == 1 ? low : high, "Limit expired", yloc = tDir == 1 ? yloc.belowbar : yloc.abovebar, style = label.style_none, textcolor = color.gray, size = size.tiny)
        else if (tDir == 1 and low <= tLimit) or (tDir == -1 and high >= tLimit)
            tEntry := tDir == 1 ? math.min(open, tLimit) : math.max(open, tLimit)
            tRisk := (tEntry - tStop) * tDir
            tCur := tStop
            tBest := tEntry
            tState := tRisk > 0 ? 2 : 0
            if tState == 2
                dayTrades += 1
                tStatus := "Open (limit filled)"
    if tState == 2
        bool slHit = tDir == 1 ? low <= tCur : high >= tCur
        float fav = tDir == 1 ? high - tEntry : tEntry - low
        if slHit
            exitR := (tCur - tEntry) * tDir / tRisk
            exitTxt := tBEdone ? "Exit at break-even" : "Stop loss"
        else if fav >= tTP1R * tRisk
            if bookPct >= 100
                exitR := tTP1R
                exitTxt := "Target hit"
            else
                tBooked := bookPct / 100 * tTP1R
                tState := 3
                tCur := tEntry
                tBest := tDir == 1 ? high : low
                evBook := true
                tStatus := "Booked " + str.tostring(bookPct) + "% · runner trailing"
                label.new(bar_index, tDir == 1 ? high : low, "Booked " + str.tostring(bookPct) + "% at " + str.tostring(tTP1R, "#.#") + "R",
                     yloc = tDir == 1 ? yloc.abovebar : yloc.belowbar, style = tDir == 1 ? label.style_label_down : label.style_label_up,
                     color = color.new(colDemand, 20), textcolor = color.white, size = size.tiny)
        else if beAt > 0 and not tBEdone and fav >= beAt * tRisk
            tCur := tEntry
            tBEdone := true
            evBE := true
            tStatus := "Stop moved to break-even"
            label.new(bar_index, tDir == 1 ? high : low, "BE", yloc = tDir == 1 ? yloc.abovebar : yloc.belowbar, style = label.style_none, textcolor = color.gray, size = size.tiny)
    else if tState == 3
        if (tDir == 1 and high > tBest) or (tDir == -1 and low < tBest)
            tBest := tDir == 1 ? high : low
            if not na(tBigExt)
                tCur := tDir == 1 ? math.max(tCur, tBigExt) : math.min(tCur, tBigExt)
        if (tDir == 1 and close < tCur) or (tDir == -1 and close > tCur)
            exitR := tBooked + (1 - bookPct / 100) * (close - tEntry) * tDir / tRisk
            exitTxt := "Runner closed (trail)"
    if tState >= 2 and ((tDir == 1 and close > open) or (tDir == -1 and close < open)) and body > tBigBody
        tBigBody := body
        tBigExt := tDir == 1 ? low : high
    if not na(exitR)
        float rNet = exitR - 2 * feePct / 100 * tEntry / tRisk
        stTrades += 1
        stR += rNet
        if rNet > 0.05
            stWins += 1
        else if rNet < -0.05
            stLoss += 1
        else
            stBE += 1
        dayLossRun := rNet < 0 ? dayLossRun + 1 : 0
        evExit := true
        tState := 0
        tStatus := exitTxt + " (" + str.tostring(rNet, "#.##") + "R)"
        label.new(bar_index, tDir == 1 ? high : low, exitTxt + "\\n" + (rNet >= 0 ? "+" : "") + str.tostring(rNet, "#.##") + "R",
             yloc = tDir == 1 ? yloc.abovebar : yloc.belowbar, style = tDir == 1 ? label.style_label_down : label.style_label_up,
             color = rNet >= 0 ? color.new(colDemand, 10) : color.new(colSupply, 10), textcolor = color.white, size = size.tiny)
    if tState == 0 and (bullEntry or bearEntry)
        tDir := bullEntry ? 1 : -1
        tStop := tDir == 1 ? stopBull : stopBear
        float est = tDir == 1 ? entBull : entBear
        float estRisk = (est - tStop) * tDir
        float oppL = tDir == 1 ? oppBull : oppBear
        tTP1R := targetMode == "Opposing zone" and not na(oppL) and estRisk > 0 ? (oppL - est) * tDir / estRisk : rr1
        tBooked := 0.0
        tBEdone := false
        tBigBody := 0.0
        tBigExt := na
        tSigBar := bar_index
        if direct
            tEntry := close
            tRisk := estRisk
            tCur := tStop
            tBest := close
            tState := tRisk > 0 ? 2 : 0
            if tState == 2
                dayTrades += 1
                tStatus := "Open (direct entry)"
        else
            tLimit := est
            tState := 1
            tStatus := "Limit order waiting"

// ─────────────────────────────────────────────────────────────────────────────── Liquidity sweeps
bool sweepLow  = false
bool sweepHigh = false
var string lastSweep = "—"
if showSweep and inWin and not na(lastPL) and not plSwept and bar_index > lastPLBar + pivLen
    bool oneBar = low < lastPL and close > lastPL and (not sweepShape or lowerWickShape)
    bool twoBar = low[1] < lastPL and close[1] < lastPL and close > lastPL and isGreen and (not sweepShape or lowerWickShape[1])
    if oneBar or twoBar
        sweepLow := true
        plSwept := true
        label.new(bar_index, low, "Sweep", yloc = yloc.belowbar, style = label.style_triangleup, color = colDemand, textcolor = colDemand, size = size.tiny)
        line.new(lastPLBar, lastPL, bar_index, lastPL, color = color.new(colDemand, 30), style = line.style_dotted)
        lastSweep := "Low swept ▲"
    else if close[1] < lastPL and close < lastPL
        plSwept := true   // bodies keep closing below: continuation, not a sweep
if showSweep and inWin and not na(lastPH) and not phSwept and bar_index > lastPHBar + pivLen
    bool oneBar = high > lastPH and close < lastPH and (not sweepShape or upperWickShape)
    bool twoBar = high[1] > lastPH and close[1] > lastPH and close < lastPH and isRed and (not sweepShape or upperWickShape[1])
    if oneBar or twoBar
        sweepHigh := true
        phSwept := true
        label.new(bar_index, high, "Sweep", yloc = yloc.abovebar, style = label.style_triangledown, color = colSupply, textcolor = colSupply, size = size.tiny)
        line.new(lastPHBar, lastPH, bar_index, lastPH, color = color.new(colSupply, 30), style = line.style_dotted)
        lastSweep := "High swept ▼"
    else if close[1] > lastPH and close > lastPH
        phSwept := true

// ─────────────────────────────────────────────────────────────────────────────── IFC, its gap and gapism
var array<box> ifcBoxes = array.new<box>()
var array<int> ifcDirs  = array.new<int>()
var array<int> ifcState = array.new<int>()   // 0 fresh gap, 1 touched once (leftover = gapism)
bool ifcBull = showIFC and inWin and isGreen[1] and body[1] >= nz(hiBody[2]) and body[1] > body[2] and body[1] > body and close[1] > nz(hiHigh[2])
bool ifcBear = showIFC and inWin and isRed[1] and body[1] >= nz(hiBody[2]) and body[1] > body[2] and body[1] > body and close[1] < nz(loLow[2], low[2])
if ifcBull
    label.new(bar_index - 1, low[1], "IFC", yloc = yloc.belowbar, style = label.style_label_up, color = color.new(colIFC, 20), textcolor = color.white, size = size.tiny,
         tooltip = "Biggest candle of the lookback that broke the prior high, with smaller candles either side.")
    if low > high[2]
        array.push(ifcBoxes, box.new(bar_index - 2, low, bar_index + 1, high[2], border_color = colIFC, bgcolor = color.new(colIFC, 80), text = "IFC gap", text_size = size.tiny, text_color = colIFC))
        array.push(ifcDirs, 1)
        array.push(ifcState, 0)
        if not V2
            f_addZone(low, high[2], 1, bar_index + projBars * 2)
if ifcBear
    label.new(bar_index - 1, high[1], "IFC", yloc = yloc.abovebar, style = label.style_label_down, color = color.new(colIFC, 20), textcolor = color.white, size = size.tiny,
         tooltip = "Biggest candle of the lookback that broke the prior low, with smaller candles either side.")
    if high < low[2]
        array.push(ifcBoxes, box.new(bar_index - 2, low[2], bar_index + 1, high, border_color = colIFC, bgcolor = color.new(colIFC, 80), text = "IFC gap", text_size = size.tiny, text_color = colIFC))
        array.push(ifcDirs, -1)
        array.push(ifcState, 0)
        if not V2
            f_addZone(low[2], high, -1, bar_index + projBars * 2)

int nIfc = array.size(ifcBoxes)
if nIfc > 0 and not (ifcBull or ifcBear)
    for i = nIfc - 1 to 0
        box bx = array.get(ifcBoxes, i)
        float top = box.get_top(bx)
        float bot = box.get_bottom(bx)
        int d = array.get(ifcDirs, i)
        bool filled = d == 1 ? low <= bot : high >= top
        bool touched = d == 1 ? low < top : high > bot
        if filled
            box.set_right(bx, bar_index)
            box.set_bgcolor(bx, color.new(color.gray, 88))
            box.set_border_color(bx, color.new(color.gray, 60))
            array.remove(ifcBoxes, i)
            array.remove(ifcDirs, i)
            array.remove(ifcState, i)
        else if touched
            if d == 1
                box.set_top(bx, low)
            else
                box.set_bottom(bx, high)
            box.set_bgcolor(bx, color.new(colGap, 75))
            box.set_border_color(bx, colGap)
            box.set_text(bx, "Gapism (unfilled)")
            box.set_text_color(bx, colGap)
            box.set_right(bx, bar_index + 1)
            array.set(ifcState, i, 1)
        else
            box.set_right(bx, bar_index + 1)
while array.size(ifcBoxes) > 40
    array.shift(ifcBoxes)
    array.shift(ifcDirs)
    array.shift(ifcState)

// ─────────────────────────────────────────────────────────────────────────────── FMFR (first move fake, then reversal)
var int   fmBar = na
var int   lastOutBar = 0
var box   fmBox = na
bool fmUp = false
bool fmDown = false
bool frBull = false
bool frBear = false
if not na(lastPH) and not na(lastPL) and (close > lastPH or close < lastPL)
    lastOutBar := bar_index
bool stuck = not na(lastPH) and not na(lastPL) and lastPH > lastPL and bar_index - math.max(lastPHBar, lastPLBar, lastOutBar) >= fmMin
if showFM and inWin
    if fmState == 0 and stuck
        fmState := 1
        fmHi := lastPH
        fmLo := lastPL
        fmBox := box.new(math.min(lastPHBar, lastPLBar), fmHi, bar_index, fmLo, border_color = color.new(color.gray, 40), bgcolor = color.new(color.gray, 92),
             text = V2 ? "Stuck: no-trade zone (dual direction)" : "Stuck: dual direction", text_size = size.tiny, text_color = color.gray, text_valign = text.align_top)
    else if fmState == 1
        box.set_right(fmBox, bar_index)
        if close > fmHi
            fmState := 2
            fmBar := bar_index
            fmUp := true
            label.new(bar_index, high, "FM? (first move up)", yloc = yloc.abovebar, style = label.style_none, textcolor = color.gray, size = size.tiny)
        else if close < fmLo
            fmState := -2
            fmBar := bar_index
            fmDown := true
            label.new(bar_index, low, "FM? (first move down)", yloc = yloc.belowbar, style = label.style_none, textcolor = color.gray, size = size.tiny)
    else if fmState == 2
        if close < fmHi
            frBear := true
            fmState := 0
            label.new(bar_index, high, "FMFR ▼", yloc = yloc.abovebar, style = label.style_label_down, color = color.new(color.gray, 10), textcolor = color.white, size = size.tiny,
                 tooltip = "First move up failed back into the range. Creator still wants a confirming pattern and trend agreement.")
        else if bar_index - fmBar > fmWin
            fmState := 0
    else if fmState == -2
        if close > fmLo
            frBull := true
            fmState := 0
            label.new(bar_index, low, "FMFR ▲", yloc = yloc.belowbar, style = label.style_label_up, color = color.new(color.gray, 10), textcolor = color.white, size = size.tiny,
                 tooltip = "First move down failed back into the range. Creator still wants a confirming pattern and trend agreement.")
        else if bar_index - fmBar > fmWin
            fmState := 0

// ─────────────────────────────────────────────────────────────────────────────── Dashboard
f_dir(int t) => t > 0 ? "Up ▲" : t < 0 ? "Down ▼" : "Undecided"
f_dirCol(int t) => t > 0 ? colDemand : t < 0 ? colSupply : color.gray
pos = switch tablePos
    "Top right"    => position.top_right
    "Bottom right" => position.bottom_right
    "Top left"     => position.top_left
    => position.bottom_left
var table dash = table.new(pos, 2, 12, bgcolor = color.new(#131722, 10), border_color = color.new(color.gray, 70), border_width = 1)
if showTable and barstate.islast
    bool inD = V2 ? (not na(dTop) and bar_index <= dExp and low <= dTop and high >= dBot) : f_inZone(1, high, low)
    bool inS = V2 ? (not na(sTop) and bar_index <= sExp and low <= sTop and high >= sBot) : f_inZone(-1, high, low)
    string zoneTxt = inStuck ? "Stuck range: no trade" : inD ? "In demand zone" : inS ? "In supply zone" : "Between zones"
    string tfOk = timeframe.in_seconds() < 300 ? (hideBelow5 ? "Below 5m: signals hidden" : "Below 5m: creator avoids entries") : "OK (5m or higher)"
    table.cell(dash, 0, 0, "Candle King MMC Toolkit", text_color = color.white, text_size = size.small)
    table.cell(dash, 1, 0, V2 ? "v2 · unofficial" : "v1 · unofficial", text_color = color.gray, text_size = size.tiny)
    table.cell(dash, 0, 1, "Chart structure", text_color = color.silver, text_size = size.small)
    table.cell(dash, 1, 1, f_dir(trend), text_color = f_dirCol(trend), text_size = size.small)
    table.cell(dash, 0, 2, "HTF (" + htfTf + ") bias", text_color = color.silver, text_size = size.small)
    table.cell(dash, 1, 2, f_dir(htfTrend), text_color = f_dirCol(htfTrend), text_size = size.small)
    table.cell(dash, 0, 3, "Price location", text_color = color.silver, text_size = size.small)
    table.cell(dash, 1, 3, zoneTxt, text_color = color.white, text_size = size.small)
    table.cell(dash, 0, 4, "Last module", text_color = color.silver, text_size = size.small)
    table.cell(dash, 1, 4, lastPattern, text_color = color.white, text_size = size.small)
    table.cell(dash, 0, 5, "Last sweep", text_color = color.silver, text_size = size.small)
    table.cell(dash, 1, 5, lastSweep, text_color = color.white, text_size = size.small)
    table.cell(dash, 0, 6, "Entry timeframe", text_color = color.silver, text_size = size.small)
    table.cell(dash, 1, 6, tfOk, text_color = color.white, text_size = size.small)
    table.cell(dash, 0, 7, "Skipped (stop too small)", text_color = color.silver, text_size = size.small)
    table.cell(dash, 1, 7, useFeeCap ? str.tostring(skippedFee) : "off", text_color = color.white, text_size = size.small)
    bool limitNow = (dailyCap > 0 and dayTrades >= dailyCap) or (stopLosses > 0 and dayLossRun >= stopLosses)
    string todayTxt = str.tostring(dayTrades) + (dailyCap > 0 ? " / " + str.tostring(dailyCap) : "") + (limitNow ? " · limit reached: stop for today" : "")
    string trkTxt = showTracker ? str.tostring(stTrades) + " trades · W" + str.tostring(stWins) + " L" + str.tostring(stLoss) + " BE" + str.tostring(stBE) +
         " · " + (stR >= 0 ? "+" : "") + str.tostring(stR, "#.#") + "R" : "off"
    table.cell(dash, 0, 8, "Trade status", text_color = color.silver, text_size = size.small)
    table.cell(dash, 1, 8, showTracker ? tStatus : "tracker off", text_color = color.white, text_size = size.small)
    table.cell(dash, 0, 9, "Trades today", text_color = color.silver, text_size = size.small)
    table.cell(dash, 1, 9, todayTxt, text_color = limitNow ? colSupply : color.white, text_size = size.small)
    table.cell(dash, 0, 10, "Tracker (hypothetical)", text_color = color.silver, text_size = size.small)
    table.cell(dash, 1, 10, trkTxt, text_color = stR >= 0 ? colDemand : colSupply, text_size = size.small)
    table.cell(dash, 0, 11, "Education only — not financial advice · past results do not predict", text_color = color.gray, text_size = size.tiny)
    table.merge_cells(dash, 0, 11, 1, 11)

// ─────────────────────────────────────────────────────────────────────────────── Alerts
alertcondition(posEng,   "Positive engulfing",  "CK-MMC: positive engulfing on {{ticker}} {{interval}}")
alertcondition(bullEng,  "Bullish engulfing",   "CK-MMC: bullish engulfing on {{ticker}} {{interval}}")
alertcondition(negEng,   "Negative engulfing",  "CK-MMC: negative engulfing on {{ticker}} {{interval}}")
alertcondition(bearEng,  "Bearish engulfing",   "CK-MMC: bearish engulfing on {{ticker}} {{interval}}")
alertcondition(aeBull,   "After effect (bullish)", "CK-MMC: bullish after effect on {{ticker}} {{interval}}")
alertcondition(aeBear,   "After effect (bearish)", "CK-MMC: bearish after effect on {{ticker}} {{interval}}")
alertcondition(sweepLow,  "Liquidity sweep of a low",  "CK-MMC: low swept on {{ticker}} {{interval}}")
alertcondition(sweepHigh, "Liquidity sweep of a high", "CK-MMC: high swept on {{ticker}} {{interval}}")
alertcondition(bosBull or bosBear, "BOS", "CK-MMC: break of structure on {{ticker}} {{interval}}")
alertcondition(chochBull or chochBear, "CHoCH", "CK-MMC: change of character on {{ticker}} {{interval}}")
alertcondition(ifcBull or ifcBear, "IFC", "CK-MMC: IFC formed on {{ticker}} {{interval}}")
alertcondition(frBull or frBear, "FMFR reversal", "CK-MMC: first move failed back into the range on {{ticker}} {{interval}}")
alertcondition(posEng or bullEng or aeBull, "Any bullish module", "CK-MMC: bullish module on {{ticker}} {{interval}}")
alertcondition(negEng or bearEng or aeBear, "Any bearish module", "CK-MMC: bearish module on {{ticker}} {{interval}}")
alertcondition(evBE, "Tracker: stop to break-even", "CK-MMC: stop moved to break-even on {{ticker}} {{interval}}")
alertcondition(evBook, "Tracker: profit booked", "CK-MMC: first target hit, booking done on {{ticker}} {{interval}}")
alertcondition(evExit, "Tracker: trade closed", "CK-MMC: tracked trade closed on {{ticker}} {{interval}}")`,
  },
]
