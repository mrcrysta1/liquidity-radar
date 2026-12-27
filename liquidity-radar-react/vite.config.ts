import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import type { Plugin } from 'vite'

/**
 * The engine (src/engine/app.ts) is a dynamic import: it wires the DOM when it
 * runs, so it may only *run* after React has mounted the shell (see App.tsx).
 * But nothing stops it being *downloaded* early. Without this the browser only
 * asks for it once the whole shell has rendered, so on a slow link the live
 * data started seconds late. A modulepreload hint fetches and parses the
 * engine and its imports in parallel with the entry bundle, without executing
 * them.
 */
function preloadEngine(): Plugin {
  return {
    name: 'preload-engine',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const bundle = ctx.bundle
        if (!bundle) return html
        const engine = Object.values(bundle).find(
          (c) => c.type === 'chunk' && /[\\/]src[\\/]engine[\\/]app\.ts$/.test(c.facadeModuleId || ''),
        )
        if (!engine || engine.type !== 'chunk') return html
        const files = new Set<string>([engine.fileName, ...engine.imports])
        const already = (f: string) => html.includes('/' + f)
        const tags = [...files]
          .filter((f) => !already(f))
          .map((f) => `    <link rel="modulepreload" crossorigin href="/${f}">`)
          .join('\n')
        return tags ? html.replace('</head>', tags + '\n  </head>') : html
      },
    },
  }
}

/**
 * Preloads the two latin font files (see the @font-face rules in index.css).
 * Without it the browser only discovers them once the stylesheet is parsed and
 * text is laid out, then lays every line out again when each font lands.
 */
function preloadFonts(): Plugin {
  return {
    name: 'preload-fonts',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        if (!ctx.bundle) return html
        const tags = Object.keys(ctx.bundle)
          .filter((f) => /(inter-latin|jetbrains-mono-latin)-[\w-]{8}\.woff2$/.test(f))
          .map((f) => `    <link rel="preload" as="font" type="font/woff2" crossorigin href="/${f}">`)
          .join('\n')
        return tags ? html.replace('</head>', tags + '\n  </head>') : html
      },
    },
  }
}

/**
 * A DNS hint for the Supabase project when sign-in is configured. The host
 * only exists in the environment (features/auth/config.ts reads the same
 * variables), so index.html cannot name it; this adds the link at build time
 * and leaves the page untouched when the variables are absent.
 */
function dnsPrefetchAuth(mode: string): Plugin {
  const env = loadEnv(mode, process.cwd(), '')
  const url = (env.VITE_SUPABASE_URL || env.VITE_WHALE_DB_URL || '').trim()
  let origin = ''
  try {
    if (url) origin = new URL(url).origin
  } catch {
    origin = ''
  }
  return {
    name: 'dns-prefetch-auth',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        if (!origin || html.includes(origin)) return html
        return html.replace('</head>', `    <link rel="dns-prefetch" href="${origin}">\n  </head>`)
      },
    },
  }
}

/**
 * Vendor code in its own long-lived chunks. Library bytes rarely change, so a
 * deploy that only touches app code no longer invalidates React or the chart
 * library in the browser cache. TensorFlow.js (loaded on demand by the ML
 * features, never on the first screen) is split per package so no single
 * chunk crosses the 500 KB warning. Order matters: the first matching group
 * wins, so tfjs-core is claimed before the packages that depend on it.
 */
const nm = (pkgs: string) => new RegExp(`[\\\\/]node_modules[\\\\/](?:${pkgs})[\\\\/]`)
const vendorGroups = [
  { name: 'vendor-react', test: nm('react|react-dom|scheduler'), priority: 30 },
  { name: 'vendor-charts', test: nm('lightweight-charts|fancy-canvas'), priority: 30 },
  { name: 'vendor-supabase', test: nm('@supabase|iceberg-js'), priority: 30 },
  // Firebase (features/auth/firebase): a dynamic import like Supabase, taken
  // only when the site runs on the Firebase account backend.
  { name: 'vendor-firebase', test: nm('firebase|@firebase|idb|tslib'), priority: 30 },
  { name: 'tfjs-core', test: nm('@tensorflow[\\\\/]tfjs-core'), priority: 25 },
  { name: 'tfjs-backend-webgl', test: nm('@tensorflow[\\\\/]tfjs-backend-webgl'), priority: 20 },
  { name: 'tfjs-backend-cpu', test: nm('@tensorflow[\\\\/]tfjs-backend-cpu'), priority: 20 },
  { name: 'tfjs-layers', test: nm('@tensorflow[\\\\/]tfjs-layers'), priority: 20 },
  { name: 'tfjs', test: nm('@tensorflow|long|seedrandom'), priority: 10 },
]

/**
 * `/api/pine-lib` in `vite dev`: the Pine editor's `import Author/Lib/N`
 * lines are fetched from this route, which only exists as a Vercel function
 * in production. This middleware answers it locally with the function's own
 * loadLibrary() (api/pine-lib.mjs), so library scripts compile in dev too.
 * Build output is untouched (apply: 'serve').
 */
function pineLibDev(): Plugin {
  return {
    name: 'pine-lib-dev',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/pine-lib', (req, res) => {
        void (async () => {
          const path = new URL(req.url ?? '/', 'http://localhost').searchParams.get('path') ?? ''
          const mod = (await import(/* @vite-ignore */ new URL('./api/pine-lib.mjs', import.meta.url).href)) as {
            loadLibrary: (p: string) => Promise<{ status: number; body: unknown }>
          }
          const out = await mod.loadLibrary(path)
          res.statusCode = out.status
          res.setHeader('content-type', 'application/json; charset=utf-8')
          res.end(JSON.stringify(out.body))
        })().catch((e: unknown) => {
          res.statusCode = 502
          res.setHeader('content-type', 'application/json; charset=utf-8')
          res.end(JSON.stringify({ error: 'dev pine-lib proxy failed: ' + (e instanceof Error ? e.message : String(e)), retry: true }))
        })
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [react(), preloadEngine(), preloadFonts(), dnsPrefetchAuth(mode), pineLibDev()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: { groups: vendorGroups },
      },
    },
  },
}))
