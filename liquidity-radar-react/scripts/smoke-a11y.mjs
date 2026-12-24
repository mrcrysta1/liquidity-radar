// Accessibility smoke: the built app (dist/) is served on a local port, opened
// in headless Chrome and checked for the handful of things a screen reader or
// a keyboard user hits first. No axe, no new dependency — each check is a
// few lines of DOM, written out so a failure names the exact element.
//
//   npm run build && npm run smoke:a11y
//
// Fenced areas (Self Learning, Neural) are mounted lazily and are not opened
// here; the checks cover what is in the DOM after the first screen and the
// Radar, Charts, Signals, Analysis, Market, News and Settings tabs.
import http from 'node:http'
import { createReadStream, existsSync } from 'node:fs'
import { dirname, resolve, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import puppeteer from 'puppeteer-core'

const __dirname = dirname(fileURLToPath(import.meta.url))
const DIST = resolve(__dirname, '..', 'dist')
const PORT = Number(process.env.SMOKE_PORT) || 8720
const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
}

function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH
  const candidates =
    process.platform === 'win32'
      ? [
          'C:/Program Files/Google/Chrome/Application/chrome.exe',
          'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
        ]
      : process.platform === 'darwin'
        ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
        : [
            '/usr/bin/google-chrome',
            '/usr/bin/google-chrome-stable',
            '/usr/bin/chromium',
            '/usr/bin/chromium-browser',
            '/snap/bin/chromium',
          ]
  const found = candidates.find((p) => existsSync(p))
  if (!found) throw new Error('No Chrome/Chromium found. Set CHROME_PATH env var to your browser executable.')
  return found
}
const CHROME = findChrome()

if (!existsSync(DIST)) throw new Error('dist/ not found — run `npm run build` first')

const server = http.createServer((req, res) => {
  const pathname = decodeURIComponent((req.url || '/').split('?')[0])
  // /c/<coin>, /chart/<coin> and /pro/<section> are the app too (vercel.json rewrites them to index.html).
  const spa = pathname === '/' || /^\/(c|chart|pro)(\/|$)/.test(pathname)
  const file = resolve(DIST, spa ? 'index.html' : pathname.slice(1))
  if (!file.startsWith(DIST + '\\') && !file.startsWith(DIST + '/')) {
    res.writeHead(403)
    res.end()
    return
  }
  if (!existsSync(file)) {
    res.writeHead(404)
    res.end('nf')
    return
  }
  res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream' })
  createReadStream(file).pipe(res)
})

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Tabs opened before the checks, so their lazily mounted cards are in the DOM. */
const TABS = ['radar', 'multichart', 'signals', 'analysis', 'market', 'news', 'screener', 'settings', 'pro', 'home']

// Runs in the page. Returns { name: [offending descriptions] } — an empty
// list is a pass. Hidden subtrees (aria-hidden, display:none) are skipped
// where a screen reader would skip them too.
function audit() {
  const out = {}
  const visible = (el) => {
    if (el.closest('[aria-hidden="true"]')) return false
    const cs = getComputedStyle(el)
    return cs.display !== 'none' && cs.visibility !== 'hidden'
  }
  const describe = (el) => {
    const id = el.id ? '#' + el.id : ''
    const cls = el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : ''
    const data = [...el.attributes].filter((a) => a.name.startsWith('data-')).slice(0, 1).map((a) => `[${a.name}="${a.value}"]`).join('')
    return el.tagName.toLowerCase() + id + cls + data
  }
  const nameOf = (el) =>
    (el.getAttribute('aria-label') || '').trim() ||
    (el.getAttribute('aria-labelledby') ? document.getElementById(el.getAttribute('aria-labelledby'))?.textContent?.trim() || '' : '') ||
    (el.getAttribute('title') || '').trim() ||
    (el.textContent || '').replace(/\s+/g, ' ').trim() ||
    [...el.querySelectorAll('img[alt], svg[aria-label], [aria-label]')].map((n) => n.getAttribute('alt') || n.getAttribute('aria-label') || '').join(' ').trim()

  // 1. Every button a user can reach has a name (icon-only buttons need aria-label).
  out.buttonsNamed = [...document.querySelectorAll('button, [role="button"]')]
    .filter((b) => visible(b) && b.getAttribute('tabindex') !== '-1')
    .filter((b) => !nameOf(b))
    .map(describe)

  // 2. Links have a name.
  out.linksNamed = [...document.querySelectorAll('a[href]')].filter((a) => visible(a) && !nameOf(a)).map(describe)

  // 3. Images carry alt (decorative ones use alt="").
  out.imagesAlt = [...document.querySelectorAll('img')].filter((i) => !i.hasAttribute('alt')).map(describe)

  // 4. Nav: the rail and the phone bar are <nav> landmarks with names, and each
  //    exposes exactly one aria-current="page" when it is shown.
  const navs = [...document.querySelectorAll('nav')]
  out.navLandmarks = navs.filter((n) => !nameOf(n)).map(describe)
  out.navCurrent = navs
    .filter((n) => visible(n) && n.querySelector('.tab-btn'))
    .filter((n) => n.querySelectorAll('[aria-current="page"]').length !== 1)
    .map((n) => describe(n) + ' aria-current count=' + n.querySelectorAll('[aria-current="page"]').length)

  // 5. Nav buttons are real <button>s and keyboard focusable.
  out.navFocusable = [...document.querySelectorAll('nav .tab-btn')]
    .filter((b) => visible(b))
    .filter((b) => b.tagName !== 'BUTTON' || b.disabled || b.tabIndex < 0)
    .map(describe)

  // 6. aria-current never sits on an inactive tab (button not marked active).
  out.currentMatchesActive = [...document.querySelectorAll('.tab-btn[aria-current="page"]')]
    .filter((b) => !b.classList.contains('active'))
    .map(describe)

  // 7. Live regions: the connection pill announces changes; the price ticker
  //    does not (marquee: too chatty to announce every second).
  const pill = document.getElementById('statusPill')
  const ticker = document.querySelector('.tickerbar')
  out.liveRegions = []
  if (!pill) out.liveRegions.push('#statusPill missing')
  else if (pill.getAttribute('aria-live') !== 'polite' && pill.getAttribute('role') !== 'status') out.liveRegions.push('#statusPill has no polite live region')
  if (!ticker) out.liveRegions.push('.tickerbar missing')
  else if (!(ticker.getAttribute('role') === 'marquee' || ticker.getAttribute('aria-live') === 'off')) out.liveRegions.push('.tickerbar is not a marquee / aria-live=off')
  const loud = [...document.querySelectorAll('[aria-live="assertive"]')].filter(visible)
  out.liveRegions.push(...loud.map((el) => 'assertive live region: ' + describe(el)))

  // 8. No duplicate ids (a duplicate breaks label/for and aria-labelledby).
  const seen = new Map()
  for (const el of document.querySelectorAll('[id]')) seen.set(el.id, (seen.get(el.id) || 0) + 1)
  out.duplicateIds = [...seen].filter(([, n]) => n > 1).map(([id, n]) => `#${id} x${n}`)

  // 9. Dialogs are named and modal.
  out.dialogsNamed = [...document.querySelectorAll('[role="dialog"], dialog')]
    .filter((d) => !nameOf(d) || (d.getAttribute('role') === 'dialog' && d.getAttribute('aria-modal') !== 'true'))
    .map(describe)

  // 10. Form controls have a label (aria-label, <label for>, wrapping <label>, title or placeholder).
  out.controlsLabelled = [...document.querySelectorAll('input:not([type="hidden"]), select, textarea')]
    .filter((c) => visible(c) && c.getAttribute('tabindex') !== '-1')
    .filter((c) => {
      if (c.getAttribute('aria-label') || c.getAttribute('aria-labelledby') || c.getAttribute('title') || c.getAttribute('placeholder')) return false
      if (c.id && document.querySelector(`label[for="${c.id}"]`)) return false
      return !c.closest('label')
    })
    .map(describe)

  // 11. Loading / empty / error states use the shared markup (role=status for loading, role=alert for errors).
  out.stateRoles = [...document.querySelectorAll('.state-loading:not([role="status"]), .state-error:not([role="alert"])')].map(describe)

  // 12. Focus ring: the page's own rule paints an outline in the primary colour on focus-visible.
  out.focusRule = [...document.styleSheets]
    .flatMap((s) => {
      try {
        return [...s.cssRules]
      } catch {
        return []
      }
    })
    .some((r) => r.selectorText && /button:focus-visible/.test(r.selectorText) && /outline/.test(r.cssText))
    ? []
    : ['no button:focus-visible outline rule in the stylesheet']

  return out
}

server.listen(PORT, async () => {
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: 'new',
    defaultViewport: { width: 1400, height: 1000 },
    args: ['--no-sandbox', '--disable-gpu'],
  })
  let failed = []
  try {
    const page = await browser.newPage()
    await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' })
    await sleep(6000)

    // Open each tab once so its cards are mounted, then come back to Home.
    for (const tab of TABS) {
      await page.evaluate((t) => window.switchTab?.(t), tab)
      await sleep(900)
    }

    const desktop = await page.evaluate(audit)

    // Phone width: the bottom bar is the nav that is shown.
    await page.setViewport({ width: 390, height: 800, isMobile: true, hasTouch: true })
    await sleep(600)
    const phone = await page.evaluate(audit)

    // Keyboard: Tab from the top lands on a focusable control inside the page.
    await page.setViewport({ width: 1400, height: 1000 })
    await sleep(300)
    await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : null))
    await page.keyboard.press('Tab')
    const firstFocus = await page.evaluate(() => {
      const el = document.activeElement
      return el && el !== document.body ? el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') : ''
    })

    console.log('--- a11y results (desktop) ---')
    for (const [k, v] of Object.entries(desktop)) console.log(k.padEnd(22), v.length ? JSON.stringify(v.slice(0, 8)) : 'ok')
    console.log('--- a11y results (phone) ---')
    for (const [k, v] of Object.entries(phone)) console.log(k.padEnd(22), v.length ? JSON.stringify(v.slice(0, 8)) : 'ok')
    console.log('first Tab lands on   ', firstFocus || '(nothing)')

    const gates = [
      ...Object.entries(desktop).map(([k, v]) => [`desktop: ${k}`, v.length === 0]),
      ['phone: navCurrent', phone.navCurrent.length === 0],
      ['phone: navFocusable', phone.navFocusable.length === 0],
      ['phone: buttonsNamed', phone.buttonsNamed.length === 0],
      ['keyboard: Tab reaches a control', !!firstFocus],
    ]
    console.log('--- verdict ---')
    for (const [name, ok] of gates) {
      console.log((ok ? 'PASS' : 'FAIL').padEnd(6) + name)
      if (!ok) failed.push(name)
    }
  } catch (e) {
    console.error('a11y smoke crashed:', e)
    failed = ['crashed']
  } finally {
    await browser.close()
    server.close()
  }
  process.exit(failed.length ? 1 : 0)
})
