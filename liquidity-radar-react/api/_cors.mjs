// The Android app (capacitor.config.ts) runs the bundled UI at
// https://localhost and calls these functions cross-origin. Only that origin
// gets CORS headers; the website itself is same-origin and is unaffected.
// Each function still runs its own origin check (chat.mjs requestAllowed).
export const APP_ORIGINS = ['https://localhost']

/**
 * Adds CORS headers for the app's origin. Answers the preflight itself:
 * returns true when the request is done (an OPTIONS from the app).
 */
export function appCors(req, res) {
  const v = req.headers?.origin
  const origin = Array.isArray(v) ? v[0] : v
  if (!origin || !APP_ORIGINS.includes(origin)) return false
  res.setHeader('access-control-allow-origin', origin)
  res.setHeader('vary', 'origin')
  if (req.method !== 'OPTIONS') return false
  res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS')
  res.setHeader('access-control-allow-headers', 'content-type, accept')
  res.setHeader('access-control-max-age', '86400')
  res.statusCode = 204
  res.end()
  return true
}
