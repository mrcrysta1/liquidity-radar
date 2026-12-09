// Shared setup for the jsdom test run (see vitest.config.ts).
//
// Nothing a test renders may reach the network: fetch rejects unless a test
// installs its own mock, and WebSocket is a silent stub that never opens.
// Both are restored to those defaults after every test, as is localStorage
// and the document, so tests cannot leak into each other.
import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, beforeEach, vi } from 'vitest'

/** A WebSocket that never connects. Tests can inspect `instances`. */
export class StubWebSocket {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSING = 2
  static readonly CLOSED = 3
  static instances: StubWebSocket[] = []
  readonly url: string
  readyState = 0
  onopen: ((e: unknown) => void) | null = null
  onmessage: ((e: unknown) => void) | null = null
  onerror: ((e: unknown) => void) | null = null
  onclose: ((e: unknown) => void) | null = null
  constructor(url: string) {
    this.url = String(url)
    StubWebSocket.instances.push(this)
  }
  send(): void {}
  close(): void {
    this.readyState = 3
  }
  addEventListener(): void {}
  removeEventListener(): void {}
}

const offlineFetch = (input: unknown): Promise<Response> =>
  Promise.reject(
    new TypeError('network disabled in tests: ' + String((input as Request)?.url ?? input)),
  )

function installNetworkStubs(): void {
  StubWebSocket.instances = []
  vi.stubGlobal('WebSocket', StubWebSocket)
  vi.stubGlobal('fetch', vi.fn(offlineFetch))
}

// jsdom lacks a few browser APIs the components touch on mount.
if (typeof window.matchMedia !== 'function') {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  })
}
if (typeof (window as { ResizeObserver?: unknown }).ResizeObserver !== 'function') {
  class RO {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  // Defined directly (not via vi.stubGlobal) so unstubAllGlobals keeps it.
  Object.defineProperty(globalThis, 'ResizeObserver', {
    writable: true,
    configurable: true,
    value: RO,
  })
}
if (!('scrollTo' in window) || typeof window.scrollTo !== 'function') {
  Object.defineProperty(window, 'scrollTo', { writable: true, value: () => {} })
} else {
  window.scrollTo = () => {}
}
if (!HTMLCanvasElement.prototype.getContext) {
  HTMLCanvasElement.prototype.getContext = (() =>
    null) as unknown as typeof HTMLCanvasElement.prototype.getContext
}

installNetworkStubs()

beforeEach(() => {
  installNetworkStubs()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  localStorage.clear()
  sessionStorage.clear()
  document.documentElement.removeAttribute('data-theme')
  delete document.documentElement.dataset.palette
  document.documentElement.removeAttribute('style')
  document.body.className = ''
  document.body.innerHTML = ''
})
