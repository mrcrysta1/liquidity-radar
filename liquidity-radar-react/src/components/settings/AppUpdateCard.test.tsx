// Settings → App update (Android): the card reads the updater's state store
// (native.ts updateState / getUpdateState / onUpdateState), shows the last
// check's time and result, follows store changes, and Check now forces a check.
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { UpdateState } from '../../services/appUpdateMath'

// A stand-in for the native module's store: same shape as src/native.ts.
let state: UpdateState
const listeners = new Set<(s: UpdateState) => void>()
const setState = (patch: Partial<UpdateState>) => {
  state = { ...state, ...patch }
  listeners.forEach((fn) => fn(state))
}
const checkForUpdate = vi.fn(async (force?: boolean) => {
  void force
  setState({ phase: 'checking', checkedAt: Date.parse('2026-12-25T10:30:00Z') })
})
const applyUpdateNow = vi.fn(async () => {})
const installApkNow = vi.fn(async () => true)
vi.mock('../../native', () => ({
  updateState: () => state,
  getUpdateState: () => state,
  onUpdateState: (fn: (s: UpdateState) => void) => {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
  checkForUpdate: (f?: boolean) => checkForUpdate(f),
  applyUpdateNow: () => applyUpdateNow(),
  installApkNow: () => installApkNow(),
}))

import { AppUpdateCard } from './AppUpdateCard'

describe('AppUpdateCard', () => {
  beforeEach(() => {
    listeners.clear()
    checkForUpdate.mockClear()
    applyUpdateNow.mockClear()
    state = { phase: 'none', checkedAt: Date.parse('2026-12-25T10:00:00Z'), webVersion: 'abcdef123456', latest: 'abcdef123456', versionName: '2.0.92-nf1621f66' }
  })

  it('shows the running build, the last check and "Up to date"', async () => {
    render(<AppUpdateCard />)
    expect(await screen.findByText('App update')).toBeInTheDocument()
    expect(screen.getByText('2.0.92-nf1621f66')).toBeInTheDocument()
    expect(screen.getAllByText('abcdef1').length).toBe(2)
    expect(screen.getByText('Up to date')).toBeInTheDocument()
    expect(screen.getByText('OK')).toBeInTheDocument()
    expect(screen.getByText(new Date(state.checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))).toBeInTheDocument()
  })

  it('Check now forces a check and the card follows the store', async () => {
    render(<AppUpdateCard />)
    const btn = await screen.findByRole('button', { name: 'Check now' })
    fireEvent.click(btn)
    expect(checkForUpdate).toHaveBeenCalledWith(true)
    expect(screen.getByText('Checking…')).toBeInTheDocument()
    expect(screen.getByText('WORKING')).toBeInTheDocument()
    expect(btn).toBeDisabled()
    act(() => setState({ phase: 'error', error: 'GitHub answered 403' }))
    expect(screen.getByText('Last check failed: GitHub answered 403')).toBeInTheDocument()
    expect(screen.getByText('FAILED')).toBeInTheDocument()
    expect(btn).not.toBeDisabled()
  })

  it('offers Restart once a build is downloaded', async () => {
    render(<AppUpdateCard />)
    await screen.findByText('App update')
    act(() => setState({ phase: 'ready', latest: '1234567abcdef', bundleId: 'b1', readyAt: Date.now() }))
    expect(screen.getByText('Update 1234567 downloaded — restart to use it')).toBeInTheDocument()
    expect(screen.getByText('READY')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Restart into update' }))
    expect(applyUpdateNow).toHaveBeenCalledTimes(1)
  })
})
