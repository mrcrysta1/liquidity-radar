// Pure part of the Android app's updates (src/native.ts): given the GitHub
// release and what is running, decide what to do. No DOM, no plugins, so the
// unit tests import it directly.
//
// The release (built by .github/workflows/android-apk.yml) carries:
//   - title "... (build N) (native H)": H is a fingerprint of everything that
//     needs a new APK (android/, capacitor.config.ts, Capacitor plugins);
//   - asset web-<sha>.zip: the built web app, installed in place (no APK).
// The APK's versionName ends in "-n<H>" for the native shell it was built
// from.

export interface ReleaseAsset {
  name: string
  browser_download_url: string
  /** "sha256:<hex>", when GitHub provides it. */
  digest?: string | null
}
export interface Release {
  name?: string
  assets?: ReleaseAsset[]
}

const WEB_ASSET = /^web-([0-9a-f]{7,40})\.zip$/

/** What the updater last did; persisted so Settings can show it after a restart. */
export interface UpdateState {
  phase: 'idle' | 'checking' | 'none' | 'downloading' | 'ready' | 'apk' | 'apk-downloading' | 'apk-ready' | 'error'
  /** When the last check started (ms). */
  checkedAt: number
  /** The web build running now (commit, 12 hex), '' for an APK built without one. */
  webVersion: string
  /** The web build the release offers. */
  latest?: string
  /** The APK's versionName ("2.0.53-nf1621f66"). */
  versionName?: string
  /** The staged bundle's plugin id, while phase is 'ready'. */
  bundleId?: string
  readyAt?: number
  appliedAt?: number
  error?: string
  /** The release build whose APK was downloaded in-app (phase apk-ready). */
  apkBuild?: number
}

const short = (v?: string): string => (v ? v.slice(0, 7) : '—')

/** One line for the Settings card. */
export function updateStatusText(s: UpdateState): string {
  switch (s.phase) {
    case 'idle':
      return 'Not checked yet'
    case 'checking':
      return 'Checking…'
    case 'downloading':
      return 'Downloading ' + short(s.latest) + '…'
    case 'ready':
      return 'Update ' + short(s.latest) + ' downloaded — restart to use it'
    case 'apk':
      return 'A new app version needs a one-time install'
    case 'apk-downloading':
      return 'Downloading the new app version…'
    case 'apk-ready':
      return 'New app version downloaded — tap Install'
    case 'error':
      return 'Last check failed: ' + (s.error || 'unknown error')
    case 'none':
      return s.latest && s.webVersion && s.latest !== s.webVersion
        ? 'Release ' + short(s.latest) + ' is newer but was not taken'
        : 'Up to date'
  }
}

/** The web build a release offers (the commit in its web-<sha>.zip), if any. */
export function latestWebVersion(rel: Release): string | undefined {
  for (const a of rel.assets || []) {
    const m = WEB_ASSET.exec(a.name)
    if (m) return m[1]
  }
  return undefined
}

export type UpdatePlan =
  | { kind: 'none' }
  /** The native shell changed: only a new APK can bring this. */
  | { kind: 'apk' }
  /** Only the web app changed: download it and switch on next background. */
  | { kind: 'web'; version: string; url: string; checksum?: string }

const NATIVE_IN_TITLE = /\(native ([0-9a-f]{8})\)/
const NATIVE_IN_VERSION = /-n([0-9a-f]{8})$/
const BUILD_IN_TITLE = /\(build (\d+)\)/
/** The release's build number (its APK versionCode), 0 when the title has none. */
export const releaseBuild = (rel: Release): number => Number(BUILD_IN_TITLE.exec(rel.name || '')?.[1]) || 0
/** The release's APK download, if it carries one. */
export function apkUrl(rel: Release): string | undefined {
  return (rel.assets || []).find((a) => /\.apk$/i.test(a.name))?.browser_download_url
}

/** The release APK's SHA-256 (hex), when GitHub lists one: the app checks the
 *  downloaded file against it before offering to install. */
export function apkSha256(rel: Release): string | undefined {
  const a = (rel.assets || []).find((x) => /\.apk$/i.test(x.name))
  return /^sha256:([0-9a-f]{64})$/.exec(a?.digest || '')?.[1]
}

/** The native fingerprint an APK was built from, or null for older APKs. */
export const nativeOf = (versionName: string | undefined): string | null =>
  NATIVE_IN_VERSION.exec(versionName || '')?.[1] ?? null

export function planUpdate(
  rel: Release,
  running: { webVersion: string; versionName: string; build: number },
): UpdatePlan {
  const title = rel.name || ''
  const relNative = NATIVE_IN_TITLE.exec(title)?.[1] ?? null
  if (!relNative) {
    // An older release without a fingerprint: compare APK builds only.
    const latest = Number(BUILD_IN_TITLE.exec(title)?.[1])
    return latest && latest > running.build ? { kind: 'apk' } : { kind: 'none' }
  }
  // A web bundle built for another native shell may call plugins this APK
  // lacks, so a native change always goes through a new APK.
  if (nativeOf(running.versionName) !== relNative) return { kind: 'apk' }
  for (const a of rel.assets || []) {
    const m = WEB_ASSET.exec(a.name)
    if (!m) continue
    if (m[1] === running.webVersion) return { kind: 'none' }
    const sum = /^sha256:([0-9a-f]{64})$/.exec(a.digest || '')?.[1]
    return { kind: 'web', version: m[1], url: a.browser_download_url, ...(sum ? { checksum: sum } : {}) }
  }
  return { kind: 'none' }
}
