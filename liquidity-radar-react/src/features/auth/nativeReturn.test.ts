// nativeReturn: what the Android app reads off the URL Google sign-in lands on.
import { describe, expect, it } from 'vitest'
import { NATIVE_AUTH_RETURN, isNativeAuthReturn, isNativeHandoffRequest, nativeReturnError, nativeReturnUrl, parseNativeAuthReturn } from './nativeReturn'

describe('the Firebase hand-off (tokens instead of a code)', () => {
  it('reads Google id_token + access_token off either landing shape', () => {
    expect(parseNativeAuthReturn('https://liquidity-radar-seven.vercel.app/auth/native/?id_token=eyJ.a.b&access_token=ya29.x')).toEqual({ idToken: 'eyJ.a.b', accessToken: 'ya29.x' })
    expect(parseNativeAuthReturn('com.liquidityradar.app://auth?id_token=eyJ.a.b')).toEqual({ idToken: 'eyJ.a.b', accessToken: null })
    // Tokens win over a stray code; an error wins over both.
    expect(parseNativeAuthReturn('com.liquidityradar.app://auth?code=k&id_token=t')).toEqual({ idToken: 't', accessToken: null })
    expect(parseNativeAuthReturn('com.liquidityradar.app://auth?id_token=t&error=access_denied')).toEqual({ error: 'access_denied' })
  })
  it('builds the landing URL the site sends the phone back on, and its failure form', () => {
    const url = nativeReturnUrl('eyJ.a.b', 'ya29.x/y+z')
    expect(url.startsWith(NATIVE_AUTH_RETURN + '?')).toBe(true)
    expect(parseNativeAuthReturn(url)).toEqual({ idToken: 'eyJ.a.b', accessToken: 'ya29.x/y+z' })
    expect(parseNativeAuthReturn(nativeReturnUrl('t', null))).toEqual({ idToken: 't', accessToken: null })
    expect(parseNativeAuthReturn(nativeReturnError('Google said no'))).toEqual({ error: 'Google said no' })
  })
  it('recognises the request the app opens the site with', () => {
    expect(isNativeHandoffRequest('?nativeAuth=1')).toBe(true)
    expect(isNativeHandoffRequest('?x=1&nativeAuth=1&y=2')).toBe(true)
    expect(isNativeHandoffRequest('?nativeAuth=10')).toBe(false)
    expect(isNativeHandoffRequest('')).toBe(false)
  })
})

describe('parseNativeAuthReturn', () => {
  it('reads the PKCE code from the verified App Link shape', () => {
    expect(parseNativeAuthReturn('https://liquidity-radar-seven.vercel.app/auth/native/?code=abc-123')).toEqual({ code: 'abc-123' })
    expect(parseNativeAuthReturn('https://liquidity-radar-seven.vercel.app/auth/native?code=abc-123')).toEqual({ code: 'abc-123' })
  })
  it('reads the code from the custom-scheme shape the bounce page uses', () => {
    expect(parseNativeAuthReturn('com.liquidityradar.app://auth?code=xyz')).toEqual({ code: 'xyz' })
  })
  it('prefers the error description, from the query or the fragment', () => {
    expect(parseNativeAuthReturn('com.liquidityradar.app://auth?error=access_denied&error_description=User+cancelled')).toEqual({ error: 'User cancelled' })
    expect(parseNativeAuthReturn('https://liquidity-radar-seven.vercel.app/auth/native#error=server_error')).toEqual({ error: 'server_error' })
    // The bounce page merges a fragment into the query, so both halves count.
    expect(parseNativeAuthReturn('com.liquidityradar.app://auth?code=k#error_description=Denied')).toEqual({ error: 'Denied' })
  })
  it('ignores URLs that are not the sign-in landing, and landings with nothing on them', () => {
    expect(parseNativeAuthReturn('https://liquidity-radar-seven.vercel.app/')).toBeNull()
    expect(parseNativeAuthReturn('com.liquidityradar.app://other?code=1')).toBeNull()
    expect(parseNativeAuthReturn('com.liquidityradar.app://auth')).toBeNull()
    expect(isNativeAuthReturn('com.liquidityradar.app://auth?x=1')).toBe(true)
    expect(isNativeAuthReturn('https://example.com/auth/native?code=1')).toBe(false)
  })
})
