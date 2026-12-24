// Syntax tokens for the Pine editor's highlight layer. Pine has no multi-line
// strings or comments, so every line tokenizes on its own: the editor can
// colour just the lines on screen and skip the rest of a 96 KB script.
export type TokenKind =
  | 'kw' // var if else for …
  | 'ns' // ta math str … (the namespace of a dotted builtin)
  | 'fn' // the member after the namespace dot, or a top-level builtin call
  | 'var' // open high low close volume time bar_index …
  | 'type' // int float bool string color line label box table array matrix map
  | 'num'
  | 'str'
  | 'cmt'
  | 'ann' // //@version=5 and other //@ annotations
  | 'op'
  | 'color' // #RRGGBB[AA]
  | 'id'
  | 'punc'
  | 'ws'

export interface Token {
  k: TokenKind
  s: string
}

const KEYWORDS = new Set(
  'var varip if else for to by in while switch break continue import export type enum method and or not true false na'.split(
    ' ',
  ),
)
const TYPES = new Set(
  'int float bool string color line label box table array matrix map linefill polyline series simple const'.split(
    ' ',
  ),
)
const VARS = new Set(
  'open high low close volume time time_close timenow bar_index last_bar_index last_bar_time hl2 hlc3 ohlc4 hlcc4 year month dayofmonth dayofweek hour minute second weekofyear'.split(
    ' ',
  ),
)
/** Namespaces (the part before the dot) — a member after one is a builtin. */
const NAMESPACES = new Set(
  'ta math str array map matrix request strategy input color line label box table linefill polyline chart plot hline shape location size position xloc yloc extend text font barstate syminfo timeframe display format scale alert log runtime dayofweek session currency ticker adjustment order direction commission oca point family'.split(
    ' ',
  ),
)
/** Bare builtin calls (highlighted as functions when followed by "("). */
const TOP_FNS = new Set(
  'indicator study strategy library plot hline plotshape plotchar plotarrow plotcandle plotbar fill bgcolor barcolor alertcondition alert nz fixnan na timestamp max_bars_back'.split(
    ' ',
  ),
)

// One sticky regex: comment | string | colour | number | identifier (dotted) | space | operator | other.
const RE =
  /(\/\/.*)|("(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?)|(#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?\b)|(\d+(?:\.\d*)?(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?)|([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)|([ \t]+)|(=>|:=|==|!=|<=|>=|\?\?|[-+*/%<>=?:!])|([\s\S])/gy

/** Tokenize one line (no newline inside). */
export function tokenizeLine(line: string): Token[] {
  const out: Token[] = []
  RE.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = RE.exec(line))) {
    if (m[1] != null) {
      out.push({ k: /^\/\/@/.test(m[1]) ? 'ann' : 'cmt', s: m[1] })
    } else if (m[2] != null) out.push({ k: 'str', s: m[2] })
    else if (m[3] != null) out.push({ k: 'color', s: m[3] })
    else if (m[4] != null) out.push({ k: 'num', s: m[4] })
    else if (m[5] != null) pushIdent(out, m[5], line, RE.lastIndex)
    else if (m[6] != null) out.push({ k: 'ws', s: m[6] })
    else if (m[7] != null) out.push({ k: 'op', s: m[7] })
    else out.push({ k: 'punc', s: m[8] })
    if (m[0].length === 0) RE.lastIndex++ // never loop on an empty match
  }
  return out
}

/** A dotted name splits into namespace / dot / member so each part gets its colour. */
function pushIdent(out: Token[], word: string, line: string, end: number): void {
  const calls = line[end] === '(' // "name(" — a call
  if (word.indexOf('.') === -1) {
    if (KEYWORDS.has(word)) out.push({ k: 'kw', s: word })
    else if (TYPES.has(word)) out.push({ k: 'type', s: word })
    else if (VARS.has(word)) out.push({ k: 'var', s: word })
    else if (TOP_FNS.has(word) && calls) out.push({ k: 'fn', s: word })
    else out.push({ k: 'id', s: word })
    return
  }
  const parts = word.split('.')
  if (NAMESPACES.has(parts[0]) || TYPES.has(parts[0])) {
    out.push({ k: 'ns', s: parts[0] })
    for (let i = 1; i < parts.length; i++) {
      out.push({ k: 'punc', s: '.' })
      // strategy.direction.long: the middle part is a namespace too
      out.push({ k: i < parts.length - 1 && NAMESPACES.has(parts[i]) ? 'ns' : 'fn', s: parts[i] })
    }
    return
  }
  // user.field / myType.new(): plain identifiers around the dots
  parts.forEach((p, i) => {
    if (i) out.push({ k: 'punc', s: '.' })
    out.push({ k: 'id', s: p })
  })
}

export function tokenize(src: string): Token[][] {
  return src.split('\n').map(tokenizeLine)
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/**
 * The highlight HTML of one line. A colour token carries its own colour as a
 * CSS variable so the stylesheet can underline it with a swatch; the text keeps
 * the textarea's exact metrics (no extra glyphs).
 */
export function lineHtml(line: string): string {
  let html = ''
  for (const t of tokenizeLine(line)) {
    if (t.k === 'ws' || t.k === 'punc') html += esc(t.s)
    else if (t.k === 'color') html += '<span class="tk-color" style="--sw:' + t.s + '">' + t.s + '</span>'
    else html += '<span class="tk-' + t.k + '">' + esc(t.s) + '</span>'
  }
  return html || ' '
}
