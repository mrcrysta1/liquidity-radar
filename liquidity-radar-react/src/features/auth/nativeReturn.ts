// The URL Google sign-in comes back on inside the Android app, and what it
// carries. Pure: shared by native.ts (which receives the URL) and the tests.
//
// Two shapes reach the app (see android/app/src/main/AndroidManifest.xml):
//   https://liquidity-radar-seven.vercel.app/auth/native?code=…   (verified App Link)
//   com.liquidityradar.app://auth?code=…                          (custom scheme, via public/auth/native.js)
// What is on them depends on the backend (features/auth/config.ts):
//   Supabase  the PKCE flow puts the one-time `code` in the query
//   Firebase  the site finished Google sign-in in the phone's browser and
//             hands back Google's `id_token` (+ `access_token`); the app turns
//             them into a Firebase session with signInWithCredential. The ID
//             token is short-lived (about an hour) and is only good for this
//             project's OAuth client; the app uses it once, at once.
// A refusal comes as error / error_description, in the query or the fragment.

/** The landing page on the site (public/auth/native/); the App Link matches this prefix. */
export const NATIVE_AUTH_PATH = 'https://liquidity-radar-seven.vercel.app/auth/native'
/** Where the OAuth round trip is sent to land (the directory form, so the host
 *  serves it without a redirect); must be allowed in Supabase → Auth → URL configuration. */
export const NATIVE_AUTH_RETURN = NATIVE_AUTH_PATH + '/'
export const NATIVE_AUTH_SCHEME = 'com.liquidityradar.app://auth'
/**
 * Where the Android app sends the phone's browser for a Firebase Google
 * sign-in: the website itself, which runs the Google round trip (it has the
 * Firebase client) and then lands on NATIVE_AUTH_RETURN with the tokens.
 */
export const NATIVE_AUTH_HANDOFF = 'https://liquidity-radar-seven.vercel.app/?nativeAuth=1'

export type NativeAuthReturn = { code: string } | { idToken: string; accessToken: string | null } | { error: string }

/** True for a URL the sign-in flow could land on (either shape, any params). */
export function isNativeAuthReturn(url: string): boolean {
  return url.startsWith(NATIVE_AUTH_PATH) || url.startsWith(NATIVE_AUTH_SCHEME)
}

/** The code, the tokens or the error a landing URL carries; null when it is none of them. */
export function parseNativeAuthReturn(url: string): NativeAuthReturn | null {
  if (!isNativeAuthReturn(url)) return null
  const q = url.indexOf('?')
  const h = url.indexOf('#')
  const parts: string[] = []
  if (q !== -1) parts.push(url.slice(q + 1, h !== -1 && h > q ? h : undefined))
  if (h !== -1) parts.push(url.slice(h + 1))
  const params = new URLSearchParams(parts.join('&'))
  const desc = params.get('error_description')
  const err = params.get('error')
  if (desc || err) return { error: desc || err || 'Sign-in was refused' }
  const idToken = params.get('id_token')
  if (idToken) return { idToken, accessToken: params.get('access_token') || null }
  const code = params.get('code')
  return code ? { code } : null
}

/** The landing URL the site sends the phone back on after a Firebase Google sign-in. */
export function nativeReturnUrl(idToken: string, accessToken: string | null): string {
  const p = new URLSearchParams({ id_token: idToken })
  if (accessToken) p.set('access_token', accessToken)
  return NATIVE_AUTH_RETURN + '?' + p.toString()
}

/** The landing URL for a refused or failed hand-off. */
export function nativeReturnError(message: string): string {
  return NATIVE_AUTH_RETURN + '?' + new URLSearchParams({ error: 'sign_in_failed', error_description: message.slice(0, 200) }).toString()
}

/** The website was opened by the Android app to run Google sign-in for it (?nativeAuth=1). */
export function isNativeHandoffRequest(search: string): boolean {
  return /[?&]nativeAuth=1(?:&|$)/.test(search)
}
