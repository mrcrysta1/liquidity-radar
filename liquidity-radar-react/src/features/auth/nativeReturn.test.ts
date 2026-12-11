// nativeReturn: what the Android app reads off the URL Google sign-in lands on.
import { describe, expect, it } from 'vitest'
import { isNativeAuthReturn, parseNativeAuthReturn } from './nativeReturn'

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
