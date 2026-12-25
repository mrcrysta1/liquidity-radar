// request.economic(country, field) — macro series for Pine, served by FRED
// (St. Louis Fed) through the plain CSV endpoint, which needs no key:
//   https://fred.stlouisfed.org/graph/fredgraph.csv?id=UNRATE
// TradingView spells these ECONOMICS:USGDP; the table below maps the common
// TradingView field names onto FRED series ids for the countries FRED covers
// well. Values are dated by their observation period (a quarter's GDP sits
// on the quarter's first day), then forward-filled onto chart bars by the
// request.security alignment with lookahead on (./security alignSecurity).
//
// Pure apart from the fetch it is handed: the engine tests run it under Node
// with a fake fetch, the page passes the /api/fetch proxy (securityFeed), the
// alerts worker passes Node's fetch.
import type { SecBar } from './security.ts'

export interface EconSeries {
  id: string
  name: string
}
const S = (id: string, name: string): EconSeries => ({ id, name })

/** country code → TradingView field → FRED series. */
export const FRED_SERIES: Record<string, Record<string, EconSeries>> = {
  US: {
    GDP: S('GDP', 'GDP, billions $ (quarterly)'),
    GDPQQ: S('A191RL1Q225SBEA', 'Real GDP growth, q/q annualised %'),
    GDPYY: S('A191RO1Q156NBEA', 'Real GDP growth, y/y %'),
    CPI: S('CPIAUCSL', 'CPI, all items (index)'),
    CCPI: S('CPILFESL', 'Core CPI (index)'),
    PCEPI: S('PCEPI', 'PCE price index'),
    CPCEPI: S('PCEPILFE', 'Core PCE price index'),
    UR: S('UNRATE', 'Unemployment rate %'),
    UNRATE: S('UNRATE', 'Unemployment rate %'),
    IR: S('FEDFUNDS', 'Fed funds effective rate %'),
    INTR: S('FEDFUNDS', 'Fed funds effective rate %'),
    BOT: S('BOPGSTB', 'Trade balance, goods & services, millions $'),
    M1: S('M1SL', 'M1 money stock, billions $'),
    M2: S('M2SL', 'M2 money stock, billions $'),
    PPI: S('PPIACO', 'PPI, all commodities (index)'),
    RS: S('RSAFS', 'Retail sales, millions $'),
    BCONF: S('BSCICP03USM665S', 'Business confidence (OECD BCI)'),
    CCONF: S('UMCSENT', 'Consumer sentiment (U. Michigan)'),
    HOUST: S('HOUST', 'Housing starts, thousands'),
    BP: S('PERMIT', 'Building permits, thousands'),
    NFP: S('PAYEMS', 'Nonfarm payrolls, thousands'),
    IJC: S('ICSA', 'Initial jobless claims'),
    CJC: S('CCSA', 'Continuing jobless claims'),
    CBBS: S('WALCL', 'Fed balance sheet, millions $'),
    GD: S('GFDEBTN', 'Federal debt, millions $'),
    GDG: S('GFDEGDQ188S', 'Federal debt, % of GDP'),
    IP: S('INDPRO', 'Industrial production (index)'),
    CAP: S('TCU', 'Capacity utilisation %'),
    WG: S('CES0500000003', 'Average hourly earnings $'),
    POP: S('POPTHM', 'Population, thousands'),
    EXP: S('EXPGS', 'Exports, billions $'),
    IMP: S('IMPGS', 'Imports, billions $'),
    GB10Y: S('DGS10', '10-year treasury yield %'),
    GB02Y: S('DGS2', '2-year treasury yield %'),
    GB30Y: S('DGS30', '30-year treasury yield %'),
  },
  EU: {
    GDP: S('CLVMNACSCAB1GQEA19', 'Real GDP, euro area (millions, chained)'),
    CPI: S('CP0000EZ19M086NEST', 'HICP, euro area (index)'),
    UR: S('LRHUTTTTEZM156S', 'Unemployment rate, euro area %'),
    IR: S('ECBDFR', 'ECB deposit facility rate %'),
    BCONF: S('BSCICP03EZM665S', 'Business confidence, euro area (OECD)'),
    CCONF: S('CSCICP03EZM665S', 'Consumer confidence, euro area (OECD)'),
  },
  GB: {
    GDP: S('NGDPRSAXDCGBQ', 'Real GDP, UK'),
    CPI: S('GBRCPIALLMINMEI', 'CPI, UK (index)'),
    UR: S('LRHUTTTTGBM156S', 'Unemployment rate, UK %'),
    IR: S('IRSTCB01GBM156N', 'Bank Rate, UK %'),
    BCONF: S('BSCICP03GBM665S', 'Business confidence, UK (OECD)'),
    CCONF: S('CSCICP03GBM665S', 'Consumer confidence, UK (OECD)'),
  },
  JP: {
    GDP: S('JPNRGDPEXP', 'Real GDP, Japan'),
    CPI: S('JPNCPIALLMINMEI', 'CPI, Japan (index)'),
    UR: S('LRUNTTTTJPM156S', 'Unemployment rate, Japan %'),
    IR: S('IRSTCB01JPM156N', 'Policy rate, Japan %'),
    BCONF: S('BSCICP03JPM665S', 'Business confidence, Japan (OECD)'),
    CCONF: S('CSCICP03JPM665S', 'Consumer confidence, Japan (OECD)'),
  },
}
/** TradingView also accepts the country's name for a few; keep the codes the table uses. */
const COUNTRY_ALIASES: Record<string, string> = { USA: 'US', EZ: 'EU', EA: 'EU', UK: 'GB', JPN: 'JP' }

export const ECONOMIC_TTL_MS = 3_600_000
export const FRED_CSV = 'https://fred.stlouisfed.org/graph/fredgraph.csv?id='

/** The FRED series for a request.economic(country, field) pair, or null. */
export function economicSeries(country: string, field: string): EconSeries | null {
  const c = String(country || '').trim().toUpperCase()
  const f = String(field || '').trim().toUpperCase()
  const cc = COUNTRY_ALIASES[c] ?? c
  return FRED_SERIES[cc]?.[f] ?? null
}
/** The fields the table has for a country (for error messages). */
export const economicFields = (country: string): string[] => Object.keys(FRED_SERIES[COUNTRY_ALIASES[country.toUpperCase()] ?? country.toUpperCase()] ?? {})

/** TradingView's own spelling of the series: "ECONOMICS:USGDP". */
export const economicSymbol = (country: string, field: string): string =>
  'ECONOMICS:' + (COUNTRY_ALIASES[country.toUpperCase()] ?? country.toUpperCase()) + field.toUpperCase()

/** "ECONOMICS:USGDP" → { country: 'US', field: 'GDP' } (codes are two letters; FRED:ID names a series directly). */
export function parseEconomicSymbol(sym: string): { country: string; field: string; series: EconSeries } | null {
  const m = /^(?:ECONOMICS|FRED):([A-Z0-9_]+)$/i.exec(String(sym || '').trim())
  if (!m) return null
  const bare = m[1].toUpperCase()
  if (/^FRED:/i.test(sym)) return { country: '', field: bare, series: S(bare, bare) }
  const country = bare.slice(0, 2)
  const field = bare.slice(2)
  const series = economicSeries(country, field)
  return series ? { country, field, series } : null
}

/**
 * fredgraph.csv → daily-dated bars (o=h=l=c=value, no volume). Missing
 * observations (".") are skipped; dates are UTC midnight of the period start.
 */
export function parseFredCsv(text: string): SecBar[] {
  const out: SecBar[] = []
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^(\d{4})-(\d{2})-(\d{2}),\s*(-?[\d.]+)\s*$/.exec(line)
    if (!m) continue
    const v = Number(m[4])
    if (!Number.isFinite(v)) continue
    const t = Date.UTC(+m[1], +m[2] - 1, +m[3])
    out.push({ t, o: v, h: v, l: v, c: v, v: 0 })
  }
  out.sort((a, b) => a.t - b.t)
  return out
}

/** The bars for an ECONOMICS:/FRED: symbol through `fetchText` (throws on an unknown series or a failed fetch). */
export async function fetchEconomicBars(sym: string, fetchText: (url: string) => Promise<string>): Promise<SecBar[]> {
  const p = parseEconomicSymbol(sym)
  if (!p) throw new Error(sym + ': no FRED series for this country/field')
  const text = await fetchText(FRED_CSV + encodeURIComponent(p.series.id))
  const bars = parseFredCsv(text)
  if (!bars.length) throw new Error(sym + ': FRED returned no observations for ' + p.series.id)
  return bars
}
