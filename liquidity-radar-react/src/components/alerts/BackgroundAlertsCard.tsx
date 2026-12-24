// "Background alerts" (website only): the switch for Web Push, so price and
// technical alerts ring in this browser while the tab is closed
// (features/alerts/webPush.ts, judged by radar-worker/src/push). Shown in the
// Alerts dialog (compact) and in Settings. Lists which rules the server
// judges and when it last checked / fired each (push_alert_state).
// Lazy-loaded by both hosts, and it loads webPush.ts itself only when used.
import { useCallback, useEffect, useState } from 'react'
import { loadRules, onAlertsChange } from '../../features/alerts/alerts'
import { ruleName } from '../../features/alerts/rules'
import type { AlertRule } from '../../features/alerts/rules'
import { serverJudged } from '../../features/alerts/serverJudged'
import type { PushState, ServerRuleState } from '../../features/alerts/webPush'
import { useAuth } from '../../features/auth/session'

const mod = () => import('../../features/alerts/webPush')

type Shown = PushState | 'loading'

const AGO = (iso: string | null | undefined): string => {
  if (!iso) return 'never'
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000))
  if (s < 60) return s + 's ago'
  if (s < 3600) return Math.round(s / 60) + 'm ago'
  if (s < 86400) return Math.round(s / 3600) + 'h ago'
  return Math.round(s / 86400) + 'd ago'
}

const LABEL: Record<Shown, string> = { loading: '…', unsupported: 'N/A', denied: 'BLOCKED', off: 'OFF', on: 'ON' }

export function BackgroundAlertsCard({ compact = false }: { compact?: boolean }) {
  const auth = useAuth()
  const signedIn = auth.status === 'user'
  const [state, setState] = useState<Shown>('loading')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [rules, setRules] = useState<AlertRule[]>(() => loadRules())
  const [server, setServer] = useState<Map<string, ServerRuleState> | null>(null)
  const [showList, setShowList] = useState(!compact)

  const refresh = useCallback(() => {
    void mod().then((m) => m.getState()).then(setState)
  }, [])
  useEffect(() => {
    refresh()
    const onVis = () => {
      if (document.visibilityState === 'visible') refresh()
    }
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [refresh])
  useEffect(() => onAlertsChange(() => setRules(loadRules())), [])
  // The server's per-rule memory, for the signed-in owner while the switch is on.
  useEffect(() => {
    if (!signedIn || state !== 'on' || !showList) return
    let gone = false
    const load = () => void mod().then((m) => m.loadServerState()).then((s) => !gone && setServer(s))
    load()
    const t = setInterval(load, 30_000)
    return () => {
      gone = true
      clearInterval(t)
    }
  }, [signedIn, state, showList])

  const act = async (f: (m: Awaited<ReturnType<typeof mod>>) => Promise<string>) => {
    setBusy(true)
    setNote('')
    try {
      setNote(await f(await mod()))
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
      refresh()
    }
  }
  const enable = () =>
    act(async (m) => {
      const r = await m.enable()
      return r.ok ? 'On: this browser gets your alerts while the site is closed.' : r.reason
    })
  const disable = () => act(async (m) => (await m.disable(), 'Off for this browser.'))
  const test = () =>
    act(async (m) => {
      const r = await m.sendTest()
      if (!r.total) return 'No browser is subscribed on this account yet — turn it on first.'
      return 'Sent to ' + r.sent + ' of ' + r.total + ' browser' + (r.total === 1 ? '' : 's') + (r.dropped ? ', ' + r.dropped + ' gone (removed)' : '') + (r.errors?.length ? ' — ' + r.errors[0] : '') + '. It should appear in a moment.'
    })

  const judged = rules.filter(serverJudged)
  const inApp = rules.length - judged.length
  const badge = state === 'on' ? 'b-green' : state === 'denied' ? 'b-red' : 'b-cyan'

  const body = (
    <>
      <p className={compact ? 'al-note' : 'upd-note'} style={compact ? { marginTop: 4 } : undefined}>
        Price and technical alerts are also judged on the server and arrive here as notifications while the site is
        closed — about every 5 minutes on the free schedule, seconds with the always-on worker.
        {state === 'unsupported' && ' This browser cannot receive push notifications (on iPhone, add the site to the Home Screen first).'}
        {state === 'denied' && ' Notifications are blocked for this site: allow them in the browser’s site settings, then try again.'}
        {!signedIn && auth.status !== 'loading' && ' ' + 'Sign in to get background alerts.'}
      </p>
      <div className={compact ? '' : 'upd-actions'} style={compact ? { display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6 } : undefined}>
        {state !== 'on' && state !== 'unsupported' && (
          <button
            type="button"
            className={compact ? 'al-enable-btn' : 'btn-sm primary'}
            disabled={busy || state === 'loading' || !signedIn}
            title={signedIn ? 'Subscribe this browser' : 'Sign in to get background alerts'}
            onClick={() => void enable()}
          >
            Enable
          </button>
        )}
        {state === 'on' && (
          <button type="button" className={compact ? 'al-enable-btn' : 'btn-sm'} disabled={busy} onClick={() => void disable()}>
            Disable
          </button>
        )}
        {signedIn && state === 'on' && (
          <button type="button" className={compact ? 'al-enable-btn' : 'btn-sm'} disabled={busy} title="One test notification to every browser of your account" onClick={() => void test()}>
            Send test
          </button>
        )}
        {compact && signedIn && state === 'on' && (
          <button type="button" className="al-enable-btn" onClick={() => setShowList((v) => !v)}>
            {showList ? 'Hide server status' : 'Server status'}
          </button>
        )}
      </div>
      {note && (
        <div className="al-note" role="status" style={{ color: 'var(--txt)' }}>
          {note}
        </div>
      )}
      {showList && signedIn && state === 'on' && (
        <div className="al-note" style={{ marginTop: 8 }}>
          {judged.length ? (
            <>
              <div style={{ fontWeight: 700 }}>Judged on the server ({judged.length})</div>
              {judged.map((r) => {
                const s = server?.get(r.id)
                return (
                  <div key={r.id} style={{ display: 'flex', gap: 8, justifyContent: 'space-between', opacity: r.enabled ? 1 : 0.55 }}>
                    <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ruleName(r)}</span>
                    <span className="al-cur" style={{ flexShrink: 0 }}>
                      {server == null ? '…' : !s ? 'not checked yet' : 'checked ' + AGO(s.last_checked_at) + (s.last_fired_at ? ' · fired ' + AGO(s.last_fired_at) + (s.fire_count > 1 ? ' (' + s.fire_count + '×)' : '') : '')}
                    </span>
                  </div>
                )
              })}
            </>
          ) : (
            <div>No price or technical alert on a Binance market yet — those are the ones the server judges.</div>
          )}
          {inApp > 0 && (
            <div className="al-cur" style={{ marginTop: 4 }}>
              {inApp} alert{inApp === 1 ? '' : 's'} (watchlist, chart conditions, derivatives) still fire only while the app is open.
            </div>
          )}
        </div>
      )}
    </>
  )

  if (compact)
    return (
      <div className="al-perm" data-testid="bg-alerts">
        Background alerts: <b style={{ color: state === 'on' ? 'var(--green)' : 'var(--dim)' }}>{LABEL[state].toLowerCase()}</b>
        {body}
      </div>
    )
  return (
    <div className="card upd-card" data-testid="bg-alerts">
      <div className="sec-head">
        <div className="sec-title">Background alerts</div>
        <span className={'badge ' + badge}>{LABEL[state]}</span>
      </div>
      {body}
    </div>
  )
}
