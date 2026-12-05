// The Android app: the built web app (dist/) packaged inside the APK and run
// by Capacitor's native shell, not a browser tab. Market data, websockets and
// /api/* calls go to the network as on the website (see src/native.ts).
import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.liquidityradar.app',
  appName: 'Liquidity Radar',
  webDir: 'dist',
  backgroundColor: '#060E1C',
  android: {
    // Chrome's remote inspector only in debug builds.
    webContentsDebuggingEnabled: false,
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 600,
      launchAutoHide: true,
      backgroundColor: '#060E1C',
      showSpinner: false,
    },
    // Self-hosted live updates (src/native.ts drives them from the GitHub
    // release): nothing is sent to Capgo's cloud, no automatic checks.
    CapacitorUpdater: {
      autoUpdate: false,
      statsUrl: '',
      updateUrl: '',
      channelUrl: '',
      // A new web build that has not started within 15 s is rolled back.
      appReadyTimeout: 15000,
      autoDeleteFailed: true,
      autoDeletePrevious: true,
      // A new APK starts from its own bundled web build.
      resetWhenUpdate: true,
    },
    // Alert notifications (src/features/alerts/nativeNotify.ts).
    LocalNotifications: {
      smallIcon: 'ic_stat_alert',
      iconColor: '#22D3EE',
    },
    StatusBar: {
      backgroundColor: '#060E1C',
      style: 'DARK',
      overlaysWebView: false,
    },
  },
}

export default config
