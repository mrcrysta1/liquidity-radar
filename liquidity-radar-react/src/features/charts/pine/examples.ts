// Built-in Pine examples for the editor — a selection of the Pro terminal's
// library (pro-terminal/src/core/pine/library.ts): original implementations
// of the standard public formulas, written for this engine's v5 subset.
// Open one in the editor to read or change it.

export interface PineExample {
  id: string
  name: string
  script: string
}

export const PINE_TEMPLATE = `//@version=5
indicator("My Indicator", overlay=false)
len = input.int(14, "Length", minval=1)
src = input.source(close, "Source")
value = ta.rsi(src, len)
plot(value, "Value", color=color.blue)
hline(70, "Upper", color=color.gray)
hline(30, "Lower", color=color.gray)
`

export const PINE_EXAMPLES: PineExample[] = [
  {
    id: 'ex_ema_cross',
    name: 'EMA Cross (signals)',
    script: `//@version=5
indicator("EMA Cross", overlay=true)
short = input.int(9, "Short", minval=1)
long = input.int(21, "Long", minval=1)
s = ta.ema(close, short)
l = ta.ema(close, long)
plot(s, "Short", color=color.green, linewidth=2)
plot(l, "Long", color=color.red, linewidth=2)
plotshape(ta.crossover(s, l), "Golden", style=shape.triangleup, location=location.belowbar, color=color.green)
plotshape(ta.crossunder(s, l), "Death", style=shape.triangledown, location=location.abovebar, color=color.red)`,
  },
  {
    id: 'ex_rsi_signals',
    name: 'RSI with overbought / oversold signals',
    script: `//@version=5
indicator("RSI Signals", overlay=false)
len = input.int(14, "Length", minval=1)
src = input.source(close, "Source")
ob = input.float(70, "Overbought")
os = input.float(30, "Oversold")
r = ta.rsi(src, len)
col = r > ob ? color.red : r < os ? color.green : color.purple
plot(r, "RSI", color=col, linewidth=2)
hline(ob, "Overbought", color=color.gray)
hline(50, "Middle", color=color.new(color.gray, 60), linestyle=hline.style_dotted)
hline(os, "Oversold", color=color.gray)
plotshape(ta.crossunder(r, os), "Oversold", style=shape.triangleup, location=location.bottom, color=color.green)
plotshape(ta.crossover(r, ob), "Overbought", style=shape.triangledown, location=location.top, color=color.red)`,
  },
  {
    id: 'ex_macd',
    name: 'MACD',
    script: `//@version=5
indicator("MACD", overlay=false)
fast = input.int(12, "Fast Length")
slow = input.int(26, "Slow Length")
src = input.source(close, "Source")
sig = input.int(9, "Signal Smoothing", minval=1, maxval=50)
macd = ta.ema(src, fast) - ta.ema(src, slow)
signal = ta.ema(macd, sig)
hist = macd - signal
histCol = hist >= 0 ? (hist[1] < hist ? color.new(color.green, 0) : color.new(color.green, 40)) : (hist[1] < hist ? color.new(color.red, 40) : color.new(color.red, 0))
plot(hist, "Histogram", style=plot.style_columns, color=histCol)
plot(macd, "MACD", color=color.blue)
plot(signal, "Signal", color=color.orange)
hline(0, "Zero Line", color=color.new(color.gray, 50))`,
  },
  {
    id: 'ex_bb',
    name: 'Bollinger Bands',
    script: `//@version=5
indicator("Bollinger Bands", "BB", overlay=true)
length = input.int(20, "Length", minval=1)
src = input.source(close, "Source")
mult = input.float(2.0, "StdDev", minval=0.001, maxval=50)
basis = ta.sma(src, length)
dev = mult * ta.stdev(src, length)
plot(basis, "Basis", color=color.orange)
plot(basis + dev, "Upper", color=color.blue)
plot(basis - dev, "Lower", color=color.blue)`,
  },
  {
    id: 'ex_supertrend',
    name: 'Supertrend',
    script: `//@version=5
indicator("Supertrend", overlay=true)
atrPeriod = input.int(10, "ATR Length", minval=1)
factor = input.float(3.0, "Factor", minval=0.01, step=0.01)
[supertrend, direction] = ta.supertrend(factor, atrPeriod)
upTrend = direction < 0 ? supertrend : na
downTrend = direction < 0 ? na : supertrend
plot(upTrend, "Up Trend", color=color.green, style=plot.style_linebr, linewidth=2)
plot(downTrend, "Down Trend", color=color.red, style=plot.style_linebr, linewidth=2)
plotshape(ta.change(direction) < 0, "Buy", style=shape.triangleup, location=location.belowbar, color=color.green)
plotshape(ta.change(direction) > 0, "Sell", style=shape.triangledown, location=location.abovebar, color=color.red)`,
  },
  {
    id: 'ex_ichimoku',
    name: 'Ichimoku lines (user function)',
    script: `//@version=5
indicator("Ichimoku", overlay=true)
conversionPeriods = input.int(9, "Conversion Line Length", minval=1)
basePeriods = input.int(26, "Base Line Length", minval=1)
spanBPeriods = input.int(52, "Leading Span B Length", minval=1)
donchian(len) => math.avg(ta.lowest(low, len), ta.highest(high, len))
conversionLine = donchian(conversionPeriods)
baseLine = donchian(basePeriods)
plot(conversionLine, "Conversion Line", color=color.blue)
plot(baseLine, "Base Line", color=color.red)
plot(math.avg(conversionLine, baseLine), "Leading Span A", color=color.green, offset=basePeriods - 1)
plot(donchian(spanBPeriods), "Leading Span B", color=color.maroon, offset=basePeriods - 1)`,
  },
  {
    id: 'ex_stochrsi',
    name: 'Stochastic RSI',
    script: `//@version=5
indicator("Stochastic RSI", "Stoch RSI", overlay=false)
smoothK = input.int(3, "K", minval=1)
smoothD = input.int(3, "D", minval=1)
lengthRSI = input.int(14, "RSI Length", minval=1)
lengthStoch = input.int(14, "Stochastic Length", minval=1)
src = input.source(close, "RSI Source")
rsi1 = ta.rsi(src, lengthRSI)
k = ta.sma(ta.stoch(rsi1, rsi1, rsi1, lengthStoch), smoothK)
d = ta.sma(k, smoothD)
plot(k, "K", color=color.blue)
plot(d, "D", color=color.orange)
hline(80, "Upper Band", color=color.gray)
hline(20, "Lower Band", color=color.gray)`,
  },
  {
    id: 'ex_adx',
    name: 'ADX / DMI',
    script: `//@version=5
indicator("Directional Movement Index", "DMI", overlay=false)
lensig = input.int(14, "ADX Smoothing", minval=1, maxval=50)
len = input.int(14, "DI Length", minval=1)
[diplus, diminus, adx] = ta.dmi(len, lensig)
plot(adx, "ADX", color=color.red, linewidth=2)
plot(diplus, "+DI", color=color.blue)
plot(diminus, "-DI", color=color.orange)
hline(25, "Trend strength", color=color.gray)`,
  },
  {
    id: 'ex_pivots',
    name: 'Pivot Points High Low',
    script: `//@version=5
indicator("Pivot Points High Low", overlay=true)
lenL = input.int(5, "Pivot Length Left")
lenR = input.int(5, "Pivot Length Right")
ph = ta.pivothigh(high, lenL, lenR)
pl = ta.pivotlow(low, lenL, lenR)
plotshape(not na(ph), "Pivot High", style=shape.triangledown, location=location.abovebar, color=color.red)
plotshape(not na(pl), "Pivot Low", style=shape.triangleup, location=location.belowbar, color=color.green)
plot(ta.valuewhen(not na(ph), ph, 0), "Last pivot high", color=color.new(color.red, 40), style=plot.style_stepline)
plot(ta.valuewhen(not na(pl), pl, 0), "Last pivot low", color=color.new(color.green, 40), style=plot.style_stepline)`,
  },
  {
    id: 'ex_zscore',
    name: 'Z-Score',
    script: `//@version=5
indicator("Z-Score", overlay=false)
len = input.int(20, "Length", minval=2)
src = input.source(close, "Source")
z = (src - ta.sma(src, len)) / ta.stdev(src, len)
plot(z, "Z", color=color.blue, style=plot.style_columns)
hline(2, color=color.gray)
hline(0, color=color.new(color.gray, 50))
hline(-2, color=color.gray)`,
  },
  {
    id: 'ex_loop_avg',
    name: 'Loop average (for / var / history)',
    script: `//@version=5
indicator("Loop average", overlay=true)
n = input.int(10, "Bars", minval=1, maxval=200)
sum = 0.0
for i = 0 to n - 1
    sum += close[i]
avg = sum / n
var int streak = 0
if close > avg
    streak := streak + 1
else
    streak := 0
plot(avg, "Average", color=streak > 3 ? color.lime : color.orange, linewidth=2)`,
  },
  {
    id: 'ex_ma_strategy',
    name: 'MA Cross strategy (Strategy Tester)',
    script: `//@version=5
strategy("MA Cross Strategy", overlay=true, initial_capital=10000, default_qty_type=strategy.percent_of_equity, default_qty_value=100, commission_value=0.1)
fastLen = input.int(9, "Fast", minval=1)
slowLen = input.int(21, "Slow", minval=1)
tp = input.float(4, "Take profit %", minval=0.1)
sl = input.float(2, "Stop loss %", minval=0.1)
fast = ta.ema(close, fastLen)
slow = ta.ema(close, slowLen)
pf = plot(fast, "Fast", color=color.teal)
ps = plot(slow, "Slow", color=color.orange)
fill(pf, ps, color=color.new(color.teal, 85))
longCond = ta.crossover(fast, slow)
shortCond = ta.crossunder(fast, slow)
if longCond
    strategy.entry("Long", strategy.long)
if shortCond
    strategy.entry("Short", strategy.short)
// Brackets in price: take profit and stop loss as a percentage of the entry.
avgPrice = strategy.position_avg_price
if strategy.position_size > 0
    strategy.exit("TP/SL L", "Long", limit=avgPrice * (1 + tp / 100), stop=avgPrice * (1 - sl / 100))
if strategy.position_size < 0
    strategy.exit("TP/SL S", "Short", limit=avgPrice * (1 - tp / 100), stop=avgPrice * (1 + sl / 100))
alertcondition(longCond, "Long entry", "Fast EMA crossed above slow EMA")
alertcondition(shortCond, "Short entry", "Fast EMA crossed below slow EMA")`,
  },
  {
    id: 'ex_array_median',
    name: 'Rolling median (arrays)',
    script: `//@version=5
indicator("Rolling median", overlay=true)
len = input.int(15, "Length", minval=1, maxval=500)
var window = array.new<float>()
window.push(close)
if window.size() > len
    window.shift()
med = array.median(window)
hi = array.max(window)
lo = array.min(window)
pm = plot(med, "Median", color=color.purple, linewidth=2)
ph = plot(hi, "Max", color=color.new(color.gray, 50))
pl = plot(lo, "Min", color=color.new(color.gray, 50))
fill(ph, pl, color=color.new(color.purple, 92))`,
  },
  // ---- From the owner's TradingView favourites and "My scripts" (2026-12-10) ----
  // Open-source community scripts carry their author in the header; the owner's
  // own scripts were ported from Pine v3/v4 to this engine's v5 subset.
  {
    id: 'tv_macd_crystal',
    name: 'TV · MACD (crystal)',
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
    name: 'TV · Squeeze Momentum [LazyBear]',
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
    name: 'TV · ATR Trailing Stops (Vervoort)',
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
    name: 'TV · Smoothed Heiken Ashi Candles',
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
    name: 'TV · Mamona Candles + BB + UT Bot',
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
    name: 'TV · Mamona Candles + BB + UT Bot + Trendlines',
    script: `//@version=5
// From your TradingView "My scripts": "Mamona Candles & Bollinger Bands & UT Bot Alerts & Trendlines with Breaks".
// Ported to this engine's v5 subset: bare-dot numbers (1. / .1 / 0.) written as 1.0 / 0.1 / 0.0, the two
// untitled inputs given titles, and the trendline pivot-bar gap done with a na value instead of a na colour.
indicator("Mamona Candles & Bollinger Bands & UT Bot Alerts & Trendlines with Breaks", overlay = true)

// Candle Patterns

data1 = (close[1] > open[1] and math.abs(close[1] - open[1]) / (high[1] - low[1]) >= 0.7 and close < open and math.abs(close - open) / (high - low) >= 0.7 and open >= close[1] and close > open[1] and close < ((open[1] + close[1]) / 2))
plotshape(data1, title = "Dark Cloud Cover", text = 'DarkCloudCover', color = color.red, style = shape.arrowdown, location = location.abovebar)

data2 = (math.abs(close - open) / (high - low) < 0.1 and (high - math.max(close, open)) > (3 * math.abs(close - open)) and (math.min(close, open) - low) > (3 * math.abs(close - open)))
plotshape(data2, title = "Doji", text = 'Doji', color = color.white, style = shape.circle, location = location.belowbar)

data3 = (close[1] > open[1] and math.abs(close[1] - open[1]) / (high[1] - low[1]) >= 0.7 and math.abs(close - open) / (high - low) < 0.1 and close[1] < close and close[1] < open and (high - math.max(close, open)) > (3 * math.abs(close - open)) and (math.min(close, open) - low) > (3 * math.abs(close - open)))
plotshape(data3, title = "Doji Star", text = 'DojiStar', color = color.red, style = shape.arrowdown, location = location.abovebar)

data4 = (math.abs(close - open) / (high - low) < 0.1 and (math.min(close, open) - low) > (3 * math.abs(close - open)) and (high - math.max(close, open)) < math.abs(close - open))
plotshape(data4, title = "Dragonfly Doji", text = 'DragonflyDoji', color = color.green, style = shape.arrowup, location = location.belowbar)

data5 = (close[2] > open[2] and 
          math.abs(close[2] - open[2]) / (high[2] - low[2]) >= 0.7 and 
          (math.abs(close[1] - open[1]) / (high[1] - low[1]) < 0.3) and 
          (math.abs(close[1] - open[1]) / (high[1] - low[1]) >= 0.1) and 
          close < open and 
          math.abs(close - open) / (high - low) >= 0.7 and 
          close[2] < close[1] and 
          close[2] < open[1] and 
          close[1] > open and 
          open[1] > open and 
          close < close[2])
plotshape(data5, title = "Evening Star", text = 'EveningStar', color = color.red, style = shape.arrowdown, location = location.abovebar)

data6 = (close[2] > open[2] and math.abs(close[2] - open[2]) / (high[2] - low[2]) >= 0.7 and math.abs(close[1] - open[1]) / (high[1] - low[1]) < 0.1 and close < open and math.abs(close - open) / (high - low) >= 0.7 and close[2] < close[1] and close[2] < open[1] and close[1] > open and open[1] > open and close < close[2] and (high[1] - math.max(close[1], open[1])) > (3 * math.abs(close[1] - open[1])) and (math.min(close[1], open[1]) - low[1]) > (3 * math.abs(close[1] - open[1])))
plotshape(data6, title = "Evening Star Doji", text = 'EveningStarDoji', color = color.red, style = shape.arrowdown, location = location.abovebar)

data7 = (math.abs(close - open) / (high - low) < 0.1 and (high - math.max(close, open)) > (3 * math.abs(close - open)) and (math.min(close, open) - low) <= math.abs(close - open))
plotshape(data7, title = "Gravestone Doji", text = 'GravestoneDoji', color = color.red, style = shape.arrowdown, location = location.abovebar)

data8 = (close < open and 
          (math.abs(close - open) / (high - low) < 0.3) and 
          (math.abs(close - open) / (high - low) >= 0.1) and 
          (math.min(close, open) - low) >= (2 * math.abs(close - open)) and 
          (high - math.max(close, open)) > (0.25 * math.abs(close - open)))
plotshape(data8, title = "Hanging Man Red", text = 'HangingMan', color = color.red, style = shape.arrowdown, location = location.abovebar)

data9 = (close > open and 
          (math.abs(close - open) / (high - low) < 0.3) and 
          (math.abs(close - open) / (high - low) >= 0.1) and 
          (math.min(close, open) - low) >= (2 * math.abs(close - open)) and 
          (high - math.max(close, open)) > (0.25 * math.abs(close - open)))
plotshape(data9, title = "Hanging Man Green", text = 'HangingMan', color = color.green, style = shape.arrowdown, location = location.abovebar)

data10 = (close[2] < open[2] and 
           math.abs(close[2] - open[2]) / (high[2] - low[2]) >= 0.7 and 
           (math.abs(close[1] - open[1]) / (high[1] - low[1]) < 0.3) and 
           (math.abs(close[1] - open[1]) / (high[1] - low[1]) >= 0.1) and 
           close > open and 
           math.abs(close - open) / (high - low) >= 0.7 and 
           close[2] > close[1] and 
           close[2] > open[1] and 
           close[1] < open and 
           open[1] < open and 
           close > close[2])
plotshape(data10, title = "Morning Star", text = 'MorningStar', color = color.green, style = shape.arrowup, location = location.belowbar)

data11 = (close[2] < open[2] and math.abs(close[2] - open[2]) / (high[2] - low[2]) >= 0.7 and math.abs(close[1] - open[1]) / (high[1] - low[1]) < 0.1 and close > open and math.abs(close - open) / (high - low) >= 0.7 and close[2] > close[1] and close[2] > open[1] and close[1] < open and open[1] < open and close > close[2] and (high[1] - math.max(close[1], open[1])) > (3 * math.abs(close[1] - open[1])) and (math.min(close[1], open[1]) - low[1]) > (3 * math.abs(close[1] - open[1])))
plotshape(data11, title = "Morning Star Doji", text = 'MorningStarDoji', color = color.green, style = shape.arrowup, location = location.belowbar)

data12 = (close[1] < open[1] and math.abs(close[1] - open[1]) / (high[1] - low[1]) >= 0.7 and close > open and math.abs(close - open) / (high - low) >= 0.7 and open <= close[1] and close < open[1] and close < ((open[1] + close[1]) / 2))
plotshape(data12, title = "Piercing Pattern", text = 'PiercingPattern', color = color.green, style = shape.arrowup, location = location.belowbar)

data13 = (close[1] < open[1] and 
           math.abs(close[1] - open[1]) / (high[1] - low[1]) >= 0.7 and 
           (math.abs(close - open) / (high - low) < 0.3) and 
           (math.abs(close - open) / (high - low) >= 0.1) and 
           close[1] > close and 
           close[1] > open)
plotshape(data13, title = "Raindrop", text = 'Raindrop', color = color.green, style = shape.arrowup, location = location.belowbar)

data14 = (close[1] < open[1] and math.abs(close[1] - open[1]) / (high[1] - low[1]) >= 0.7 and math.abs(close - open) / (high - low) < 0.1 and close[1] > close and close[1] > open and (high - math.max(close, open)) > (3 * math.abs(close - open)) and (math.min(close, open) - low) > (3 * math.abs(close - open)))
plotshape(data14, title = "Raindrop Doji", text = 'RaindropDoji',color=color.green, style=shape.arrowup,location=location.belowbar)

data15 = (close < open and 
           (math.abs(close - open) / (high - low) < 0.3) and 
           (math.abs(close - open) / (high - low) >= 0.1) and 
           (high - math.max(close, open)) >= (2 * math.abs(close - open)) and 
           (math.min(close, open) - low) <= (0.25 * math.abs(close - open)))
plotshape(data15,title="Inverted Hammer color.Red",text='InvertedHammer',color=color.green, style=shape.arrowup,location=location.belowbar)

data16 = (close > open and 
           (math.abs(close - open) / (high - low) < 0.3) and 
           (math.abs(close - open) / (high - low) >= 0.1) and 
           (high - math.max(close, open)) >= (2 * math.abs(close - open)) and 
           (math.min(close, open) - low) <= (0.25 * math.abs(close - open)))
plotshape(data16,title="Inverted Hammer color.Green",text='InvertedHammer',color=color.green, style=shape.arrowup,location=location.belowbar)

data17 = (close[1] > open[1] and 
           math.abs(close[1] - open[1]) / (high[1] - low[1]) >= 0.7 and 
           (math.abs(close - open) / (high - low) < 0.3) and 
           (math.abs(close - open) / (high - low) >= 0.1) and 
           close[1] < close and 
           close[1] < open)
plotshape(data17,title="Star",text='Star',color=color.red, style=shape.arrowdown,location=location.abovebar)

data18=(close[1]>open[1] and math.abs(close[1]-open[1])/(high[1]-low[1])>=0.7 and close<open and math.abs(close-open)/(high-low)>=0.7 and open>=close[1] and close<close[1] and close>=((open[1]+close[1])/2))
plotshape(data18,title="Bearish Thrusting",text='BearishThrusting',color=color.red, style=shape.arrowdown,location=location.abovebar)

data19=(close[1]<open[1] and math.abs(close[1]-open[1])/(high[1]-low[1])>=0.7 and close>open and math.abs(close-open)/(high-low)>=0.7 and open<=close[1] and close>close[1] and close<=((open[1]+close[1])/2))
plotshape(data19,title="Bullish Thrusting Pattern",text='BullishThrusting',color=color.green, style=shape.arrowup,location=location.belowbar)

data20 = (close[1] < open[1] and 
           math.abs(close[1] - open[1]) / (high[1] - low[1]) >= 0.7 and 
           close < open and 
           (math.abs(close - open) / (high - low) < 0.3) and 
           (math.abs(close - open) / (high - low) >= 0.1) and 
           math.abs(low / low[1] - 1) < 0.05 and 
           math.abs(close - open) < (2 * (math.min(close, open) - low)))
plotshape(data20,title="Tweezers Bottom",text='TweezersBottom',color=color.green, style=shape.arrowup,location=location.belowbar)

// Data21: Tweezers Top
data21 = (close[1] > open[1] and 
           math.abs(close[1] - open[1]) / (high[1] - low[1]) >= 0.7 and 
           close > open and 
           (math.abs(close - open) / (high - low) < 0.3) and 
           (math.abs(close - open) / (high - low) >= 0.1) and 
           math.abs(high / high[1] - 1) < 0.05 and 
           math.abs(close[1] - open[1]) < (2 * (high[1] - math.max(close[1], open[1]))))
plotshape(data21, title="Tweezers Top", text='TweezersTop', color=color.red, style=shape.arrowdown, location=location.abovebar)

// Data22: Tower Bottom
data22 = (close[3] < open[3] and 
           math.abs(close[3] - open[3]) / (high[3] - low[3]) >= 0.7 and 
           close[2] > open[2] and 
           (math.abs(close[2] - open[2]) / (high[2] - low[2]) < 0.3) and 
           (math.abs(close[2] - open[2]) / (high[2] - low[2]) >= 0.1) and 
           close[1] > open[1] and 
           (math.abs(close[1] - open[1]) / (high[1] - low[1]) < 0.3) and 
           (math.abs(close[1] - open[1]) / (high[1] - low[1]) >= 0.1) and 
           close > open and 
           (math.abs(close - open) / (high - low) >= 0.7) and 
           close[2] > close[1] and 
           close[1] > close[3] and 
           open[2] < close[3] and 
           open[1] < close[3] and 
           close > ((open[3] + close[3]) / 2))
plotshape(data22, title="Tower Bottom", text='TowerBottom', color=color.green, style=shape.arrowup, location=location.belowbar)

// Data23: Tower Top
data23 = (close[3] > open[3] and 
           math.abs(close[3] - open[3]) / (high[3] - low[3]) >= 0.7 and 
           close[2] < open[2] and 
           (math.abs(close[2] - open[2]) / (high[2] - low[2]) < 0.3) and 
           (math.abs(close[2] - open[2]) / (high[2] - low[2]) >= 0.1) and 
           close[1] < open[1] and 
           (math.abs(close[1] - open[1]) / (high[1] - low[1]) < 0.3) and 
           (math.abs(close[1] - open[1]) / (high[1] - low[1]) >= 0.1) and 
           close < open and 
           (math.abs(close - open) / (high - low) >= 0.7) and 
           close[2] < close[1] and 
           close[1] < close[3] and 
           open[2] > close[3] and 
           open[1] > close[3] and 
           close < ((open[3] + close[3]) / 2))
plotshape(data23, title="Tower Top", text='TowerTop', color=color.red, style=shape.arrowdown, location=location.abovebar)

// Data24: Bullish In Neck
data24 = (close[1] < open[1] and 
           (math.abs(close[1] - open[1]) / (high[1] - low[1]) < 0.7) and 
           (math.abs(close[1] - open[1]) / (high[1] - low[1]) >= 0.3) and 
           close > open and 
           (math.abs(close - open) / (high - low) < 0.7) and 
           (math.abs(close - open) / (high - low) >= 0.3) and 
           close <= close[1] and 
           close > low[1])
plotshape(data24, title="Bullish In Neck", text='BullishInNeck', color=color.green, style=shape.arrowup, location=location.belowbar)

// Data25: Bearish In Neck
data25 = (close[1] > open[1] and 
           (math.abs(close[1] - open[1]) / (high[1] - low[1]) < 0.7) and 
           (math.abs(close[1] - open[1]) / (high[1] - low[1]) >= 0.3) and 
           close < open and 
           (math.abs(close - open) / (high - low) < 0.7) and 
           (math.abs(close - open) / (high - low) >= 0.3) and 
           close >= close[1] and 
           close < high[1])
plotshape(data25, title="Bearish In Neck", text='BearishInNeck', color=color.red, style=shape.arrowdown, location=location.abovebar)

// Data26: Bullish Separating Lines
data26 = (close[1] > open[1] and 
           (math.abs(close[1] - open[1]) / (high[1] - low[1]) < 0.7) and 
           (math.abs(close[1] - open[1]) / (high[1] - low[1]) >= 0.3) and 
           close < open and 
           (math.abs(close - open) / (high - low) < 0.7) and 
           (math.abs(close - open) / (high - low) >= 0.3) and 
           open <= open[1] and 
           open > low[1])
plotshape(data26, title="Bullish Separating Lines", text='BullishSeparatingLines', color=color.green, style=shape.arrowup, location=location.belowbar)

// Data27: Bearish Separating Lines
data27 = (close[1] < open[1] and 
           (math.abs(close[1] - open[1]) / (high[1] - low[1]) < 0.7) and 
           (math.abs(close[1] - open[1]) / (high[1] - low[1]) >= 0.3) and 
           close > open and 
           (math.abs(close - open) / (high - low) < 0.7) and 
           (math.abs(close - open) / (high - low) >= 0.3) and 
           open >= open[1] and 
           open < high[1])
plotshape(data27, title="Bearish Separating Lines", text='BearishSeparatingLines', color=color.red, style=shape.arrowdown, location=location.abovebar)

// Data28: Bullish Harami
data28 = (close[1] < open[1] and 
           math.abs(close[1] - open[1]) / (high[1] - low[1]) >= 0.7 and 
           (math.abs(close - open) / (high - low) < 0.3) and 
           (math.abs(close - open) / (high - low) >= 0.1) and 
           high < open[1] and 
           low > close[1])
plotshape(data28, title="Bullish Harami", text='BullishHarami', color=color.green, style=shape.arrowup, location=location.belowbar)

// Data29: Bearish Harami
data29 = (close[1] > open[1] and 
           math.abs(close[1] - open[1]) / (high[1] - low[1]) >= 0.7 and 
           (math.abs(close - open) / (high - low) < 0.3) and 
           (math.abs(close - open) / (high - low) >= 0.1) and 
           high < close[1] and 
           low > open[1])
plotshape(data29, title="Bearish Harami", text='BearishHarami', color=color.red, style=shape.arrowdown, location=location.abovebar)

// Data30: Bullish Engulfing
data30 = (close[1] < open[1] and 
           (math.abs(close[1] - open[1]) / (high[1] - low[1]) < 0.3) and 
           (math.abs(close[1] - open[1]) / (high[1] - low[1]) >= 0.1) and 
           close > open and 
           (math.abs(close - open) / (high - low) >= 0.7) and 
           high[1] < close and 
           low[1] > open)
plotshape(data30, title="Bullish Engulfing", text='BullishEngulfing', color=color.green, style=shape.arrowup, location=location.belowbar)

// Data31: Bearish Engulfing
data31 = (close[1] > open[1] and 
           (math.abs(close[1] - open[1]) / (high[1] - low[1]) < 0.3) and 
           (math.abs(close[1] - open[1]) / (high[1] - low[1]) >= 0.1) and 
           close < open and 
           (math.abs(close - open) / (high - low) >= 0.7) and 
           high[1] < open and 
           low[1] > close)
plotshape(data31, title="Bearish Engulfing", text='BearishEngulfing', color=color.red, style=shape.arrowdown, location=location.abovebar)

// Data32: Doji Bullish Engulfing
data32 = (math.abs(close[1] - open[1]) / (high[1] - low[1]) < 0.1 and 
           close > open and 
           (math.abs(close - open) / (high - low) >= 0.7) and 
           high[1] < close and 
           low[1] > open and 
           (high[1] - math.max(close[1], open[1])) > (3 * math.abs(close[1] - open[1])) and 
           (math.min(close[1], open[1]) - low[1]) <= math.abs(close[1] - open[1]))
plotshape(data32, title="Doji Bullish Engulfing", text='DojiBullishEngulfing', color=color.green, style=shape.arrowup, location=location.belowbar)

// Data33: Doji Bearish Engulfing
data33 = (math.abs(close[1] - open[1]) / (high[1] - low[1]) < 0.1 and 
           close < open and 
           (math.abs(close - open) / (high - low) >= 0.7) and 
           high[1] < open and 
           low[1] > close and 
           (high[1] - math.max(close[1], open[1])) > (3 * math.abs(close[1] - open[1])) and 
           (math.min(close[1], open[1]) - low[1]) <= math.abs(close[1] - open[1]))
plotshape(data33, title="Doji Bearish Engulfing", text='DojiBearishEngulfing', color=color.red, style=shape.arrowdown, location=location.abovebar)



length = input.int(20, "Length", minval=1)  // engine: untitled inputs need a title here
maType = input.string("SMA", "Basis MA Type", options = ["SMA", "EMA", "SMMA (RMA)", "WMA", "VWMA"])
src = input(close, title="Source")
mult = input.float(2.0, minval=0.001, maxval=50, title="StdDev")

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
offset = input.int(0, "Offset", minval = -500, maxval = 500, display = display.data_window)
plot(basis, "Basis", color=#2962FF, offset = offset)
p1 = plot(upper, "Upper", color=#F23645, offset = offset)
p2 = plot(lower, "Lower", color=#089981, offset = offset)
fill(p1, p2, title = "Background", color=color.rgb(33, 150, 243, 95))

// Inputs
a = input(1, title="Key Value. 'This changes the sensitivity'")
c = input(10, title="ATR Period")
h = input(false, title="Signals from Heikin Ashi Candles")

// Calculate Heikin Ashi values if needed
var float haOpen = na
var float haClose = na
haClose := (open + high + low + close) / 4
haOpen := na(haOpen[1]) ? (open + close) / 2 : (haOpen[1] + haClose[1]) / 2
haHigh = math.max(high, math.max(haOpen, haClose))
haLow = math.min(low, math.min(haOpen, haClose))

xATR = ta.atr(c)
nLoss = a * xATR

srch = h ? haClose : close  // Use Heikin Ashi close if selected

var float xATRTrailingStop = na
if na(xATRTrailingStop[1])  // Initialize on first run
    xATRTrailingStop := srch

if srch > xATRTrailingStop[1] and srch[1] > xATRTrailingStop[1]
    xATRTrailingStop := math.max(xATRTrailingStop[1], srch - nLoss)
else if srch < xATRTrailingStop[1] and srch[1] < xATRTrailingStop[1]
    xATRTrailingStop := math.min(xATRTrailingStop[1], srch + nLoss)
else if srch > xATRTrailingStop[1]
    xATRTrailingStop := srch - nLoss
else
    xATRTrailingStop := srch + nLoss

var int pos = 0   
pos := srch[1] < xATRTrailingStop[1] and srch > xATRTrailingStop[1] ? 1 :
       srch[1] > xATRTrailingStop[1] and srch < xATRTrailingStop[1] ? -1 : 
       pos[1]  // Keep the previous position if neither condition is met

xcolor = pos == -1 ? color.red : pos == 1 ? color.green : color.blue 

ema = ta.ema(srch, 1)
above = ta.crossover(ema, xATRTrailingStop)
below = ta.crossover(xATRTrailingStop, ema)

buy = srch > xATRTrailingStop and above 
sell = srch < xATRTrailingStop and below

barbuy = srch > xATRTrailingStop 
barsell = srch < xATRTrailingStop 

plotshape(buy, title="Buy", text='Buy', style=shape.labelup, location=location.belowbar, color=color.green, textcolor=color.white, size=size.tiny)
plotshape(sell, title="Sell", text='Sell', style=shape.labeldown, location=location.abovebar, color=color.red, textcolor=color.white, size=size.tiny)

barcolor(barbuy ? color.green : na)
barcolor(barsell ? color.red : na)

// Alert conditions
alertcondition(buy, title="UT Long", message="UT Long")
alertcondition(sell, title="UT Short", message="UT Short")
//--------------------------------------------------------------------

lengths = input.int(14, 'Swing Detection Lookback')
mults = input.float(1.0, 'Slope', minval = 0, step = 0.1)
calcMethod = input.string('Atr', 'Slope Calculation Method', options = ['Atr','Stdev','Linreg'])
backpaint = input(true, 'Backpaint', tooltip = 'Backpainting offset displayed elements in the past. Disable backpainting to see real time information returned by the indicator.')

//Style
upCss = input.color(color.teal, 'Up Trendline Color', group = 'Style')
dnCss = input.color(color.red, 'Down Trendline Color', group = 'Style')
showExt = input(true, 'Show Extended Lines')

//-----------------------------------------------------------------------------}
//Calculations
//-----------------------------------------------------------------------------{
var uppers = 0.0
var lowers = 0.0
var slope_phs = 0.0
var slope_pls = 0.0

// Changed variable name from 'offset' to 'backpaintOffset'
var backpaintOffset = backpaint ? lengths : 0

n = bar_index
srcs = close

ph = ta.pivothigh(lengths, lengths)
pl = ta.pivotlow(lengths, lengths)

//Slope Calculation Method
slope = switch calcMethod
    'Atr'    => ta.atr(lengths) / lengths * mults
    'Stdev'  => ta.stdev(srcs,lengths) / lengths * mults
    'Linreg' => math.abs(ta.sma(srcs * n, lengths) - ta.sma(srcs, lengths) * ta.sma(n, lengths)) / ta.variance(n, lengths) / 2 * mults

//Get slopes and calculate trendlines
slope_phs := ph ? slope : slope_phs
slope_pls := pl ? slope : slope_pls

uppers := ph ? ph : uppers - slope_phs
lowers := pl ? pl : lowers + slope_pls

var upos = 0
var dnos = 0
upos := ph ? 0 : close > uppers - slope_phs * lengths ? 1 : upos
dnos := pl ? 0 : close < lowers + slope_pls * lengths ? 1 : dnos

//-----------------------------------------------------------------------------}
//Extended Lines
//-----------------------------------------------------------------------------{
var uptl  = line.new(na,na,na,na, color = upCss, style = line.style_dashed, extend = extend.right)
var dntl  = line.new(na,na,na,na, color = dnCss, style = line.style_dashed, extend = extend.right)

if ph and showExt
    uptl.set_xy1(n-backpaintOffset, backpaint ? ph : uppers - slope_phs * lengths)
    uptl.set_xy2(n-backpaintOffset+1, backpaint ? ph - slope : uppers - slope_phs * (lengths+1))

if pl and showExt
    dntl.set_xy1(n-backpaintOffset, backpaint ? pl : lowers + slope_pls * lengths)
    dntl.set_xy2(n-backpaintOffset+1, backpaint ? pl + slope : lowers + slope_pls * (lengths+1))

//-----------------------------------------------------------------------------}
//Plots
//-----------------------------------------------------------------------------{
// engine: a per-bar na colour is not supported, so the pivot bar is skipped via a na value instead
plot(ph ? na : backpaint ? uppers : uppers - slope_phs * lengths, 'Uppers', color = upCss, offset = -backpaintOffset)
plot(pl ? na : backpaint ? lowers : lowers + slope_pls * lengths, 'Lowers', color = dnCss, offset = -backpaintOffset)

//Breakouts
plotshape(upos > upos[1] ? low : na, "Uppers Break"
  , shape.labelup
  , location.absolute
  , upCss
  , text = "B"
  , textcolor = color.white
  , size = size.tiny)

plotshape(dnos > dnos[1] ? high : na, "Lowers Break"
  , shape.labeldown
  , location.absolute
  , dnCss
  , text = "B"
  , textcolor = color.white
  , size = size.tiny)

//-----------------------------------------------------------------------------}
//Alerts
//-----------------------------------------------------------------------------{
alertcondition(upos > upos[1], 'Upward Breakout', 'Price broke the down-trendline upward')
alertcondition(dnos > dnos[1], 'Downward Breakout', 'Price broke the up-trendline downward')

//-----------------------------------------------------------------------------}`,
  },
  {
    id: 'tv_tenup_sr',
    name: 'TV · TenUp Bots S R',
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
    name: 'TV · TenUp Bots S R + MAs',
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
    name: 'TV · TenUp Bots S R with Dynamic MAs',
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
    name: 'TV · Smart Money Concepts & ICT Killzones',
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
    name: 'TV · Mission Control Dashboard (SebK85)',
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
]
