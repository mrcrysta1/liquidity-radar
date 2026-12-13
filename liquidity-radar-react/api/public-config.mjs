// GET /api/public-config → { supabaseUrl, supabaseAnonKey }
//
// The two PUBLIC sign-in values the website is built with (the Supabase
// project URL and its anon / publishable key — both ship in the site's own
// JavaScript and are safe in a browser; row-level security decides what a
// signed-in user can reach). The Android build (.github/workflows/
// android-apk.yml) reads them from here when the GitHub secrets are not set,
// so the app always ships with the same sign-in settings as the website and
// Vercel stays the one place they are kept. Without this, every APK was built
// with sign-in switched off ("the owner needs to add the Supabase project URL
// and public key").
//
// Never returns a secret: a key that is (or decodes to) a service-role /
// secret key is refused, and only these two fields are ever sent.
import { appCors } from './_cors.mjs'

/** A Supabase key that must never leave the server. */
export function isSecretKey(key) {
  if (/^sb_secret_/i.test(key)) return true
  const parts = key.split('.')
  if (parts.length === 3) {
    try {
      const json = JSON.parse(Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'))
      if (json && json.role && json.role !== 'anon') return true
    } catch {
      return true
    }
  }
  return false
}

/** The public sign-in config from the environment, or null when not set (or unsafe). */
export function publicConfig(env = process.env) {
  const url = String(env.VITE_SUPABASE_URL || env.VITE_WHALE_DB_URL || '')
    .trim()
    .replace(/\/+$/, '')
  const key = String(env.VITE_SUPABASE_ANON_KEY || env.VITE_WHALE_DB_KEY || '').trim()
  if (!/^https:\/\/[^/\s]+$/i.test(url) || !key || /\s/.test(key)) return null
  if (isSecretKey(key)) return null
  return { supabaseUrl: url, supabaseAnonKey: key }
}

export default function handler(req, res) {
  if (appCors(req, res)) return
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405
    res.setHeader('allow', 'GET, HEAD')
    res.end()
    return
  }
  const cfg = publicConfig()
  res.setHeader('content-type', 'application/json; charset=utf-8')
  if (!cfg) {
    res.statusCode = 503
    res.setHeader('cache-control', 'no-store')
    res.end(JSON.stringify({ error: 'not_configured' }))
    return
  }
  res.statusCode = 200
  res.setHeader('cache-control', 'public, max-age=300')
  res.end(JSON.stringify(cfg))
}
