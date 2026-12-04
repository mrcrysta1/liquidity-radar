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

export type UpdatePlan =
  | { kind: 'none' }
  /** The native shell changed: only a new APK can bring this. */
  | { kind: 'apk' }
  /** Only the web app changed: download it and switch on next background. */
  | { kind: 'web'; version: string; url: string; checksum?: string }

const NATIVE_IN_TITLE = /\(native ([0-9a-f]{8})\)/
const NATIVE_IN_VERSION = /-n([0-9a-f]{8})$/
const BUILD_IN_TITLE = /\(build (\d+)\)/
const WEB_ASSET = /^web-([0-9a-f]{7,40})\.zip$/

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
